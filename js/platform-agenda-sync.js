/**
 * Agenda operativa — sync nube via Firebase RTDB (+ seed local de respaldo)
 */
(function (global) {
  'use strict';

  var MODULE = 'agenda';
  var FB_PATH = 'agenda/snapshot';
  var C = function () { return global.PlatformAgendaCore; };
  var FB = function () { return global.PlatformFirebaseBridge; };
  var listeners = [];
  var unsub = null;
  var readyPromise = null;
  var live = false;
  var cachedSeed = null;
  var seedPromise = null;
  var pushing = false;
  var pendingPush = null;
  var pushQueue = null;
  var stopWatchdog = null;
  var lastPushOkAt = 0;
  var applyingRemote = false;

  function ensureQueue() {
    if (pushQueue) return pushQueue;
    var Rel = global.PlatformSyncReliable;
    if (!Rel || !Rel.createPushQueue) {
      pushQueue = {
        enqueue: function () { pushState(currentStoreState()); },
        forceNow: function () { return pushState(currentStoreState()); },
        hasPending: function () { return !!pendingPush; },
        getLastOkAt: function () { return lastPushOkAt; }
      };
      return pushQueue;
    }
    pushQueue = Rel.createPushQueue({
      name: 'agenda',
      isBlocked: function () { return applyingRemote; },
      getPayload: function () {
        var current = currentStoreState();
        var pending = pendingPush;
        if (!pending) return current;
        if (!current) return pending;
        var cMark = Date.parse(current.templatesUpdatedAt) || Date.parse(current.updatedAt) || 0;
        var pMark = Date.parse(pending.templatesUpdatedAt) || Date.parse(pending.updatedAt) || 0;
        return pMark >= cMark ? pending : current;
      },
      pushFn: function (state) {
        return pushStateRaw(state);
      },
      retryMs: 400,
      maxRetryMs: 12000
    });
    return pushQueue;
  }

  function notify(kind, payload) {
    listeners.forEach(function (fn) {
      try { fn(kind, payload); } catch (e) { /* noop */ }
    });
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () {
      listeners = listeners.filter(function (x) { return x !== fn; });
    };
  }

  function normalizeSnapshot(raw) {
    return C().normalizeState(raw);
  }

  function loadSeedCached() {
    if (cachedSeed && cachedSeed.length) return Promise.resolve(cachedSeed);
    if (seedPromise) return seedPromise;
    seedPromise = C().loadSeedTemplates().then(function (seed) {
      cachedSeed = Array.isArray(seed) ? seed : [];
      seedPromise = null;
      return cachedSeed;
    }).catch(function () {
      seedPromise = null;
      cachedSeed = cachedSeed || [];
      return cachedSeed;
    });
    return seedPromise;
  }

  function mergeSeedIfEmpty(state, seedTemplates) {
    var next = normalizeSnapshot(state);
    if (next.templates && next.templates.length) return next;
    next.templates = (seedTemplates || cachedSeed || []).slice();
    if (!next.updatedAt) next.updatedAt = new Date().toISOString();
    return next;
  }

  function withSeed(state) {
    return loadSeedCached().then(function (seed) {
      return mergeSeedIfEmpty(state, seed);
    });
  }

  function countDailyTasks(daily) {
    var n = 0;
    if (!daily || typeof daily !== 'object') return 0;
    Object.keys(daily).forEach(function (day) {
      var puestos = daily[day] || {};
      Object.keys(puestos).forEach(function (puesto) {
        var tasks = puestos[puesto] && puestos[puesto].tasks;
        if (tasks) n += Object.keys(tasks).length;
        if (puestos[puesto] && puestos[puesto].saved) n += 10;
      });
    });
    return n;
  }

  function mergeAgendaStates(a, b) {
    var left = normalizeSnapshot(a);
    var right = normalizeSnapshot(b);
    var lMark = Date.parse(left.templatesUpdatedAt) || 0;
    var rMark = Date.parse(right.templatesUpdatedAt) || 0;
    var templates;
    var templatesUpdatedAt = '';
    var templateAuthor = '';
    if (rMark > lMark && right.templates && right.templates.length) {
      templates = right.templates;
      templatesUpdatedAt = right.templatesUpdatedAt;
      templateAuthor = right.updatedBy || '';
    } else if (lMark > rMark && left.templates && left.templates.length) {
      templates = left.templates;
      templatesUpdatedAt = left.templatesUpdatedAt;
      templateAuthor = left.updatedBy || '';
    } else if ((right.templates || []).length > (left.templates || []).length) {
      templates = right.templates;
      templatesUpdatedAt = right.templatesUpdatedAt || '';
      templateAuthor = right.updatedBy || '';
    } else {
      templates = (left.templates && left.templates.length) ? left.templates : (right.templates || []);
      templatesUpdatedAt = left.templatesUpdatedAt || right.templatesUpdatedAt || '';
      templateAuthor = left.updatedBy || right.updatedBy || '';
    }
    var Store = global.PlatformAgendaStore;
    var daily = left.daily || {};
    if (Store && Store.mergeDaily) {
      daily = Store.mergeDaily(left.daily, right.daily);
    } else {
      daily = Object.assign({}, left.daily || {}, right.daily || {});
    }
    var ta = Date.parse(left.updatedAt) || 0;
    var tb = Date.parse(right.updatedAt) || 0;
    var newerRight = tb > ta;
    return {
      version: Math.max(Number(left.version) || 1, Number(right.version) || 1),
      templates: templates,
      daily: daily,
      updatedAt: newerRight ? (right.updatedAt || left.updatedAt || '') : (left.updatedAt || right.updatedAt || ''),
      updatedBy: templateAuthor || (newerRight ? (right.updatedBy || '') : (left.updatedBy || '')),
      templatesUpdatedAt: templatesUpdatedAt
    };
  }

  function firebaseEnabled() {
    var bridge = FB();
    return !!(bridge && bridge.ensureReady);
  }

  function pullState() {
    var bridge = FB();
    if (!bridge || !bridge.ensureReady) {
      return withSeed(null).then(function (local) {
        live = false;
        return local;
      });
    }
    return bridge.ensureReady().then(function () {
      return bridge.pull(FB_PATH);
    }).then(function (data) {
      live = !!(data && (data.templates || data.daily));
      return withSeed(data);
    }).catch(function () {
      live = false;
      return withSeed(null);
    });
  }

  function pickTemplates(local, remote) {
    var lt = (local && local.templates) || [];
    var rt = (remote && remote.templates) || [];
    if (!rt.length) return lt;
    if (!lt.length) return rt;
    var lMark = Date.parse(local.templatesUpdatedAt) || 0;
    var rMark = Date.parse(remote.templatesUpdatedAt) || 0;
    if (lMark && lMark >= rMark) return lt;
    if (rMark && rMark > lMark) return rt;
    if (rt.length !== lt.length) return rt.length > lt.length ? rt : lt;
    return rt;
  }

  function pushStateRaw(state) {
    var bridge = FB();
    if (!bridge || !bridge.ensureReady) {
      return Promise.resolve(false);
    }
    return withSeed(state || currentStoreState()).then(function (safe) {
      if (!safe.templates || !safe.templates.length) {
        return false;
      }
      return bridge.ensureReady().then(function () {
        var pull = bridge.pull ? bridge.pull(FB_PATH) : Promise.resolve(null);
        return pull.then(function (remote) {
          var Store = global.PlatformAgendaStore;
          var daily = safe.daily || {};
          if (remote && Store && Store.mergeDaily) {
            daily = Store.mergeDaily(remote.daily, safe.daily);
          }
          var payload = {
            version: Math.max(Number(safe.version) || 1, Number(remote && remote.version) || 1),
            templates: pickTemplates(safe, remote),
            daily: daily,
            updatedAt: new Date().toISOString(),
            updatedBy: safe.updatedBy || (remote && remote.updatedBy) || '',
            templatesUpdatedAt: safe.templatesUpdatedAt || (remote && remote.templatesUpdatedAt) || ''
          };
          if (!payload.templates.length) return false;
          return bridge.push(FB_PATH, payload).then(function (ok) {
            if (ok) safe = payload;
            return ok;
          });
        });
      }).then(function (ok) {
        if (!ok) return false;
        live = true;
        lastPushOkAt = Date.now();
        notify('sync', safe);
        return true;
      });
    }).catch(function () {
      return false;
    });
  }

  function pushState(state) {
    pendingPush = state || currentStoreState() || pendingPush;
    ensureQueue();
    // Mantener compat: encola y fuerza ciclo de la cola confiable
    return ensureQueue().forceNow().then(function (ok) {
      if (!ok) {
        // Aun si falla la nube, notificar estado local para no perder UX
        var local = pendingPush || currentStoreState();
        if (local) notify('sync', local);
      }
      return pendingPush || currentStoreState() || state;
    });
  }

  function handleRemoteSnapshot(val) {
    if (!val) return;
    applyingRemote = true;
    withSeed(val).then(function (remote) {
      var local = currentStoreState();
      var merged = mergeAgendaStates(remote, local || remote);
      var remoteDaily = countDailyTasks(remote && remote.daily);
      var mergedDaily = countDailyTasks(merged && merged.daily);
      live = true;
      notify('sync', merged);
      // Si el local aportó progreso que la nube no tenía, re-publicar
      if (mergedDaily > remoteDaily) {
        ensureQueue().enqueue('local-ahead');
      }
    }).finally(function () {
      applyingRemote = false;
      if (ensureQueue().hasPending && ensureQueue().hasPending()) {
        ensureQueue().enqueue('after-remote');
      }
    });
  }

  function subscribeRealtime() {
    var bridge = FB();
    if (!bridge || !bridge.ensureReady) return;
    if (unsub) {
      try { unsub(); } catch (e) { /* noop */ }
      unsub = null;
    }
    bridge.ensureReady().then(function (db) {
      if (!db || !db.ref) {
        if (bridge.ref) {
          var r = bridge.ref(FB_PATH);
          r.on('value', function (snap) {
            var val = snap && snap.val ? snap.val() : null;
            handleRemoteSnapshot(val);
          });
          unsub = function () { /* poller managed by bridge */ };
        }
        return;
      }
      var ref = db.ref(FB_PATH);
      var handler = function (snap) {
        var val = snap && snap.val ? snap.val() : null;
        handleRemoteSnapshot(val);
      };
      ref.on('value', handler);
      unsub = function () {
        try { ref.off('value', handler); } catch (e) { /* noop */ }
      };
    });
  }

  function currentStoreState() {
    var Store = global.PlatformAgendaStore;
    if (Store && Store.getState) {
      var snap = Store.getState();
      if (snap && snap.state) return C().normalizeState(snap.state);
    }
    return null;
  }

  function ready() {
    if (readyPromise) return readyPromise;

    readyPromise = loadSeedCached().then(function (seed) {
      ensureQueue();
      if (global.PlatformSyncReliable && global.PlatformSyncReliable.attachWatchdog) {
        stopWatchdog = global.PlatformSyncReliable.attachWatchdog({
          queue: pushQueue,
          intervalMs: 10000
        });
      }
      if (!firebaseEnabled()) {
        return { ok: true, local: true, degraded: true, data: mergeSeedIfEmpty(null, seed) };
      }
      return pullState().then(function (remote) {
        var local = currentStoreState();
        var merged = mergeAgendaStates(remote, local || mergeSeedIfEmpty(null, seed));
        merged = mergeSeedIfEmpty(merged, seed);

        var remoteDaily = countDailyTasks(remote && remote.daily);
        var localDaily = countDailyTasks(local && local.daily);
        var cloudEmpty = !remote || !remote.templates || !remote.templates.length;
        var localHasProgress = localDaily > remoteDaily;

        var chain = (cloudEmpty || localHasProgress)
          ? pushState(merged).then(function () { return merged; }).catch(function () { return merged; })
          : Promise.resolve(merged);

        return chain.then(function (data) {
          live = true;
          subscribeRealtime();
          return { ok: true, data: data, degraded: false };
        });
      }).catch(function () {
        subscribeRealtime();
        ensureQueue().enqueue('ready-fallback');
        return { ok: true, data: mergeSeedIfEmpty(null, seed), degraded: true, local: true };
      });
    });

    return readyPromise;
  }

  function updateTaskProgress(dayKey, puestoId, taskId, patch, userName) {
    var base = currentStoreState();
    return withSeed(base).then(function (safe) {
      if (base && base.daily) safe.daily = base.daily;
      var tasks = C().ensurePuestoBucket(safe, dayKey, puestoId);
      var rec = Object.assign({}, tasks[taskId] || C().emptyTaskProgress());
      var prevEstado = C().normalizeEstado(rec.estado);
      if (patch.estado) rec.estado = C().normalizeEstado(patch.estado);
      if (patch.comentarios !== undefined) rec.comentarios = String(patch.comentarios || '');
      if (patch.horaEjecucion !== undefined) rec.horaEjecucion = String(patch.horaEjecucion || '');
      rec.updatedAt = new Date().toISOString();
      rec.updatedBy = String(userName || '');
      rec.history = Array.isArray(rec.history) ? rec.history.slice() : [];
      if (patch.estado && rec.estado !== prevEstado) {
        rec.history.push({
          from: prevEstado,
          to: rec.estado,
          at: rec.updatedAt,
          by: rec.updatedBy
        });
        if (rec.estado === C().ESTADO_COMPLETADO && !rec.horaEjecucion) {
          rec.horaEjecucion = C().formatClockTime().slice(0, 5);
        }
        if (rec.estado !== C().ESTADO_COMPLETADO && prevEstado === C().ESTADO_COMPLETADO) {
          rec.horaEjecucion = '';
        }
      }
      tasks[taskId] = rec;
      safe.updatedAt = rec.updatedAt;
      return pushState(safe).then(function () {
        return rec;
      }).catch(function () {
        notify('sync', safe);
        return rec;
      });
    });
  }

  function teardown() {
    if (unsub) {
      try { unsub(); } catch (e) { /* noop */ }
    }
    unsub = null;
    if (stopWatchdog) {
      try { stopWatchdog(); } catch (e) { /* noop */ }
      stopWatchdog = null;
    }
  }

  global.PlatformAgendaSync = {
    MODULE: MODULE,
    FB_PATH: FB_PATH,
    ready: ready,
    pullState: pullState,
    pushState: pushState,
    updateTaskProgress: updateTaskProgress,
    onChange: onChange,
    isLive: function () { return live; },
    mergeSeedIfEmpty: mergeSeedIfEmpty,
    mergeAgendaStates: mergeAgendaStates,
    teardown: teardown
  };
})(typeof window !== 'undefined' ? window : this);
