/**
 * Checklist Reglas de Oro del supervisor — contenido del Excel de entrenamiento.
 */
(function (global) {
  'use strict';

  var DRAFT_KEY = 'ac001-checklist-reglas-oro-draft';
  var LIST_KEY = 'ac001-checklist-reglas-oro';
  var NUBE = 'platform/checklist-reglas-oro';
  var catalog = null;
  var state = null;
  var hostEl = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function todayKey() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santo_Domingo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function itemKey(areaId, n) {
    return areaId + '-' + n;
  }

  function blankState() {
    return {
      area: 'recepcion',
      supervisores: { recepcion: '', despacho: '' },
      turno: 'Mañana',
      fecha: todayKey(),
      respuestas: {}
    };
  }

  function readJson(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* noop */ }
  }

  function loadCatalog() {
    if (catalog) return Promise.resolve(catalog);
    return fetch('data/checklist-reglas-oro.json?v=2', { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('checklist'); return res.json(); })
      .then(function (data) { catalog = data; return data; });
  }

  function areaById(id) {
    var areas = (catalog && catalog.areas) || [];
    for (var i = 0; i < areas.length; i++) {
      if (areas[i].id === id) return areas[i];
    }
    return areas[0] || { id: '', title: '', items: [] };
  }

  function capture() {
    if (!hostEl || !state) return;
    var sup = hostEl.querySelector('[data-oro="supervisor"]');
    var turno = hostEl.querySelector('[data-oro="turno"]');
    var fecha = hostEl.querySelector('[data-oro="fecha"]');
    if (!state.supervisores) state.supervisores = { recepcion: '', despacho: '' };
    if (sup && state.area) state.supervisores[state.area] = sup.value;
    if (turno) state.turno = turno.value;
    if (fecha) state.fecha = fecha.value;
    hostEl.querySelectorAll('[data-oro-item]').forEach(function (row) {
      var id = row.getAttribute('data-oro-item');
      var on = row.querySelector('.oro-cumple button.is-si, .oro-cumple button.is-no, .oro-cumple button.is-na');
      var obs = row.querySelector('[data-oro-field="observacion"]');
      var acc = row.querySelector('[data-oro-field="accion"]');
      state.respuestas[id] = {
        cumple: on ? on.getAttribute('data-value') : '',
        observacion: obs ? obs.value.trim() : '',
        accion: acc ? acc.value.trim() : ''
      };
    });
    writeJson(DRAFT_KEY, state);
  }

  function cumpleClass(value) {
    if (value === 'Sí') return ' is-si';
    if (value === 'No') return ' is-no';
    if (value === 'N/A') return ' is-na';
    return '';
  }

  function render() {
    if (!hostEl || !catalog || !state) return;
    var area = areaById(state.area);
    var nombres = area.supervisores || [];
    var elegido = (state.supervisores && state.supervisores[area.id]) || '';
    var opciones = '<option value="">Seleccione su nombre</option>' + nombres.map(function (nombre) {
      return '<option value="' + esc(nombre) + '"' + (elegido === nombre ? ' selected' : '') + '>' + esc(nombre) + '</option>';
    }).join('');
    var tabs = (catalog.areas || []).map(function (a) {
      var etiqueta = a.id === 'recepcion' ? 'Recepción' : (a.id === 'despacho' ? 'Despacho' : a.title);
      return '<button type="button" class="agenda-check__tab' + (a.id === area.id ? ' is-on' : '') + '" data-oro-area="' + esc(a.id) + '">' + esc(etiqueta) + '</button>';
    }).join('');
    var turnos = (catalog.turnos || []).map(function (t) {
      return '<option value="' + esc(t) + '"' + (state.turno === t ? ' selected' : '') + '>' + esc(t) + '</option>';
    }).join('');
    var cards = (area.items || []).map(function (item) {
      var id = itemKey(area.id, item.n);
      var ans = state.respuestas[id] || {};
      var buttons = (catalog.cumple || []).map(function (opt) {
        var on = ans.cumple === opt ? cumpleClass(opt) : '';
        return '<button type="button" data-value="' + esc(opt) + '" class="' + on.trim() + '">' + esc(opt) + '</button>';
      }).join('');
      return '<article class="oro-item" data-oro-item="' + esc(id) + '">' +
        '<div class="oro-item__top"><span class="oro-item__n">' + esc(item.n) + '</span><span class="oro-item__fase">' + esc(item.fase) + '</span></div>' +
        '<h3>' + esc(item.regla) + '</h3>' +
        '<p>' + esc(item.verifica) + '</p>' +
        '<p class="oro-item__ev">Evidencia: ' + esc(item.evidencia) + '</p>' +
        '<div class="oro-item__row">' +
          '<div><span>Cumple</span><div class="oro-cumple" role="group" aria-label="Cumple">' + buttons + '</div></div>' +
          '<label>Observación<input data-oro-field="observacion" type="text" maxlength="240" value="' + esc(ans.observacion || '') + '"></label>' +
          '<label>Acción<input data-oro-field="accion" type="text" maxlength="240" value="' + esc(ans.accion || '') + '"></label>' +
        '</div></article>';
    }).join('');

    hostEl.innerHTML =
      '<div class="agenda-check__wrap">' +
        '<header class="agenda-check__head">' +
          '<p class="agenda-check__kicker">' + esc(catalog.subtitle) + '</p>' +
          '<h1>' + esc(catalog.title) + '</h1>' +
          '<p class="agenda-check__purpose">' + esc(catalog.purpose) + '</p>' +
          '<p class="agenda-check__purpose">Frecuencia: ' + esc(catalog.frequency) + '</p>' +
        '</header>' +
        '<div class="agenda-check__area">' +
          '<p class="agenda-check__area-label">Área</p>' +
          '<div class="agenda-check__tabs">' + tabs + '</div>' +
        '</div>' +
        '<div class="agenda-check__meta">' +
          '<label>Supervisor<select data-oro="supervisor" required>' + opciones + '</select></label>' +
          '<label>Turno<select data-oro="turno">' + turnos + '</select></label>' +
          '<label>Fecha<input data-oro="fecha" type="date" value="' + esc(state.fecha) + '"></label>' +
        '</div>' +
        cards +
        '<div class="agenda-check__actions">' +
          '<button type="button" class="btn btn-primary" data-oro-save>Guardar checklist</button>' +
          '<p class="agenda-check__status" data-oro-status hidden></p>' +
        '</div>' +
      '</div>';
  }

  function pendingCount() {
    var n = 0;
    (catalog.areas || []).forEach(function (area) {
      if (!state.supervisores || !state.supervisores[area.id]) return;
      (area.items || []).forEach(function (item) {
        var ans = state.respuestas[itemKey(area.id, item.n)];
        if (!ans || !ans.cumple) n += 1;
      });
    });
    return n;
  }

  function publicar(list) {
    var B = global.PlatformFirebaseBridge;
    if (!B || !B.push) return Promise.resolve(false);
    var ready = B.ensureReady ? B.ensureReady() : Promise.resolve();
    return ready.then(function () {
      return B.push(NUBE, { items: list.slice(0, 80), updatedAt: new Date().toISOString() });
    }).then(function () { return true; }).catch(function () { return false; });
  }

  function save() {
    capture();
    var status = hostEl.querySelector('[data-oro-status]');
    var faltante = '';
    (catalog.areas || []).forEach(function (area) {
      if (faltante) return;
      var marcado = (area.items || []).some(function (item) {
        var ans = state.respuestas[itemKey(area.id, item.n)];
        return ans && (ans.cumple || ans.observacion || ans.accion);
      });
      var pideNombre = area.id === state.area || marcado;
      if (pideNombre && !(state.supervisores && state.supervisores[area.id])) {
        faltante = area.id === 'despacho' ? 'despacho' : 'recepción';
      }
    });
    if (faltante) {
      if (status) {
        status.hidden = false;
        status.textContent = 'Seleccione su nombre en ' + faltante + '.';
        status.style.color = '#b91c1c';
      }
      return;
    }
    var record = {
      id: 'oro-' + Date.now().toString(36),
      at: new Date().toISOString(),
      fecha: state.fecha,
      turno: state.turno,
      supervisor: state.supervisores[state.area] || '',
      supervisores: state.supervisores,
      respuestas: state.respuestas
    };
    var list = readJson(LIST_KEY);
    if (!Array.isArray(list)) list = [];
    list.unshift(record);
    list = list.slice(0, 80);
    writeJson(LIST_KEY, list);
    var faltan = pendingCount();
    publicar(list).then(function (ok) {
      if (!status) return;
      status.hidden = false;
      status.style.color = '#047857';
      status.textContent = ok
        ? (faltan ? 'Guardado. Faltan ' + faltan + ' reglas por marcar.' : 'Checklist guardado.')
        : (faltan ? 'Guardado en este equipo. Faltan ' + faltan + ' reglas por marcar.' : 'Checklist guardado en este equipo.');
    });
  }

  function onClick(ev) {
    var areaBtn = ev.target.closest('[data-oro-area]');
    if (areaBtn) {
      capture();
      state.area = areaBtn.getAttribute('data-oro-area');
      render();
      return;
    }
    var cumple = ev.target.closest('.oro-cumple button');
    if (cumple) {
      var group = cumple.parentNode;
      group.querySelectorAll('button').forEach(function (btn) {
        btn.classList.remove('is-si', 'is-no', 'is-na');
      });
      cumple.classList.add(cumpleClass(cumple.getAttribute('data-value')).trim());
      capture();
      return;
    }
    if (ev.target.closest('[data-oro-save]')) save();
  }

  function open(el) {
    hostEl = el;
    return loadCatalog().then(function () {
      var draft = readJson(DRAFT_KEY);
      state = draft && draft.respuestas ? draft : blankState();
      if (!state.fecha) state.fecha = todayKey();
      if (!state.area) state.area = 'recepcion';
      if (!state.respuestas) state.respuestas = {};
      if (!state.supervisores) state.supervisores = { recepcion: '', despacho: '' };
      render();
      if (!hostEl._oroBound) {
        hostEl.addEventListener('click', onClick);
        hostEl.addEventListener('input', function () { capture(); });
        hostEl.addEventListener('change', function () { capture(); });
        hostEl._oroBound = true;
      }
    }).catch(function () {
      if (hostEl) hostEl.innerHTML = '<div class="agenda-check__wrap"><p>No se pudo cargar el checklist.</p></div>';
    });
  }

  global.PlatformAgendaChecklist = { open: open };
})(typeof window !== 'undefined' ? window : this);
