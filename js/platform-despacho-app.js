/**
 * Aplicación standalone — Portal Despacho (login y sesión propios)
 */
(function (global) {
  'use strict';

  var PC = global.PanelCore;
  var Auth = global.PlatformDespachoAuth;

  function bootError(msg) {
    var box = document.createElement('p');
    box.className = 'noscript-msg';
    box.textContent = msg;
    document.body.appendChild(box);
  }

  if (!PC || !Auth) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        bootError('Error al cargar el portal de despacho. Usa http://localhost:8080/despacho.html (no abras el archivo directo).');
      });
    } else {
      bootError('Error al cargar el portal de despacho. Usa http://localhost:8080/despacho.html (no abras el archivo directo).');
    }
    return;
  }

  var $ = PC.$;

  var state = {
    user: null,
    screen: 'registro',
    despachoArea: 'preparador',
    _sessionTouchBound: false
  };

  function toast(msg, type) {
    if (!global.PlatformToast || !msg) return;
    if (type === 'err') global.PlatformToast.error(msg);
    else if (type === 'ok') global.PlatformToast.success(msg);
    else if (type === 'warn') global.PlatformToast.warning(msg);
    else global.PlatformToast.info(msg);
  }

  function showAuthError(msg) {
    var el = $('despAuthError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function setAuthVisible(visible) {
    var overlay = $('despAuthOverlay');
    var app = $('despApp');
    if (overlay) {
      overlay.classList.toggle('is-hidden', !visible);
      overlay.hidden = !visible;
      overlay.setAttribute('aria-hidden', visible ? 'false' : 'true');
      if (!visible) {
        // !important: despacho-auth.css tenía display:flex !important que anulaba .is-hidden
        overlay.style.setProperty('display', 'none', 'important');
        overlay.style.setProperty('pointer-events', 'none', 'important');
        overlay.style.setProperty('visibility', 'hidden', 'important');
      } else {
        overlay.style.removeProperty('display');
        overlay.style.removeProperty('pointer-events');
        overlay.style.removeProperty('visibility');
      }
    }
    if (app) {
      app.classList.toggle('is-hidden', visible);
      if (visible) {
        app.style.pointerEvents = 'none';
        app.setAttribute('aria-hidden', 'true');
        app.setAttribute('inert', '');
      } else {
        app.style.pointerEvents = 'auto';
        app.removeAttribute('aria-hidden');
        app.removeAttribute('inert');
      }
    }
    document.body.classList.toggle('auth-locked', visible);
    document.body.classList.toggle('despacho-dash-view', !visible);
  }

  function showDespAuthRoleFeedback(card) {
    var picker = card && card.closest('.auth-role-picker');
    if (picker) {
      picker.classList.remove('role-area-pulse');
      void picker.offsetWidth;
      picker.classList.add('role-area-pulse');
    }
  }

  function getSelectedAuthArea() {
    var checked = document.querySelector('input[name="despAuthArea"]:checked');
    return checked ? String(checked.value || '').trim() : 'preparador';
  }

  function syncRolePickerFromInput() {
    var checked = document.querySelector('input[name="despAuthArea"]:checked');
    if (!checked) return;
    var label = document.querySelector('label.desp-auth-role-card[for="' + checked.id + '"]');
    if (label) applyRolePicker(label);
  }

  function applyRolePicker(card) {
    if (!card) return;
    var role = card.getAttribute('data-role') || '';
    var radio = card.getAttribute('for') ? document.getElementById(card.getAttribute('for')) : null;
    if (radio && !radio.checked) radio.checked = true;

    document.querySelectorAll('.desp-auth-role-card').forEach(function (btn) {
      var active = btn === card;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('role-select-in', active);
      if (!active) btn.classList.remove('role-select-in');
    });
    var form = $('despAuthForm');
    if (form) form.setAttribute('data-selected-area', role);
    showDespAuthRoleFeedback(card);
  }

  function setLoginLoading(loading) {
    var btn = $('despAuthSubmit');
    if (!btn) return;
    btn.classList.toggle('is-loading', loading);
    btn.disabled = loading;
  }

  function initPasswordToggle() {
    var btn = $('despBtnTogglePassword');
    var input = $('despAuthPassword');
    if (!btn || !input || btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Ocultar' : 'Ver';
      btn.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
  }

  function doLogin() {
    var username = PC.sanitizeUsername($('despAuthUsername') && $('despAuthUsername').value);
    var password = String(($('despAuthPassword') && $('despAuthPassword').value) || '').trim();

    showAuthError('');
    var allowed = PC.checkDespachoLoginAllowed();
    if (!allowed.ok) {
      showAuthError(allowed.message);
      return;
    }
    if (!username) {
      showAuthError('Escribe el usuario.');
      $('despAuthUsername') && $('despAuthUsername').focus();
      return;
    }
    if (!password) {
      showAuthError('Escribe la contraseña.');
      $('despAuthPassword') && $('despAuthPassword').focus();
      return;
    }
    if (password.length > PC.PASSWORD_MAX) {
      showAuthError('Contraseña demasiado larga.');
      return;
    }

    setLoginLoading(true);
    var Sec = global.PlatformSecurity;
    var verifyHuman = Sec && Sec.verifyBeforeLogin
      ? Sec.verifyBeforeLogin({ portal: 'despacho', form: $('despAuthForm') })
      : Promise.resolve({ ok: true });

    function attemptLogin() {
      try {
        var hash = PC.sha256Sync(password);
        var user = Auth.authenticate(username, hash);
        setLoginLoading(false);
        if (!user) {
          PC.recordDespachoLoginFailure();
          if (Sec && Sec.resetHumanVerify) Sec.resetHumanVerify($('despAuthForm'), { reason: 'auth-failed' });
          showAuthError('Usuario o contraseña incorrectos.');
          return;
        }
        var area = getSelectedAuthArea();
        if (area === 'validador' && !Auth.canValidate(user.role)) {
          showAuthError('Tu usuario no tiene acceso como Validador. Elige Preparador.');
          return;
        }
        user.despachoArea = area;
        PC.clearDespachoLoginAttempts();
        PC.persistRememberedLoginUsername(
          'despacho',
          username,
          !!($('despAuthRememberUser') && $('despAuthRememberUser').checked)
        );
        PC.saveDespachoSession(user);
        enterApp(user);
        toast('Bienvenido al portal de despacho, ' + (user.name || user.username) + '.', 'ok');
      } catch (err) {
        setLoginLoading(false);
        showAuthError('No se pudo validar la sesión. Intenta de nuevo.');
      }
    }

    verifyHuman.then(function (human) {
      if (!human || !human.ok) {
        setLoginLoading(false);
        showAuthError((human && human.error) || 'Completa la verificación humana.');
        if (Sec && Sec.resetHumanVerify) Sec.resetHumanVerify($('despAuthForm'));
        return;
      }
      var refresh = (global.PlatformWebUsers && global.PlatformWebUsers.refresh)
        ? global.PlatformWebUsers.refresh()
        : Promise.resolve({ ok: true });
      var timed = new Promise(function (resolve) {
        global.setTimeout(function () { resolve({ ok: false, reason: 'refresh-timeout' }); }, 2500);
        refresh.then(resolve).catch(function () { resolve({ ok: false }); });
      });
      timed.then(attemptLogin).catch(attemptLogin);
    }).catch(function () {
      setLoginLoading(false);
      showAuthError('No se pudo validar. Intenta de nuevo.');
    });
  }

  function initAuth() {
    var form = $('despAuthForm');
    if (!form) return;

    document.querySelectorAll('input[name="despAuthArea"]').forEach(function (radio) {
      radio.addEventListener('change', syncRolePickerFromInput);
    });

    document.querySelectorAll('.desp-auth-role-card').forEach(function (label) {
      label.addEventListener('click', function () {
        var id = label.getAttribute('for');
        var radio = id ? document.getElementById(id) : null;
        if (radio && !radio.checked) {
          radio.checked = true;
          applyRolePicker(label);
        }
      });
    });

    PC.bindOnce(form, 'submit', function (ev) {
      ev.preventDefault();
      doLogin();
    });

    syncRolePickerFromInput();
    initPasswordToggle();
    PC.applyRememberedLoginUsername('despacho', $('despAuthUsername'), $('despAuthRememberUser'));
    if (global.PlatformSecurity && global.PlatformSecurity.mountLoginForm) {
      global.PlatformSecurity.mountLoginForm(form, 'despacho');
    }
  }

  function tryRestoreSession() {
    var session = PC.getDespachoSession();
    if (!session) return false;
    var user = Auth.getUserById(session.userId);
    if (!user) {
      PC.clearDespachoSession();
      return false;
    }
    state.despachoArea = session.despachoArea === 'validador' ? 'validador' : 'preparador';
    user.despachoArea = state.despachoArea;
    if (session.registeredRole) user.registeredRole = session.registeredRole;
    if (session.isPrimaryAdmin) user.isPrimaryAdmin = true;
    state.screen = state.despachoArea === 'validador' ? 'validador' : 'registro';
    enterApp(user);
    return true;
  }

  function bindSessionTouch() {
    if (state._sessionTouchBound || !state.user) return;
    state._sessionTouchBound = true;
    ['click', 'keydown', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, function () {
        if (state.user) PC.touchDespachoSession(state.user);
      }, { passive: true });
    });
  }

  function updateRoleBadge() {
    if (!state.user) return;
    var userEl = $('despUserName');
    if (userEl) {
      userEl.textContent = Auth.getDisplayName
        ? Auth.getDisplayName(state.user)
        : (state.user.name || state.user.username);
    }
    var badge = $('despRoleBadge');
    if (!badge) return;
    badge.textContent = state.despachoArea === 'validador'
      ? (Auth.getRoleLabel ? Auth.getRoleLabel(state.user) : 'Validador')
      : 'Preparador';
    badge.className = 'role-badge desp-role-' + (state.despachoArea === 'validador' ? 'validador' : 'preparador');
  }

  function renderDespacho() {
    var host = $('despModule');
    if (!host || !global.PlatformDespachoUI) return;

    global.PlatformDespachoUI.render(host, global.PlatformDespachoStore.load(), {
      user: state.user,
      canValidate: state.despachoArea === 'validador',
      isDespachoAdmin: Auth.isDespachoAdmin ? Auth.isDespachoAdmin(state.user) : false,
      despachoArea: state.despachoArea || 'preparador',
      screen: state.screen,
      onScreenChange: function (s) {
        state.screen = s;
      }
    });

    updateDespachoSyncLabel();
  }

  function updateDespachoSyncLabel() {
    var data = global.PlatformDespachoStore.load();
    if ($('despSyncLabel')) {
      $('despSyncLabel').textContent = data && data.updatedAt
        ? PC.formatDateTime(new Date(data.updatedAt))
        : '—';
    }
  }

  function updateDespachoCloudBanner(status) {
    var banner = $('despCloudBanner');
    if (!banner) return;
    status = status || {};
    if (status.level === 'err') {
      banner.hidden = false;
      banner.className = 'desp-cloud-banner desp-cloud-banner--err';
      banner.textContent = status.text || 'Sync entre PCs no disponible.';
      return;
    }
    if (status.level === 'warn') {
      banner.hidden = false;
      banner.className = 'desp-cloud-banner desp-cloud-banner--warn';
      banner.textContent = status.text || '';
      return;
    }
    banner.hidden = true;
    banner.textContent = '';
    banner.className = 'desp-cloud-banner';
  }

  function enterApp(user) {
    state.user = user;
    state.despachoArea = user.despachoArea === 'validador' ? 'validador' : 'preparador';
    state.screen = state.despachoArea === 'validador' ? 'validador' : 'registro';
    user.despachoArea = state.despachoArea;
    document.body.classList.add('desp-controller-mode');
    clearLocalPresentOverlays();
    setAuthVisible(false);
    updateRoleBadge();
    renderDespacho();
    bindSessionTouch();
    if (PC.initGestures) PC.initGestures($('despApp'));
  }

  function clearLocalPresentOverlays() {
    ['despGlobalLivePresent', 'despGlobalLiveLista'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.hidden = true;
        el.innerHTML = '';
      }
    });
    document.body.classList.remove('desp-live-present-on', 'desp-live-lista-on');
  }

  function logout() {
    if (global.PlatformDespachoUI) global.PlatformDespachoUI.destroy();
    PC.clearDespachoSession();
    state.user = null;
    state.despachoArea = 'preparador';
    state._sessionTouchBound = false;
    setAuthVisible(true);
    var pwd = $('despAuthPassword');
    if (pwd) pwd.value = '';
    showAuthError('');
  }

  function applyTheme(theme) {
    var next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try {
      var raw = localStorage.getItem('almacen_platform_config');
      var config = raw ? JSON.parse(raw) : {};
      config.theme = next;
      localStorage.setItem('almacen_platform_config', JSON.stringify(config));
    } catch (e) { /* ignore */ }
    return next;
  }

  function initTheme() {
    /* Solo fuerza tema claro. Nunca toca datos de despacho (pedidos/historial). */
    var canonKey = 'almacen_despacho_theme_canon';
    var canonVer = '2026-11-18-light-unified';
    applyTheme('light');
    try {
      localStorage.setItem(canonKey, canonVer);
    } catch (e) { /* ignore */ }

    var btn = $('despBtnTheme');
    if (btn) {
      btn.hidden = true;
      btn.setAttribute('aria-hidden', 'true');
      btn.tabIndex = -1;
    }
  }

  function init() {
    var start = function () {
      initTheme();
      initAuth();
      PC.bindOnce($('despBtnLogout'), 'click', logout);
      PC.bindOnce($('despBtnRefresh'), 'click', function () {
        var cloud = global.PlatformDespachoCloudSync;
        var done = function () { renderDespacho(); };
        if (cloud && cloud.forceResyncFromCloud) {
          toast('Sincronizando desde la nube…', 'ok');
          cloud.forceResyncFromCloud().then(done).catch(done);
        } else if (cloud && cloud.pullAll) {
          cloud.pullAll().then(done).catch(done);
        } else {
          done();
        }
      });

      global.addEventListener('despacho-updated', function () {
        if (!state.user) return;
        // La tabla ya se refresca en platform-despacho-ui (bindSync) y respeta
        // el selector abierto. Un segundo render aquí cerraba el desplegable
        // y, con cientos de IDC, congelaba el panel al entrar.
        if (global.PlatformDespachoUI && global.PlatformDespachoUI.render) return;
        renderDespacho();
      });

      global.addEventListener('despacho-live-share', function () { /* pantalla externa */ });
      global.addEventListener('despacho-live-lista', function () { /* pantalla externa */ });

      clearLocalPresentOverlays();

      global.addEventListener('despacho-web-wiped', function () {
        if (!state.user) return;
        if (typeof renderDespacho === 'function') renderDespacho();
        updateDespachoSyncLabel();
      });

      global.addEventListener('lan-sync', function (ev) {
        if (!state.user) return;
        if (!ev.detail || ev.detail.store === 'despacho') updateDespachoSyncLabel();
      });

      var cloudWarnShown = false;
      global.addEventListener('despacho-cloud-status', function (ev) {
        if (!state.user) return;
        var d = ev.detail || {};
        updateDespachoCloudBanner(d);
        if (d.level === 'err' && !cloudWarnShown) {
          cloudWarnShown = true;
          toast(d.text, 'warn');
        }
      });
      global.addEventListener('firebase-connection', function (ev) {
        if (!state.user) return;
        if (ev.detail && ev.detail.connected) {
          var mode = ev.detail.mode === 'rest' ? ' (nube directa)' : ' (Firebase)';
          toast('Sync en vivo conectada' + mode, 'ok');
        }
      });

      if (!tryRestoreSession()) {
        setAuthVisible(true);
      }
    };

    var started = false;
    function safeStart() {
      if (started) return;
      started = true;
      start();
    }
    if (global.PlatformWebUsers && global.PlatformWebUsers.ready) {
      global.PlatformWebUsers.ready().then(safeStart).catch(safeStart);
      global.setTimeout(safeStart, 3800);
    } else {
      safeStart();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
