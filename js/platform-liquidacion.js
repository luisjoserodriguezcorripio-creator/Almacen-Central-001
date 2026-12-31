/**
 * Monitor de liquidación de rutas.
 * Accesos en la portada. Los registros se comparten por Firebase.
 */
(function (global) {
  'use strict';

  var KEY = 'ac001-liquidacion-v1';
  var SESSION = 'ac001-liq-session';
  var PATH = 'platform/liquidacion';
  var ROLES = {
    despachador: 'Despachador',
    recibidor: 'Recibidor',
    notas_credito: 'Notas de crédito',
    supervisor: 'Supervisor',
    supervisor_despacho: 'Supervisor de Despacho',
    administrador: 'Administrador'
  };

  var app = null;
  var state = emptyState();
  var view = { screen: 'home', role: '', msg: '', msgOk: false, preview: null, q: '', desde: '', hasta: '', status: '', filtroDesp: '', filtroRec: '', filtroNc: '', filtroSv: '', svAbierta: '', marcadas: {} };
  var CAMIONES = ['T1', 'T2', 'T4', 'Frío'];
  var draft = { idc: '', idcActivo: '', cargas: [], facturas: [], validador: '', chofer: '', compartido: false, chofer2: '', compania: '', cedula: '', conduce: '', tipoCamion: '', comentarios: '', facturaPendiente: '' };
  var tomandoNota = false;
  var scanPendiente = '';
  var mapaDespachoFactura = null;
  var mapaDespachoSrc = null;
  var validadores = [];
  var choferes = [];
  var gestionPorFactura = {};
  var validadoresPedido = false;
  var saving = false;
  var cloudReady = false;
  var indice = { despacho: {}, recibo: {}, nota: {} };
  var indiceListo = false;
  var diasListos = {};
  var diasFijosBusy = false;
  var CORTE_HISTORIAL = '20261201';
  var salida = [];
  var outbox = [];
  var OUTBOX = 'ac001-liq-outbox';
  var dirty = {};

  function emptyState() {
    return {
      users: [],
      motivos: defaultMotivos(),
      despachos: [],
      recibos: [],
      notas: [],
      facturas: [],
      sv: {},
      importaciones: [],
      auditoria: [],
      choferes: []
    };
  }

  function defaultMotivos() {
    return [
      'Mercancía averiada',
      'Faltante de mercancía',
      'Devolución del cliente',
      'Error de facturación',
      'Producto equivocado',
      'Rechazo del cliente',
      'Diferencia de precio',
      'Otros'
    ].map(function (nombre, i) {
      return { id: 'm' + (i + 1), nombre: nombre, activo: true };
    });
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function fechaLocalDeIso(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return null;
    var dia = d.getDate();
    var mes = d.getMonth() + 1;
    return {
      fecha: (dia < 10 ? '0' : '') + dia + '/' + (mes < 10 ? '0' : '') + mes + '/' + d.getFullYear(),
      hora: (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(),
      key: String(d.getFullYear()) + (mes < 10 ? '0' : '') + mes + (dia < 10 ? '0' : '') + dia
    };
  }

  function ahoraLocal() {
    var local = fechaLocalDeIso(new Date().toISOString());
    return { fecha: local.fecha, hora: local.hora };
  }

  function normFactura(s) {
    return String(s || '')
      .replace(/['`´‘’‛′ʼ΄ˊʹ＇]/g, '-')
      .replace(/\s+/g, '')
      .toUpperCase();
  }

  function fijarGuionFactura(el) {
    if (!el) return;
    var next = String(el.value || '').replace(/['`´‘’‛′ʼ΄ˊʹ＇]/g, '-');
    if (next === el.value) return;
    var pos = el.selectionStart == null ? next.length : el.selectionStart;
    el.value = next;
    if (el.setSelectionRange) el.setSelectionRange(pos, pos);
  }

  function normIdc(s) {
    return String(s || '').trim().toUpperCase();
  }

  var PREFIJO_IDC = 'IDC-';

  function conPrefijoIdc(valor) {
    var resto = String(valor || '').replace(/^idc[-\s]*/i, '');
    return PREFIJO_IDC + resto;
  }

  function idcListo(valor) {
    var idc = normIdc(conPrefijoIdc(valor));
    return idc.length > PREFIJO_IDC.length ? idc : '';
  }

  function pareceIdc(valor) {
    var t = String(valor || '').trim();
    if (!t) return '';
    if (/^idc/i.test(t) || /^\d+$/.test(t)) return idcListo(t);
    return '';
  }

  function fijarPrefijoIdc(el) {
    if (!el || el.readOnly) return;
    var antes = el.value;
    var next = conPrefijoIdc(antes);
    if (next !== antes) {
      var pos = el.selectionStart || 0;
      el.value = next;
      var cursor = Math.max(PREFIJO_IDC.length, pos + (next.length - antes.length));
      if (el.setSelectionRange) el.setSelectionRange(cursor, cursor);
    } else if ((el.selectionStart || 0) < PREFIJO_IDC.length && el.setSelectionRange) {
      el.setSelectionRange(PREFIJO_IDC.length, PREFIJO_IDC.length);
    }
    draft.idc = el.value;
  }

  function hashPass(text) {
    if (global.PanelCore && global.PanelCore.sha256Sync) return global.PanelCore.sha256Sync(String(text || ''));
    return '';
  }

  function session() {
    try { return JSON.parse(global.sessionStorage.getItem(SESSION) || 'null'); }
    catch (e) { return null; }
  }

  function setSession(user, acceso) {
    if (!user) {
      global.sessionStorage.removeItem(SESSION);
      return;
    }
    global.sessionStorage.setItem(SESSION, JSON.stringify({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      acceso: acceso || user.role
    }));
  }

  function currentUser() {
    var s = session();
    if (!s) return null;
    var user = (state.users || []).filter(function (u) { return u.id === s.id && u.activo !== false; })[0];
    return user || null;
  }

  function nombreUsuario(username) {
    var clave = fold(username);
    if (!clave) return '';
    var user = (state.users || []).filter(function (u) { return fold(u.username) === clave; })[0];
    if (user && user.name) return user.name;
    return String(username || '');
  }

  function esJefe() {
    var user = currentUser();
    return !!(user && (user.role === 'administrador' || user.role === 'supervisor'));
  }

  function puedeEntrar(user, puerta) {
    if (!user || user.activo === false) return false;
    if (user.role === puerta || user.role === 'administrador') return true;
    if (user.role === 'supervisor') {
      return puerta === 'despachador' || puerta === 'recibidor' || puerta === 'notas_credito';
    }
    return false;
  }

  function veMonitor() {
    var rol = rolActivo();
    return rol === 'supervisor' || rol === 'supervisor_despacho';
  }

  function puedeCotejar() {
    return rolActivo() === 'supervisor_despacho';
  }

  function claveSv(factura) {
    return normFactura(factura).replace(/[.#$\[\]\/]/g, '_');
  }

  function valorSv(factura) {
    var rec = state.sv && state.sv[claveSv(factura)];
    if (!rec || rec.deleted) return '';
    return rec.v === 'si' || rec.v === 'no' ? rec.v : '';
  }

  function textoSv(v) {
    return v === 'si' ? 'Sí' : (v === 'no' ? 'No' : '');
  }

  function mergeSv(remote, local) {
    var out = {};
    [remote || {}, local || {}].forEach(function (mapa) {
      Object.keys(mapa).forEach(function (k) {
        var rec = mapa[k];
        if (!rec || typeof rec !== 'object') return;
        if (!rec.deleted && rec.v !== 'si' && rec.v !== 'no') return;
        var prev = out[k];
        if (!prev || String(rec.updatedAt || '') >= String(prev.updatedAt || '')) out[k] = rec;
      });
    });
    return out;
  }

  function rolActivo() {
    var user = currentUser();
    if (!user) return '';
    var s = session();
    if (s && ROLES[s.acceso] && puedeEntrar(user, s.acceso)) return s.acceso;
    return user.role;
  }

  function loadLocal() {
    try {
      var raw = JSON.parse(global.localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') state = normalize(raw);
      if ((state.despachos || []).length > 800 || (state.recibos || []).length > 800) {
        state.despachos = [];
        state.recibos = [];
        state.notas = [];
        state.facturas = [];
      }
    } catch (e) { /* vacío */ }
  }

  function asList(value) {
    if (Array.isArray(value)) return value.filter(function (item) { return item && typeof item === 'object'; });
    if (value && typeof value === 'object') {
      return Object.keys(value).map(function (key) { return value[key]; }).filter(function (item) {
        return item && typeof item === 'object';
      });
    }
    return [];
  }

  function normalize(raw) {
    raw = raw || {};
    var next = emptyState();
    next.users = asList(raw.users);
    next.motivos = asList(raw.motivos);
    if (!next.motivos.length) next.motivos = defaultMotivos();
    next.despachos = asList(raw.despachos);
    next.recibos = asList(raw.recibos);
    next.notas = asList(raw.notas);
    next.facturas = asList(raw.facturas);
    next.sv = raw.sv && typeof raw.sv === 'object' && !Array.isArray(raw.sv) ? raw.sv : {};
    next.importaciones = asList(raw.importaciones);
    next.auditoria = asList(raw.auditoria).slice(-400);
    next.choferes = asList(raw.choferes);
    return next;
  }

  function byId(list) {
    var map = {};
    (list || []).forEach(function (item) {
      if (!item || !item.id) return;
      var prev = map[item.id];
      var stamp = String(item.updatedAt || item.at || '');
      if (!prev || stamp >= String(prev.updatedAt || prev.at || '')) map[item.id] = item;
    });
    return map;
  }

  function unionChoferes(a, b) {
    var map = {};
    (a || []).concat(b || []).forEach(function (c) {
      if (!c || !c.nombre) return;
      var clave = fold(c.nombre) + '|' + fold(c.cedula || '');
      var prev = map[clave];
      if (!prev || String(c.updatedAt || '') >= String(prev.updatedAt || '')) map[clave] = c;
    });
    return Object.keys(map).map(function (clave) { return map[clave]; });
  }
  function union(a, b) {
    var map = byId(a);
    var other = byId(b);
    Object.keys(other).forEach(function (id) {
      var prev = map[id];
      var next = other[id];
      if (!prev || String(next.updatedAt || next.at || '') >= String(prev.updatedAt || prev.at || '')) map[id] = next;
    });
    return Object.keys(map).map(function (id) { return map[id]; });
  }

  function mergeState(remote, local) {
    remote = normalize(remote);
    local = normalize(local);
    var motivos = union(remote.motivos, local.motivos);
    return {
      users: union(remote.users, local.users),
      motivos: motivos.length ? motivos : defaultMotivos(),
      despachos: union(remote.despachos, local.despachos),
      recibos: union(remote.recibos, local.recibos),
      notas: union(remote.notas, local.notas),
      facturas: union(remote.facturas, local.facturas),
      sv: mergeSv(remote.sv, local.sv),
      importaciones: union(remote.importaciones, local.importaciones),
      auditoria: (remote.auditoria || []).concat(local.auditoria || []).slice(-400),
      choferes: unionChoferes(remote.choferes, local.choferes)
    };
  }

  function persistLocal() {
    try {
      var slim = {
        users: state.users,
        motivos: state.motivos,
        choferes: state.choferes,
        despachos: [],
        recibos: [],
        notas: [],
        facturas: [],
        importaciones: [],
        auditoria: (state.auditoria || []).slice(-40)
      };
      global.localStorage.setItem(KEY, JSON.stringify(slim));
    } catch (e) { /* noop */ }
  }

  function ensuciar(clave) {
    dirty[clave] = true;
  }

  function guardarOutbox() {
    try { global.localStorage.setItem(OUTBOX, JSON.stringify(outbox.slice(-500))); }
    catch (e) { /* noop */ }
  }

  function quitarDeOutbox(item) {
    var firma = JSON.stringify(item.data);
    outbox = outbox.filter(function (prev) {
      return !(prev.path === item.path && !!prev.patch === !!item.patch && JSON.stringify(prev.data) === firma);
    });
  }

  function encolar(path, data, patch) {
    var item = { path: path, data: data, patch: !!patch };
    salida.push(item);
    if (!patch) {
      outbox = outbox.filter(function (prev) { return prev.path !== path || prev.patch; });
    }
    outbox.push(item);
    if (outbox.length > 500) outbox = outbox.slice(-500);
    guardarOutbox();
  }

  function aplicarOutbox() {
    outbox.forEach(function (item) {
      if (!item || item.patch || !item.data || !item.data.id) return;
      var partes = String(item.path || '').match(/\/(despachos|recibos|notas)\//);
      if (!partes) return;
      mezclarLista(partes[1], [item.data]);
    });
  }

  function reanudarOutbox() {
    try { outbox = JSON.parse(global.localStorage.getItem(OUTBOX) || '[]') || []; }
    catch (e) { outbox = []; }
    if (!Array.isArray(outbox)) outbox = [];
    aplicarOutbox();
    salida = outbox.map(function (item) {
      return { path: item.path, data: item.data, patch: !!item.patch };
    });
  }

  function diaDeRegistro(rec) {
    var fecha = rec && rec.fecha ? rec.fecha : '';
    if (!fecha && rec && rec.facturas && rec.facturas[0]) {
      fecha = (rec.facturas[0] && rec.facturas[0].fecha) || '';
    }
    var key = ordenFecha(fecha);
    if (!key || key === '00000000') {
      var local = fechaLocalDeIso((rec && (rec.at || rec.updatedAt)) || '');
      key = local ? local.key : ordenFecha(ahoraLocal().fecha);
    }
    return key;
  }

  function publicarOperacion(tipo, rec) {
    if (!rec || !rec.id) return;
    if (!rec.updatedAt) rec.updatedAt = rec.at || nowIso();
    var dia = diaDeRegistro(rec);
    var indiceTipo = tipo === 'despachos' ? 'despacho' : (tipo === 'recibos' ? 'recibo' : 'nota');
    encolar(PATH + '/dias/' + dia + '/' + tipo + '/' + rec.id, rec.deleted ? null : rec);
    var facturas = tipo === 'despachos' ? facturasDe(rec) : [normFactura(rec.factura)];
    var marca = {};
    var hay = false;
    facturas.forEach(function (factura) {
      if (!factura) return;
      hay = true;
      if (rec.deleted) {
        marca[factura] = null;
        if (indice[indiceTipo]) delete indice[indiceTipo][factura];
      } else {
        marca[factura] = dia;
        if (!indice[indiceTipo]) indice[indiceTipo] = {};
        indice[indiceTipo][factura] = dia;
      }
    });
    if (hay) encolar(PATH + '/indice/' + indiceTipo, marca, true);
  }

  function pushCloud() {
    var bridge = global.PlatformFirebaseBridge;
    if (!bridge || !bridge.push) return Promise.resolve(false);
    if (pushCloud.ocupado) return Promise.resolve(false);
    var marcas = dirty;
    dirty = {};
    var lote = salida.splice(0, salida.length);
    var ops = [];
    function agregar(kind, run) { ops.push({ kind: kind, run: run }); }
    if (marcas.users) agregar('users', function () { return bridge.push(PATH + '/users', state.users); });
    if (marcas.choferes) agregar('choferes', function () { return bridge.push(PATH + '/choferes', state.choferes); });
    if (marcas.motivos) agregar('motivos', function () { return bridge.push(PATH + '/motivos', state.motivos); });
    if (marcas.facturas) agregar('facturas', function () { return bridge.push(PATH + '/facturas', state.facturas); });
    if (marcas.auditoria) agregar('auditoria', function () { return bridge.push(PATH + '/auditoria', (state.auditoria || []).slice(-400)); });
    lote.forEach(function (item) {
      ops.push({
        item: item,
        run: function () {
          if (item.patch && bridge.patch) return bridge.patch(item.path, item.data);
          return bridge.push(item.path, item.data);
        }
      });
    });
    if (!ops.length) return Promise.resolve(true);
    pushCloud.ocupado = true;
    return Promise.all(ops.map(function (op) {
      return Promise.resolve().then(op.run).then(function (r) { return r !== false; }, function () { return false; });
    })).then(function (oks) {
      var fallo = false;
      oks.forEach(function (ok, i) {
        if (ok) {
          if (ops[i].item) quitarDeOutbox(ops[i].item);
          return;
        }
        fallo = true;
        if (ops[i].item) salida.push(ops[i].item);
        else if (ops[i].kind) ensuciar(ops[i].kind);
      });
      guardarOutbox();
      persistLocal();
      pushCloud.ocupado = false;
      return !fallo;
    }, function () {
      lote.forEach(function (item) { salida.push(item); });
      Object.keys(marcas).forEach(function (clave) { if (marcas[clave]) ensuciar(clave); });
      pushCloud.ocupado = false;
      return false;
    });
  }

  function hayCuentas() {
    return (state.users || []).some(function (u) { return u && u.activo !== false && u.passwordHash; });
  }

  var pullBusy = false;
  var archivoBusy = false;
  var facturasBusy = false;
  var mapaChoferRecibo = null;
  var mapaChoferNota = null;
  var mapaChoferSrcRec = null;
  var mapaChoferSrcNot = null;

  function invalidarMapasChofer() {
    mapaChoferRecibo = null;
    mapaChoferNota = null;
    mapaChoferSrcRec = null;
    mapaChoferSrcNot = null;
  }

  function invalidarMapaDespacho() {
    mapaDespachoFactura = null;
    mapaDespachoSrc = null;
  }

  function asegurarMapaDespacho() {
    if (mapaDespachoFactura && mapaDespachoSrc === state.despachos) return;
    mapaDespachoFactura = {};
    (state.despachos || []).forEach(function (d) {
      if (!d || d.deleted) return;
      facturasDe(d).forEach(function (fac) {
        if (!fac) return;
        var prev = mapaDespachoFactura[fac];
        if (!prev || String(d.updatedAt || '') >= String(prev.updatedAt || '')) mapaDespachoFactura[fac] = d;
      });
    });
    mapaDespachoSrc = state.despachos;
  }

  function escaneando() {
    var el = global.document.activeElement;
    return !!(el && el.id === 'liqScan');
  }

  function liberarEscaneo() {
    tomandoNota = false;
    var vivo = global.document.getElementById('liqScan');
    var cola = scanPendiente;
    scanPendiente = '';
    if (vivo && cola) {
      var actual = String(vivo.value || '');
      if (!actual) vivo.value = cola;
      else if (actual.indexOf(cola) < 0 && cola.indexOf(actual) < 0) vivo.value = actual + cola;
      else if (cola.length > actual.length) vivo.value = cola;
    }
    if (view.monitorPendiente && !escaneando()) {
      view.monitorPendiente = false;
      if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    }
    if (vivo && facturasListas(vivo.value).facturas.length) {
      if (esNotas()) tomarEscaneoNota(vivo);
      else if (esRecibidor()) tomarEscaneoRecibo(vivo);
      else if (rolActivo() === 'despachador') tomarEscaneoDespacho(vivo);
    }
  }

  function asegurarMapasChofer() {
    if (!mapaChoferRecibo || mapaChoferSrcRec !== state.recibos) {
      mapaChoferRecibo = {};
      (state.recibos || []).forEach(function (row) {
        if (!row || row.deleted || !row.chofer) return;
        var fac = normFactura(row.factura);
        if (!fac) return;
        var prev = mapaChoferRecibo[fac];
        if (!prev || String(row.updatedAt || '') >= String(prev.updatedAt || '')) {
          mapaChoferRecibo[fac] = {
            chofer: row.chofer,
            compania: row.compania || '',
            cedula: row.cedula || '',
            updatedAt: row.updatedAt || ''
          };
        }
      });
      mapaChoferSrcRec = state.recibos;
    }
    if (!mapaChoferNota || mapaChoferSrcNot !== state.notas) {
      mapaChoferNota = {};
      (state.notas || []).forEach(function (row) {
        if (!row || row.deleted || !row.chofer) return;
        var fac = normFactura(row.factura);
        if (!fac) return;
        var prev = mapaChoferNota[fac];
        if (!prev || String(row.updatedAt || '') >= String(prev.updatedAt || '')) {
          mapaChoferNota[fac] = {
            chofer: row.chofer,
            compania: row.compania || '',
            cedula: row.cedula || '',
            updatedAt: row.updatedAt || ''
          };
        }
      });
      mapaChoferSrcNot = state.notas;
    }
  }

  function refrescarTrasNube(first, antes) {
    cloudReady = true;
    view.cargaFallo = false;
    invalidarMapasChofer();
    invalidarMapaDespacho();
    reconstruirChoferes();
    if (tomandoNota || escaneando()) {
      view.monitorPendiente = true;
      return;
    }
    if (escribiendo()) {
      if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    } else if (first || firmaEstado(state) !== antes) render();
    else if (view.monitorPendiente) {
      view.monitorPendiente = false;
      if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    }
  }

  function pullFacturasSupervisor(bridge) {
    if (view.archivoListo || facturasBusy || !bridge || !bridge.pull) return;
    if (!veMonitor()) return;
    facturasBusy = true;
    var antes = firmaEstado(state);
    bridge.pull(PATH + '/facturas', 120000).then(function (data) {
      facturasBusy = false;
      var lista = asList(data);
      if (!lista.length) return;
      state.facturas = lista;
      view.archivoListo = true;
      view.monitorSucio = true;
      refrescarTrasNube(false, antes);
    }, function () {
      facturasBusy = false;
    });
  }

  function pullSv(bridge) {
    if (!bridge || !bridge.pull || !veMonitor()) return;
    bridge.pull(PATH + '/sv', 20000).then(function (mapa) {
      if (!mapa || typeof mapa !== 'object') return;
      var antes = firmaEstado(state);
      state.sv = mergeSv(mapa, state.sv);
      view.monitorSucio = true;
      if (firmaEstado(state) !== antes && global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    });
  }

  function pullHistorial(bridge) {
    if (view.historialListo || archivoBusy || !bridge || !bridge.pull) return;
    archivoBusy = true;
    var antes = firmaEstado(state);
    Promise.all(['despachos', 'recibos', 'notas'].map(function (tipo) {
      return bridge.pull(PATH + '/' + tipo, 120000).then(function (data) {
        var lista = asList(data);
        if (lista.length) mezclarLista(tipo, lista);
        return lista.length;
      });
    })).then(function (cantidades) {
      archivoBusy = false;
      if (cantidades.some(function (n) { return n > 0; })) view.historialListo = true;
      refrescarTrasNube(false, antes);
    }, function () {
      archivoBusy = false;
    });
  }

  function hoyClave() {
    return ordenFecha(ahoraLocal().fecha);
  }

  function listaDias(desde, hasta, tope) {
    if (desde > hasta) {
      var swap = desde;
      desde = hasta;
      hasta = swap;
    }
    var cursor = new Date(+desde.slice(0, 4), +desde.slice(4, 6) - 1, +desde.slice(6, 8));
    var fin = new Date(+hasta.slice(0, 4), +hasta.slice(4, 6) - 1, +hasta.slice(6, 8));
    var out = [];
    var guard = 0;
    while (cursor <= fin && guard < tope) {
      var mes = cursor.getMonth() + 1;
      var dia = cursor.getDate();
      out.push(String(cursor.getFullYear()) + (mes < 10 ? '0' : '') + mes + (dia < 10 ? '0' : '') + dia);
      cursor.setDate(cursor.getDate() + 1);
      guard += 1;
    }
    return out;
  }

  function clavesEnVivo() {
    var hoy = hoyClave();
    var ayerDate = new Date();
    ayerDate.setDate(ayerDate.getDate() - 1);
    var mes = ayerDate.getMonth() + 1;
    var dia = ayerDate.getDate();
    var ayer = String(ayerDate.getFullYear()) + (mes < 10 ? '0' : '') + mes + (dia < 10 ? '0' : '') + dia;
    return ayer === hoy ? [hoy] : [ayer, hoy];
  }

  function clavesHistorialFijo() {
    var hoy = hoyClave();
    if (hoy < CORTE_HISTORIAL) return [hoy];
    return listaDias(CORTE_HISTORIAL, hoy, 400);
  }

  function mezclarLista(tipo, data) {
    var incoming = asList(data);
    if (!incoming.length) return;
    var map = byId(state[tipo]);
    incoming.forEach(function (item) {
      if (!item || !item.id) return;
      var prev = map[item.id];
      if (!prev || String(item.updatedAt || item.at || '') >= String(prev.updatedAt || prev.at || '')) map[item.id] = item;
    });
    state[tipo] = Object.keys(map).map(function (id) { return map[id]; });
    if (tipo === 'despachos') invalidarMapaDespacho();
    view.despSucio = true;
    view.recSucio = true;
    view.notSucio = true;
    view.monitorSucio = true;
  }

  function pullDia(bridge, dia, forzar) {
    if (!forzar && diasListos[dia]) return Promise.resolve(0);
    return Promise.all(['despachos', 'recibos', 'notas'].map(function (tipo) {
      var path = PATH + '/dias/' + dia + '/' + tipo;
      var pedido = bridge.pullResult
        ? bridge.pullResult(path, 20000)
        : bridge.pull(path, 20000).then(function (value) {
          return value && typeof value === 'object' ? { ok: true, value: value } : { ok: false, value: null };
        });
      return pedido.then(function (res) {
        if (!res || res.ok === false) return -1;
        var lista = asList(res.value);
        if (lista.length) mezclarLista(tipo, lista);
        return lista.length;
      }, function () { return -1; });
    })).then(function (cantidades) {
      if (cantidades.some(function (n) { return n < 0; })) return 0;
      if (!forzar) diasListos[dia] = true;
      return 1;
    });
  }

  function pullDiasFijos(bridge) {
    if (diasFijosBusy || !bridge) return;
    var pendientes = clavesHistorialFijo().filter(function (dia) { return !diasListos[dia]; });
    if (!pendientes.length) return;
    diasFijosBusy = true;
    function lote(i) {
      if (i >= pendientes.length) {
        diasFijosBusy = false;
        return;
      }
      Promise.all(pendientes.slice(i, i + 3).map(function (dia) {
        return pullDia(bridge, dia, false);
      })).then(function () {
        if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
        lote(i + 3);
      }, function () {
        diasFijosBusy = false;
      });
    }
    lote(0);
  }

  function pullCloud() {
    var bridge = global.PlatformFirebaseBridge;
    var first = !cloudReady;
    if (!bridge || !bridge.pull) {
      cloudReady = true;
      if (first) render();
      return Promise.resolve();
    }
    if (salida.length) pushCloud();
    aplicarOutbox();
    if (pullBusy) return Promise.resolve();
    pullBusy = true;
    var jobs = [];
    jobs.push(bridge.pull(PATH + '/users', 20000).then(function (users) {
      var lista = asList(users);
      if (lista.length) state.users = lista;
    }));
    jobs.push(bridge.pull(PATH + '/choferes', 20000).then(function (lista) {
      var next = asList(lista);
      if (next.length) state.choferes = unionChoferes(state.choferes, next);
    }));
    jobs.push(bridge.pull(PATH + '/motivos', 20000).then(function (lista) {
      var next = asList(lista);
      if (next.length) state.motivos = next;
    }));
    if (!indiceListo) {
      indiceListo = true;
      Promise.all(['despacho', 'recibo', 'nota'].map(function (tipo) {
        return bridge.pull(PATH + '/indice/' + tipo, 30000).then(function (mapa) {
          if (mapa && typeof mapa === 'object' && Object.keys(mapa).length) indice[tipo] = mapa;
        });
      })).then(function () {}, function () { indiceListo = false; });
    }
    clavesEnVivo().forEach(function (dia) {
      jobs.push(pullDia(bridge, dia, true));
    });
    pullDiasFijos(bridge);
    pullHistorial(bridge);
    pullFacturasSupervisor(bridge);
    pullSv(bridge);
    var antes = firmaEstado(state);
    return Promise.all(jobs).then(function () {
      pullBusy = false;
      refrescarTrasNube(first, antes);
    }, function () {
      cloudReady = true;
      pullBusy = false;
      view.cargaFallo = !(state.users || []).length;
      reconstruirChoferes();
      render();
    });
  }

  function firmaEstado(st) {
    function lado(list) {
      var n = (list || []).length;
      var mark = '';
      var i;
      for (i = 0; i < n; i++) {
        var u = (list[i] && list[i].updatedAt) || '';
        if (u > mark) mark = u;
      }
      return n + '@' + mark;
    }
    st = st || {};
    var sv = st.sv || {};
    var svKeys = Object.keys(sv);
    var svMark = '';
    svKeys.forEach(function (k) {
      var t = (sv[k] && sv[k].updatedAt) || '';
      if (t > svMark) svMark = t;
    });
    return [lado(st.facturas), lado(st.despachos), lado(st.recibos), lado(st.notas), lado(st.users), lado(st.choferes), svKeys.length + '@' + svMark].join('|');
  }

  function audit(accion, detalle) {
    var user = currentUser();
    state.auditoria.push({
      id: uid('a'),
      at: nowIso(),
      usuario: user ? user.username : '',
      accion: accion,
      detalle: detalle
    });
    if (state.auditoria.length > 400) state.auditoria = state.auditoria.slice(-400);
    ensuciar('auditoria');
  }

  function commit() {
    saving = true;
    persistLocal();
    return pushCloud().then(function (ok) {
      saving = false;
      if (ok === false) say('Registro guardado en este equipo. Se reenvía hasta quedar en la nube.', true);
      render();
      return ok;
    }, function () {
      saving = false;
      say('Registro guardado en este equipo. Se reenvía hasta quedar en la nube.', true);
      render();
      return false;
    });
  }

  function say(text, ok) {
    view.msg = text || '';
    view.msgOk = !!ok;
  }

  function facturasDe(desp) {
    return ((desp && desp.facturas) || []).map(function (f) {
      return normFactura(typeof f === 'string' ? f : f.numero);
    }).filter(Boolean);
  }

  function itemFacturaDespacho(desp, factura) {
    factura = normFactura(factura);
    if (!desp || !factura) return null;
    var hallado = null;
    (desp.facturas || []).forEach(function (item) {
      var numero = normFactura(typeof item === 'string' ? item : item && item.numero);
      if (numero === factura) hallado = typeof item === 'string' ? { numero: numero } : item;
    });
    return hallado;
  }

  function mismoChofer(a, b) {
    var fa = fold(a);
    var fb = fold(b);
    if (!fa || !fb) return false;
    if (fa === fb) return true;
    return fa.indexOf(fb) >= 0 || fb.indexOf(fa) >= 0;
  }

  function respaldoChoferFactura(factura) {
    factura = normFactura(factura);
    if (!factura) return null;
    asegurarMapasChofer();
    if (mapaChoferRecibo[factura]) {
      return {
        chofer: mapaChoferRecibo[factura].chofer,
        compania: mapaChoferRecibo[factura].compania || '',
        cedula: mapaChoferRecibo[factura].cedula || '',
        source: 'recibo'
      };
    }
    if (mapaChoferNota[factura]) {
      return {
        chofer: mapaChoferNota[factura].chofer,
        compania: mapaChoferNota[factura].compania || '',
        cedula: mapaChoferNota[factura].cedula || '',
        source: 'nota'
      };
    }
    var gestion = gestionPorFactura[factura];
    if (gestion && gestion.chofer) {
      return { chofer: gestion.chofer, compania: '', cedula: '', source: 'gestion' };
    }
    return null;
  }

  function choferElegido(factura, item, desp) {
    if (item && item.chofer) return nombrePropio(item.chofer);
    var back = respaldoChoferFactura(factura);
    if (back && (back.source === 'recibo' || back.source === 'nota')) {
      if (desp && desp.chofer && mismoChofer(back.chofer, desp.chofer) && fold(desp.chofer).length > fold(back.chofer).length) {
        return nombrePropio(desp.chofer);
      }
      if (!desp || !desp.chofer || !mismoChofer(back.chofer, desp.chofer)) return nombrePropio(back.chofer);
    }
    if (desp && desp.chofer) return nombrePropio(desp.chofer);
    if (back && back.chofer) return nombrePropio(back.chofer);
    return '';
  }

  function rutaDeFactura(factura) {
    factura = normFactura(factura);
    var desp = despachoDeFactura(factura) || despachoConFactura(factura);
    var item = itemFacturaDespacho(desp, factura);
    var back = respaldoChoferFactura(factura);
    var gestion = gestionPorFactura[factura];
    return {
      idc: (desp && desp.idc) || (gestion && gestion.idc) || '',
      chofer: choferElegido(factura, item, desp),
      compania: (item && item.compania) || (back && back.compania) || (desp && desp.compania) || '',
      cedula: (item && item.cedula) || (back && back.cedula) || (desp && desp.cedula) || '',
      validador: (item && item.validador) || (desp && desp.validador) || '',
      conduce: (item && item.conduce) || (desp && desp.conduce) || '',
      tipoCamion: (item && item.tipoCamion) || (desp && desp.tipoCamion) || '',
      comentarios: (item && item.comentarios) || (desp && desp.comentarios) || '',
      compartido: desp ? compartidoDe(item, desp) : false,
      chofer2: desp && compartidoDe(item, desp) ? chofer2De(item, desp) : '',
      despacho: desp || null
    };
  }

  function fijarRutaEnFacturas(desp) {
    if (!desp) return;
    desp.facturas = (desp.facturas || []).map(function (item) {
      var obj = typeof item === 'string' ? { numero: normFactura(item) } : Object.assign({}, item);
      if (!obj.numero) return obj;
      if (!obj.chofer) {
        var back = respaldoChoferFactura(obj.numero);
        if (back && (back.source === 'recibo' || back.source === 'nota')) {
          obj.chofer = (desp.chofer && mismoChofer(back.chofer, desp.chofer) && fold(desp.chofer).length > fold(back.chofer).length)
            ? desp.chofer
            : nombrePropio(back.chofer);
          if (!obj.compania) obj.compania = back.compania || desp.compania || '';
          if (!obj.cedula) obj.cedula = back.cedula || desp.cedula || '';
        } else if (desp.chofer) {
          obj.chofer = desp.chofer;
          if (!obj.compania) obj.compania = desp.compania || '';
          if (!obj.cedula) obj.cedula = desp.cedula || '';
        }
      }
      if (obj.compartido === undefined) {
        obj.compartido = !!desp.compartido;
        obj.chofer2 = obj.compartido ? (desp.chofer2 || '') : '';
      }
      if (!obj.validador && desp.validador) obj.validador = desp.validador;
      if (!obj.conduce && desp.conduce) obj.conduce = desp.conduce;
      if (!obj.tipoCamion && desp.tipoCamion) obj.tipoCamion = desp.tipoCamion;
      return obj;
    });
  }

  function estadoRuta(idc) {
    var key = normIdc(idc);
    var oficial = (state.facturas || []).filter(function (f) {
      return !f.deleted && normIdc(f.idc) === key && normFactura(f.factura);
    });
    var desp = (state.despachos || []).filter(function (d) {
      return !d.deleted && normIdc(d.idc) === key;
    })[0];
    var nums = {};
    oficial.forEach(function (f) { nums[normFactura(f.factura)] = true; });
    facturasDe(desp).forEach(function (n) { nums[n] = true; });
    var notas = (state.notas || []).filter(function (n) {
      return !n.deleted && nums[normFactura(n.factura)];
    });
    if (!key) return { kind: 'pendiente', text: 'Pendiente', detail: 'La factura oficial no trae ID de carga.' };
    if (!oficial.length && desp) return { kind: 'pendiente', text: 'Pendiente', detail: 'Hay despacho y no está en la facturación oficial.' };
    if (!oficial.length) return { kind: 'pendiente', text: 'Pendiente', detail: 'Sin facturas oficiales.' };
    var despNums = {};
    facturasDe(desp).forEach(function (n) { despNums[n] = true; });
    var faltan = oficial.filter(function (f) { return !despNums[normFactura(f.factura)]; });
    if (!desp || faltan.length) {
      return { kind: 'pendiente', text: 'Pendiente', detail: 'Falta despacho de ' + (faltan.length || oficial.length) + ' factura(s).' };
    }
    if (desp.estado !== 'despachado') return { kind: 'pendiente', text: 'Pendiente', detail: 'El despacho está marcado pendiente.' };
    if (notas.length) return { kind: 'pendiente', text: 'Pendiente', detail: 'Tiene ' + notas.length + ' nota(s) de crédito.' };
    var sinLiq = oficial.filter(function (f) { return f.liquidada !== true; });
    if (sinLiq.length) return { kind: 'pendiente', text: 'Pendiente', detail: 'Despachada, sin evidencia de liquidación.' };
    return { kind: 'liquidada', text: 'Liquidada', detail: 'Despachada, sin nota de crédito y marcada liquidada en el Excel.' };
  }

  function rutas() {
    var map = {};
    function bucket(idc) {
      var key = normIdc(idc);
      if (!map[key]) map[key] = { idc: key, oficial: [], despacho: null };
      return map[key];
    }
    (state.facturas || []).forEach(function (f) {
      if (f.deleted) return;
      bucket(f.idc).oficial.push(f);
    });
    (state.despachos || []).forEach(function (d) {
      if (d.deleted) return;
      bucket(d.idc).despacho = d;
    });
    return Object.keys(map).filter(Boolean).map(function (key) {
      var row = map[key];
      var st = estadoRuta(key);
      return {
        idc: row.idc,
        chofer: row.despacho ? row.despacho.chofer : '',
        compania: row.despacho ? row.despacho.compania : '',
        facturas: row.oficial.length || facturasDe(row.despacho).length,
        despachadas: row.despacho && row.despacho.estado === 'despachado' ? facturasDe(row.despacho).length : 0,
        estado: st
      };
    }).sort(function (a, b) { return a.idc < b.idc ? -1 : 1; });
  }

  function msgHtml() {
    if (!view.msg) return '';
    return '<p class="liq-msg ' + (view.msgOk ? 'is-ok' : 'is-err') + '">' + esc(view.msg) + '</p>';
  }

  function topbar(title) {
    var user = currentUser();
    return '<div class="liq-top"><p><strong>' + esc(title) + '</strong>' +
      (user ? ' · ' + esc(user.name || user.username) : '') + '</p>' +
      '<button type="button" class="liq-link" data-act="salir">Cerrar acceso</button></div>';
  }

  function renderHome() {
    var doors = [
      ['despachador', 'Despachador', 'IDC, facturas con lector y estado del despacho'],
      ['recibidor', 'Recibidor', 'Piqueo de facturas despachadas del mismo IDC'],
      ['notas_credito', 'Notas de crédito', 'Factura, chofer automático y observaciones'],
      ['supervisor', 'Supervisor', 'Monitor por factura y facturación del sistema'],
      ['supervisor_despacho', 'Supervisor de Despacho', 'Coteja si tiene cada factura y la entrega al validador'],
      ['administrador', 'Administrador', 'Usuarios, contraseñas y corrección de registros']
    ];
    if (!hayCuentas()) {
      return '<p class="liq-lead">Elige el acceso. Una factura queda liquidada cuando está recibida o tiene nota de crédito. Si salió y todavía no regresó, sigue en proceso.</p>' +
        '<p class="liq-msg is-err">No se pudieron cargar los accesos. Las cuentas ya existen; no se crea un usuario nuevo desde aquí.</p>' +
        '<div class="liq-actions"><button type="button" data-act="reintentar">Reintentar</button></div>';
    }
    return '<p class="liq-lead">Elige el acceso. Una factura queda liquidada cuando está recibida o tiene nota de crédito. Si salió y todavía no regresó, sigue en proceso.</p>' +
      '<div class="liq-doors">' + doors.map(function (d) {
        return '<button type="button" class="liq-door" data-act="entrar" data-role="' + d[0] + '"><strong>' + esc(d[1]) + '</strong><span>' + esc(d[2]) + '</span></button>';
      }).join('') + '</div>';
  }

  function renderLogin() {
    return '<p class="liq-lead">Acceso de ' + esc(ROLES[view.role] || '') + '. Entra con tu usuario. El administrador entra en cualquier acceso y el supervisor también en Despachador, Recibidor y Notas de crédito.</p>' +
      '<form class="liq-form" data-form="login">' +
      '<label>Usuario<input name="username" required autocomplete="username"></label>' +
      '<label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label>' +
      msgHtml() +
      '<div class="liq-actions"><button type="submit">Entrar</button><button type="button" class="liq-link" data-act="home">Volver</button></div></form>';
  }

  function vaciarCaptura() {
    draft.cargas = [];
    draft.idcActivo = '';
    draft.facturas = [];
    draft.idcFactura = {};
    draft.idc = esRecibidor() ? '' : PREFIJO_IDC;
    draft.facturaPendiente = '';
    draft.validador = '';
    draft.chofer = '';
    draft.compartido = false;
    draft.chofer2 = '';
    draft.compania = '';
    draft.cedula = '';
    draft.conduce = '';
    draft.tipoCamion = '';
    draft.comentarios = '';
    draft.retorno = null;
    draft.loadedIdc = '';
  }
  function prepararDia() {
    var hoy = hoyCampo();
    if (view.diaListo) {
      if (view.rangoFijo && view.hasta !== hoy) view.hasta = hoy;
      return;
    }
    view.diaListo = true;
    view.rangoFijo = true;
    view.desde = '2026-12-01';
    view.hasta = hoy;
  }

  // Botón de viaje compartido, chofer y 2.º conductor (Despachador y Recibidor).
  function bloqueChoferes(placeholder, requerido) {
    var si = !!draft.compartido;
    return '<div class="liq-compartido"><span>Viaje compartido</span><button type="button" class="liq-toggle' + (si ? ' is-on' : '') + '" id="liqCompartido" data-act="compartido" aria-pressed="' + (si ? 'true' : 'false') + '">' + (si ? 'Sí' : 'No') + '</button></div>' +
      '<label>Nombre del chofer<input name="chofer" id="liqChofer" value="' + esc(draft.chofer) + '" autocomplete="off" placeholder="' + esc(placeholder) + '"' + (requerido ? ' required' : '') + '></label>' +
      '<div class="liq-suggest" id="liqChoferList"></div>' +
      '<label class="liq-chofer2">Nombre del 2.º conductor<input name="chofer2" id="liqChofer2" value="' + esc(si ? draft.chofer2 : '') + '" autocomplete="off" placeholder="' + (si ? 'Escribe el nombre del segundo conductor' : 'Activa Viaje compartido para habilitarlo') + '"' + (si ? ' required' : ' disabled') + '></label>' +
      '<div class="liq-suggest" id="liqChofer2List"></div>';
  }

  function renderDespacho() {
    view.soloDespachadas = true;
    view.soloRecibidas = false;
    view.soloNotas = false;
    prepararDia();
    var chips = draft.facturas.map(function (f) {
      return '<span class="liq-chip">' + esc(f) + ' <button type="button" class="liq-mini is-ghost" data-act="quitar-factura" data-factura="' + esc(f) + '">×</button></span>';
    }).join('');
    if (!draft.idc) draft.idc = PREFIJO_IDC;
    draft.idc = conPrefijoIdc(draft.idc);
    var idcChips = (draft.cargas || []).map(chipIdc).join('');
    return topbar('Despachador') +
      '<p class="liq-lead">Escribe el IDC y presiona Enter. Cada uno baja al globo verde, como registrado. El chofer se guarda por factura. Si el mismo IDC vuelve con otro chofer, las facturas nuevas quedan con ese nombre. Si el chofer no está en el listado, completa la compañía y la cédula a mano.</p>' +
      '<form class="liq-form" data-form="despacho">' +
      '<label>ID de carga<input name="idc" id="liqIdc" value="' + esc(draft.idc) + '" autocomplete="off" placeholder="Escribe el IDC y presiona Enter"></label>' +
      '<div class="liq-chips" id="liqIdcChips">' + idcChips + '</div>' +
      '<p class="liq-msg" id="liqIdcMsg"></p>' +
      '<label>Factura<input name="scan" id="liqScan" class="liq-scan" autocomplete="off" placeholder="Escanea la siguiente factura" value="' + esc(draft.facturaPendiente || '') + '"></label>' +
      '<div class="liq-chips" id="liqChips">' + chips + '</div>' +
      '<div id="liqRetorno"></div>' +
      '<label>Validador<select name="validador" id="liqValidador" required>' + opcionesValidador(draft.validador) + '</select></label>' +
      bloqueChoferes('Escribe el nombre', true) +
      '<label>Compañía transportista<input name="compania" id="liqCompania" value="' + esc(draft.compania) + '" autocomplete="off" required></label>' +
      '<label>Cédula<input name="cedula" id="liqCedula" value="' + esc(draft.cedula) + '" autocomplete="off" required></label>' +
      '<label>Conduce<input name="conduce" id="liqConduce" value="' + esc(draft.conduce) + '" autocomplete="off" required></label>' +
      '<label>Tipo de camión<select name="tipoCamion" id="liqTipoCamion" required>' + opcionesCamion(draft.tipoCamion) + '</select></label>' +
      '<label>Comentarios<textarea name="comentarios" id="liqComentarios" rows="3">' + esc(draft.comentarios) + '</textarea></label>' +
      '<div class="liq-actions"><button type="submit">Despachar Ruta</button><button type="button" class="is-ghost" data-act="imprimir-constancia">Imprimir constancia</button></div>' +
      '</form>' +
      seccionHistorial();
  }

  function renderRecibo() {
    view.soloRecibidas = true;
    view.soloDespachadas = false;
    view.soloNotas = false;
    prepararDia();
    draft.idc = idcListo(draft.idc);
    var chips = chipsRecibo();
    return topbar('Recibidor') +
      '<p class="liq-lead">Escanea cada factura. Si ya está despachada, el IDC y el chofer se completan solos. Si el chofer trae varios IDC, escanea todas sus facturas: quedan en un solo registro. Si el despacho aún no está registrado, escribe el IDC y recibe igual.</p>' +
      '<form class="liq-form" data-form="recibo">' +
      '<label>Factura<input name="scan" id="liqScan" class="liq-scan" autocomplete="off" placeholder="Escanea la siguiente factura" value="' + esc(draft.facturaPendiente || '') + '"></label>' +
      '<div class="liq-chips" id="liqChips">' + chips + '</div>' +
      '<label>ID de carga<input name="idc" id="liqIdc" value="' + esc(draft.idc) + '" autocomplete="off" placeholder="Se completa solo o escríbelo"></label>' +
      bloqueChoferes('Se completa solo o escríbelo', false) +
      '<label>Compañía transportista<input name="compania" id="liqCompania" value="' + esc(draft.compania) + '" autocomplete="off" placeholder="Se completa sola o escríbela"></label>' +
      '<label>Cédula<input name="cedula" id="liqCedula" value="' + esc(draft.cedula) + '" autocomplete="off" placeholder="Se completa sola o escríbela"></label>' +
      '<div class="liq-actions"><button type="submit">Registrar recepción</button><button type="button" class="is-ghost" data-act="imprimir-constancia">' + (view.ultimaRecepcion && !draft.facturas.length ? 'Imprimir constancia de la última recepción' : 'Imprimir constancia') + '</button></div>' +
      '<p class="liq-msg" id="liqMsg"></p>' +
      '</form>' +
      seccionHistorial();
  }

  function franjaHistorica(puesto) {
    var archivo = puesto === 'recibidor' ? 'base-historica-recibidor.xlsx' : 'base-historica-despachador.xlsx';
    var columnas = puesto === 'recibidor'
      ? 'A Factura, B IDC, C Chofer, D Compañía, E Cédula, F Fecha, G Hora.'
      : 'A IDC, B Factura, C Validador, D Chofer, E Compañía, F Cédula, G Conduce, H Tipo de camión, I Comentarios, J Fecha, K Hora.';
    return '<section class="liq-franja"><h2>Base histórica</h2>' +
      '<p class="liq-lead">Descarga el Excel de esta posición, llena una fila por factura y adjúntalo. Columnas por posición: ' + columnas + '</p>' +
      '<form class="liq-form" data-form="historico" data-puesto="' + puesto + '">' +
      '<label>Archivo Excel<input type="file" name="archivo" accept=".xlsx,.xls,.csv" required></label>' +
      '<div class="liq-actions"><a class="liq-link" href="plantilla/' + archivo + '?v=2" download="' + archivo + '">Descargar Excel</a>' +
      '<button type="submit">Adjuntar base histórica</button></div></form></section>';
  }

  function tablaMonitor() {
    if (view.soloNotas) {
      return '<div class="liq-table-wrap" id="liqMonitorWrap"><table class="liq-table liq-monitor liq-nota-cols" id="liqMonitor"><colgroup><col><col><col><col><col><col><col><col><col><col></colgroup><thead><tr><th class="liq-sel"><input type="checkbox" id="liqSelTodos" aria-label="Seleccionar todo"></th><th>Factura</th><th>Usuario</th><th>IDC</th><th>Chofer</th><th>Compañía</th><th>Cédula</th><th>Observaciones</th><th>Fecha</th><th>Hora</th></tr></thead><tbody id="liqMonitorBody"></tbody></table></div>';
    }
    if (view.soloRecibidas) {
      return '<div class="liq-table-wrap" id="liqMonitorWrap"><table class="liq-table liq-monitor liq-rec-cols" id="liqMonitor"><colgroup><col><col><col><col><col><col><col><col><col><col><col></colgroup><thead><tr><th class="liq-sel"><input type="checkbox" id="liqSelTodos" aria-label="Seleccionar todo"></th><th>Fecha</th><th>Hora</th><th>IDC</th><th>Factura</th><th>Usuario</th><th>Chofer</th><th>Compartido</th><th>Conductor 2</th><th>Compañía</th><th>Cédula</th></tr></thead><tbody id="liqMonitorBody"></tbody></table></div>';
    }
    if (view.soloDespachadas) {
      return '<div class="liq-table-wrap" id="liqMonitorWrap"><table class="liq-table liq-monitor liq-desp-cols" id="liqMonitor"><colgroup><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col></colgroup><thead><tr><th class="liq-sel"><input type="checkbox" id="liqSelTodos" aria-label="Seleccionar todo"></th><th>Fecha</th><th>Hora</th><th>IDC</th><th>Factura</th><th>Usuario</th><th>Validador</th><th>Chofer</th><th>Compartido</th><th>Conductor 2</th><th>Compañía</th><th>Cédula</th><th>Conduce</th><th>Tipo de camión</th><th>Comentarios</th></tr></thead><tbody id="liqMonitorBody"></tbody></table></div>';
    }
    return '<div class="liq-table-wrap" id="liqMonitorWrap"><table class="liq-table liq-monitor liq-con-sv" id="liqMonitor"><colgroup><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col><col></colgroup><thead><tr><th class="liq-sel"><input type="checkbox" id="liqSelTodos" aria-label="Seleccionar todo"></th><th>Almacén</th><th>Creado por</th><th>Fecha</th><th>Factura</th><th>Orden de venta</th><th>Despachado</th><th>Recibido</th><th>NC</th><th>SV</th><th>Status</th><th class="liq-col-sem">Semáforo</th><th>IDC</th><th>Validador</th><th>Chofer</th><th>Compañía</th><th>Cédula</th><th>Conduce</th><th>Tipo de camión</th><th>Comentarios</th></tr></thead><tbody id="liqMonitorBody"></tbody></table></div>';
  }

  function botonesFacturacion() {
    var archivo = 'base-facturacion.xlsx';
    var version = '?v=1';
    var descarga = 'Descargar monitor';
    if (view.soloRecibidas) {
      archivo = 'base-historica-recibidor.xlsx';
      version = '?v=2';
      descarga = 'Descargar recibos';
    } else if (view.soloDespachadas) {
      archivo = 'base-historica-despachador.xlsx';
      version = '?v=2';
      descarga = 'Descargar despachos';
    }
    var nota = (view.soloDespachadas || view.soloRecibidas) ? '' : '<p class="liq-lead">Borrar solo quita las facturas marcadas. El despacho y la recepción quedan guardados, con su usuario, para cuando esas facturas se vuelvan a subir.</p>';
    if (!esJefe()) {
      var propio = view.soloRecibidas ? 'Descargar recibo' : 'Descargar despacho';
      return '<div class="liq-actions"><button type="button" data-act="descargar-monitor">' + propio + '</button></div>';
    }
    return '<div class="liq-actions"><a class="liq-link" href="plantilla/' + archivo + version + '" download="' + archivo + '">Descargar Excel</a>' +
      '<button type="submit" id="liqCargarExcel">Revisar archivo</button>' +
      '<button type="button" data-act="descargar-monitor">' + descarga + '</button>' +
      '<button type="button" class="is-danger" data-act="borrar-facturas">Borrar seleccionadas</button>' +
      '<span class="liq-sel-total" id="liqSelTotal">Seleccionadas: ' + miles(Object.keys(view.marcadas || {}).length) + '</span></div>' +
      nota;
  }

  function seccionHistorial() {
    var recibo = !!view.soloRecibidas;
    var nota = !!view.soloNotas;
    var titulo = nota ? 'Notas de Crédito' : (recibo ? 'Facturas recibidas' : 'Facturas despachadas');
    var texto = view.cargaFallo
      ? 'El historial todavía no llegó.'
      : 'En vivo, de todos los usuarios. El historial queda fijo desde el 1 de diciembre de 2026. El filtro de fechas muestra todos los registros de ese rango.';
    var excel = '';
    if (view.cargaFallo) {
      excel = '<div class="liq-actions"><button type="button" data-act="reintentar">Reintentar</button></div>';
    } else if (!nota && esJefe()) {
      excel = '<form class="liq-form" data-form="historico" data-puesto="' + (recibo ? 'recibidor' : 'despachador') + '"><label>Archivo Excel<input type="file" name="archivo" id="liqExcelArchivo" accept=".xlsx,.xls,.csv" required></label>' +
        botonesFacturacion() +
        '<p class="liq-msg" id="liqMsg"></p></form>';
    } else if (!nota) {
      excel = botonesFacturacion();
    }
    return '<section class="liq-franja liq-historial">' +
      '<h2>' + titulo + '</h2>' +
      '<p class="liq-lead">' + texto + ' Cantidad: <strong id="liqDespCount">0</strong>.</p>' +
      (view.soloNotas ? '<div class="liq-actions"><button type="button" class="liq-mini" data-act="imprimir-registro">Imprimir constancia</button></div>' : '') +
      ((view.soloDespachadas || view.soloRecibidas)
        ? '<div class="liq-desp-usuarios" id="liqDespUsuarios" aria-label="' + (view.soloRecibidas ? 'Facturas recibidas por usuario' : 'Facturas registradas por usuario') + '"></div>' +
          '<div class="liq-actions"><button type="button" class="liq-mini" data-act="historial-completo">Ver histórico completo</button><button type="button" class="liq-mini is-muted" data-act="historial-ambos">' + (view.soloRecibidas ? 'Ver todos los usuarios' : 'Ver ambos usuarios') + '</button><button type="button" class="liq-mini" data-act="imprimir-registro">Imprimir constancia</button></div>'
        : '') +
      '<div class="liq-filtros">' +
      '<label class="liq-buscar">Buscar<input id="liqMonitorBuscar" type="search" autocomplete="off" placeholder="Factura, IDC, chofer, usuario…" value="' + esc(view.q) + '"></label>' +
      '<label>Desde<input id="liqDesde" type="date" value="' + esc(view.desde) + '"></label>' +
      '<label>Hasta<input id="liqHasta" type="date" value="' + esc(view.hasta) + '"></label>' +
      '</div>' +
      tablaMonitor() +
      excel + '</section>';
  }

  function chipFactura(f) {
    return '<span class="liq-chip">' + esc(f) + ' <button type="button" class="liq-mini is-ghost" data-act="quitar-factura" data-factura="' + esc(f) + '">×</button></span>';
  }

  function chipIdc(c) {
    var on = c.idc === draft.idcActivo ? ' is-on' : '';
    return '<span class="liq-chip' + on + '" data-act="activar-idc" data-idc="' + esc(c.idc) + '">' + esc(c.idc) + ' <button type="button" class="liq-mini is-ghost" data-act="quitar-idc" data-idc="' + esc(c.idc) + '">×</button></span>';
  }

  function renderNotas() {
    view.soloNotas = true;
    view.soloRecibidas = false;
    view.soloDespachadas = false;
    prepararDia();
    var chips = draft.facturas.map(chipFactura).join('');
    return topbar('Notas de crédito') +
      '<p class="liq-lead">Escanea cada factura. Al terminar el código baja al globo verde, igual que en el despacho. El mismo chofer vale para todas. Si no está despachada, escribe el nombre y luego regístralas juntas.</p>' +
      '<form class="liq-form" data-form="nota">' +
      '<label>Factura<input name="factura" id="liqScan" class="liq-scan" autocomplete="off" placeholder="Escanea la siguiente factura"></label>' +
      '<div class="liq-chips" id="liqChips">' + chips + '</div>' +
      '<p class="liq-msg" id="liqMsg"></p>' +
      '<label>Nombre del chofer<input name="chofer" id="liqChofer" value="' + esc(draft.chofer) + '" autocomplete="off" placeholder="Se completa solo o escríbelo"></label>' +
      '<label>Observaciones<textarea name="comentario" id="liqComentario" rows="3" placeholder="Escribe tus observaciones" required></textarea></label>' +
      '<div class="liq-actions"><button type="submit">Registrar</button><button type="button" class="is-ghost" data-act="imprimir-constancia">' + (view.ultimaNota && view.ultimaNota.length && !draft.facturas.length ? 'Imprimir constancia de la última nota' : 'Imprimir constancia') + '</button></div></form>' +
      seccionHistorial();
  }

  function notaDeFactura(factura) {
    factura = normFactura(factura);
    var local = (state.notas || []).filter(function (n) {
      return !n.deleted && normFactura(n.factura) === factura;
    })[0];
    if (local) return local;
    if (indice.nota && indice.nota[factura]) return { factura: factura };
    return null;
  }

  function facturaRecibida(factura) {
    return (state.recibos || []).some(function (r) {
      return !r.deleted && normFactura(r.factura) === factura;
    });
  }

  function textoEstado(status) {
    if (status === 'verde') return 'Liquidada';
    if (status === 'amarillo') return 'En proceso';
    return 'Pendiente';
  }

  function filasMonitor() {
    if (view.monitorFilas && !view.monitorSucio && view.monitorFact === state.facturas && view.monitorDesp === state.despachos && view.monitorRec === state.recibos && view.monitorNot === state.notas && view.monitorSv === state.sv && view.monitorEdit === puedeCotejar()) {
      return view.monitorFilas;
    }
    var despPor = {};
    (state.despachos || []).forEach(function (d) {
      if (!d || d.deleted || d.estado !== 'despachado') return;
      facturasDe(d).forEach(function (n) {
        if (n && !despPor[n]) despPor[n] = d;
      });
    });
    var recPor = {};
    (state.recibos || []).forEach(function (r) {
      if (!r || r.deleted) return;
      recPor[normFactura(r.factura)] = true;
    });
    var notaPor = {};
    (state.notas || []).forEach(function (n) {
      if (!n || n.deleted) return;
      var clave = normFactura(n.factura);
      if (clave && !notaPor[clave]) notaPor[clave] = n;
    });
    var filas = [];
    (state.facturas || []).forEach(function (f) {
      if (!f || f.deleted) return;
      var factura = normFactura(f.factura);
      if (!factura) return;
      var desp = despPor[factura];
      var itemDesp = itemFacturaDespacho(desp, factura);
      var nota = notaPor[factura];
      var despachado = !!desp;
      var recibido = !!recPor[factura];
      var nc = !!nota;
      var status = 'rojo';
      if (recibido || nc) status = 'verde';
      else if (despachado) status = 'amarillo';
      var fecha = fechaVisible(f.fecha);
      var row = {
        almacen: f.almacen || '',
        creadoPor: f.creadoPor || '',
        fecha: fecha,
        fechaKey: ordenFecha(fecha),
        factura: factura,
        ordenVenta: f.ordenVenta || '',
        despachado: despachado,
        recibido: recibido,
        nc: nc,
        sv: valorSv(factura),
        observacion: nota ? (nota.comentario || '') : '',
        status: status,
        estado: textoEstado(status),
        idc: desp ? (desp.idc || '') : '',
        validador: (itemDesp && itemDesp.validador) || (desp && desp.validador) || '',
        chofer: choferElegido(factura, itemDesp, desp),
        compania: (itemDesp && itemDesp.compania) || (desp && desp.compania) || '',
        cedula: (itemDesp && itemDesp.cedula) || (desp && desp.cedula) || '',
        conduce: (itemDesp && itemDesp.conduce) || (desp && desp.conduce) || '',
        tipoCamion: (itemDesp && itemDesp.tipoCamion) || (desp && desp.tipoCamion) || '',
        comentarios: (itemDesp && itemDesp.comentarios) || (desp && desp.comentarios) || ''
      };
      if (!row.compania || !row.cedula) {
        var backMon = respaldoChoferFactura(factura);
        if (backMon) {
          if (!row.compania) row.compania = backMon.compania || '';
          if (!row.cedula) row.cedula = backMon.cedula || '';
        }
      }
      completarDesdeGestion(factura, row);
      row.busca = fold([row.almacen, row.creadoPor, row.fecha, row.factura, row.ordenVenta, row.estado, textoSv(row.sv), row.idc, row.validador, row.chofer, row.compania, row.cedula, row.conduce, row.tipoCamion, row.comentarios, row.observacion].join(' '));
      filas.push(row);
    });
    filas.sort(function (a, b) {
      if (a.fechaKey !== b.fechaKey) return a.fechaKey < b.fechaKey ? 1 : -1;
      if (a.almacen !== b.almacen) return a.almacen < b.almacen ? -1 : 1;
      return a.factura < b.factura ? -1 : 1;
    });
    view.monitorFilas = filas;
    view.monitorFact = state.facturas;
    view.monitorDesp = state.despachos;
    view.monitorRec = state.recibos;
    view.monitorNot = state.notas;
    view.monitorSv = state.sv;
    view.monitorEdit = puedeCotejar();
    view.monitorSucio = false;
    return filas;
  }

  function ordenFecha(s) {
    var txt = String(s || '').trim();
    var iso = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[1] + iso[2] + iso[3];
    var m = txt.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (!m) return '00000000';
    var y = m[3].length === 2 ? '20' + m[3] : m[3];
    var dia = m[1];
    var mes = m[2];
    var tieneHora = /\d{1,2}:\d{2}/.test(txt);
    if (m[3].length === 2 || tieneHora) {
      mes = m[1];
      dia = m[2];
    }
    if (+mes > 12 && +dia <= 12) {
      var cambio = mes;
      mes = dia;
      dia = cambio;
    }
    if (String(mes).length === 1) mes = '0' + mes;
    if (String(dia).length === 1) dia = '0' + dia;
    if (+mes < 1 || +mes > 12 || +dia < 1 || +dia > 31) return '00000000';
    return y + mes + dia;
  }

  function fechaVisible(s) {
    var key = ordenFecha(s);
    if (!key || key === '00000000') return String(s || '').trim();
    return key.slice(6, 8) + '/' + key.slice(4, 6) + '/' + key.slice(0, 4);
  }

  function isoAOrden(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[1] + m[2] + m[3] : '';
  }

  function filtroSiNo(titulo, id, valor) {
    return '<label>' + titulo + '<select id="' + id + '">' +
      '<option value="">Todos</option>' +
      '<option value="si"' + (valor === 'si' ? ' selected' : '') + '>Sí</option>' +
      '<option value="no"' + (valor === 'no' ? ' selected' : '') + '>No</option>' +
      '</select></label>';
  }

  function miles(n) {
    return String(n || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function indicadoresDe(filas) {
    var fact = filas.length;
    var desp = 0;
    var rec = 0;
    var pendiente = 0;
    var noDesp = 0;
    var cerradas = 0;
    var svSi = 0;
    var svNo = 0;
    var svPend = 0;
    filas.forEach(function (f) {
      if (f.despachado) desp += 1;
      else noDesp += 1;
      if (f.recibido) rec += 1;
      if (f.despachado && f.recibido) cerradas += 1;
      else if (f.despachado) pendiente += 1;
      if (f.sv === 'si') svSi += 1;
      else if (f.sv === 'no') svNo += 1;
      else svPend += 1;
    });
    var pct = desp ? Math.round((cerradas * 1000) / desp) / 10 : 0;
    var svPct = fact ? Math.round((svSi * 100) / fact) : 0;
    return {
      fact: fact,
      desp: desp,
      rec: rec,
      pendiente: pendiente,
      noDesp: noDesp,
      cerradas: cerradas,
      pct: pct.toFixed(1) + '%',
      svSi: svSi,
      svNo: svNo,
      svPend: svPend,
      svPct: svPct + '%',
      svPctDetalle: miles(svSi) + ' de ' + miles(fact)
    };
  }

  function pintarIndicadores(ind) {
    function poner(id, texto) {
      var el = global.document.getElementById(id);
      if (el) el.textContent = texto;
    }
    if (!ind) return;
    poner('liqKpiFact', miles(ind.fact));
    poner('liqKpiDesp', miles(ind.desp));
    poner('liqKpiRec', miles(ind.rec));
    poner('liqKpiPend', miles(ind.pendiente));
    poner('liqKpiEfec', ind.pct);
    poner('liqKpiEfecDetalle', miles(ind.cerradas) + ' de ' + miles(ind.desp) + ' despachadas');
    poner('liqKpiNoDesp', miles(ind.noDesp));
    poner('liqKpiSvSi', miles(ind.svSi));
    poner('liqKpiSvNo', miles(ind.svNo));
    poner('liqKpiSvPend', miles(ind.svPend));
    poner('liqKpiSvPct', ind.svPct);
    poner('liqKpiSvPctDetalle', ind.svPctDetalle);
  }

  function pintarUsuariosDespacho() {
    var box = global.document.getElementById('liqDespUsuarios');
    if (!box) return;
    var recibo = !!view.soloRecibidas;
    var rol = recibo ? 'recibidor' : 'despachador';
    var etiqueta = recibo ? 'Facturas recibidas' : 'Facturas registradas';
    var cuentas = {};
    var orden = [];
    (state.users || []).forEach(function (u) {
      if (!u || u.activo === false || u.role !== rol) return;
      var nombre = u.name || u.username;
      if (!cuentas[nombre]) {
        cuentas[nombre] = { nombre: nombre, usuario: u.username, total: 0 };
        orden.push(nombre);
      }
    });
    var desde = isoAOrden(view.desde);
    var hasta = isoAOrden(view.hasta);
    if (desde && hasta && desde > hasta) {
      var swap = desde;
      desde = hasta;
      hasta = swap;
    }
    var hoyKey = ordenFecha(ahoraLocal().fecha);
    var sinFecha = !desde && !hasta;
    (recibo ? filasRecibo() : filasDespacho()).forEach(function (f) {
      if (!view.historialCompleto && f.fechaKey && f.fechaKey < CORTE_HISTORIAL && f.fechaKey !== hoyKey) return;
      if (!sinFecha && !view.historialCompleto) {
        var fuera = false;
        if (desde && (!f.fechaKey || f.fechaKey < desde)) fuera = true;
        if (hasta && (!f.fechaKey || f.fechaKey > hasta)) fuera = true;
        if (fuera && f.fechaKey !== hoyKey) return;
      }
      var nombre = f.usuario || f.usuarioClave || 'Sin usuario';
      var clave = f.usuarioClave || '';
      var hallado = orden.filter(function (n) {
        return fold(n) === fold(nombre) || fold(cuentas[n].usuario) === fold(clave) || fold(n) === fold(clave);
      })[0];
      if (!hallado) {
        hallado = nombre;
        cuentas[nombre] = { nombre: nombre, usuario: clave, total: 0 };
        orden.push(nombre);
      }
      cuentas[hallado].total += 1;
    });
    box.innerHTML = orden.map(function (nombre) {
      var item = cuentas[nombre];
      var on = view.filtroDespUsuario && (fold(view.filtroDespUsuario) === fold(item.nombre) || fold(view.filtroDespUsuario) === fold(item.usuario));
      return '<button type="button" class="liq-desp-user' + (on ? ' is-on' : '') + '" data-act="filtro-desp-usuario" data-usuario="' + esc(item.usuario || item.nombre) + '">' +
        '<strong>' + miles(item.total) + '</strong><span>' + esc(item.nombre) + '</span><small>' + etiqueta + '</small></button>';
    }).join('') || ('<p class="liq-lead">' + (recibo ? 'Sin recibidores registrados.' : 'Sin despachadores registrados.') + '</p>');
  }

  function aplicarFiltroMonitor() {
    var wrap = global.document.getElementById('liqMonitorWrap');
    if (!wrap) return;
    var buscar = global.document.getElementById('liqMonitorBuscar');
    var desdeEl = global.document.getElementById('liqDesde');
    var hastaEl = global.document.getElementById('liqHasta');
    var statusEl = global.document.getElementById('liqStatus');
    var despEl = global.document.getElementById('liqFiltroDesp');
    var recEl = global.document.getElementById('liqFiltroRec');
    var ncEl = global.document.getElementById('liqFiltroNc');
    var svEl = global.document.getElementById('liqFiltroSv');
    var q = buscar ? buscar.value : view.q;
    var desdeVal = desdeEl ? desdeEl.value : view.desde;
    var hastaVal = hastaEl ? hastaEl.value : view.hasta;
    var statusVal = statusEl ? statusEl.value : '';
    var filtroDesp = despEl ? despEl.value : '';
    var filtroRec = recEl ? recEl.value : '';
    var filtroNc = ncEl ? ncEl.value : '';
    var filtroSv = svEl ? svEl.value : '';
    var cambio = q !== view.q || desdeVal !== view.desde || hastaVal !== view.hasta || statusVal !== view.status || filtroDesp !== view.filtroDesp || filtroRec !== view.filtroRec || filtroNc !== view.filtroNc || filtroSv !== view.filtroSv;
    var rangoCambio = desdeVal !== view.desde || hastaVal !== view.hasta;
    view.q = q;
    view.desde = desdeVal;
    view.hasta = hastaVal;
    view.status = statusVal;
    view.filtroDesp = filtroDesp;
    view.filtroRec = filtroRec;
    view.filtroNc = filtroNc;
    view.filtroSv = filtroSv;
    var busca = fold(view.q || '');
    var buscaClave = busca.replace(/[^a-z0-9]/g, '');
    var desde = isoAOrden(view.desde);
    var hasta = isoAOrden(view.hasta);
    if (desde && hasta && desde > hasta) {
      var swap = desde;
      desde = hasta;
      hasta = swap;
    }
    var hoyKey = ordenFecha(ahoraLocal().fecha);
    var sinFecha = !desde && !hasta;
    var puertaOperacion = view.soloDespachadas || view.soloRecibidas || view.soloNotas;
    var visibles = [];
    filasActivas().forEach(function (f) {
      if (busca && !(view.recienRecibo && view.recienRecibo[f.factura])) {
        var clave = String(f.factura || '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
        if (f.busca.indexOf(busca) < 0 && (!buscaClave || clave.indexOf(buscaClave) < 0)) return;
      }
      if ((view.soloDespachadas || view.soloRecibidas) && view.filtroDespUsuario && fold(f.usuario) !== fold(view.filtroDespUsuario) && fold(f.usuarioClave || '') !== fold(view.filtroDespUsuario)) return;
      var recien = !!(view.soloRecibidas && view.recienRecibo && view.recienRecibo[f.factura]);
      var buscarDespacho = !!(view.soloDespachadas && busca);
      if (!buscarDespacho && !view.historialCompleto && puertaOperacion && f.fechaKey && f.fechaKey < CORTE_HISTORIAL && f.fechaKey !== hoyKey) return;
      if (!sinFecha && !buscarDespacho && !view.historialCompleto) {
        var fuera = false;
        if (desde && (!f.fechaKey || f.fechaKey < desde)) fuera = true;
        if (hasta && (!f.fechaKey || f.fechaKey > hasta)) fuera = true;
        if (fuera && !recien && !(puertaOperacion && f.fechaKey === hoyKey)) return;
      }
      if (statusVal && f.estado !== statusVal) return;
      if (filtroDesp === 'si' && !f.despachado) return;
      if (filtroDesp === 'no' && f.despachado) return;
      if (filtroRec === 'si' && !f.recibido) return;
      if (filtroRec === 'no' && f.recibido) return;
      if (filtroNc === 'si' && !f.nc) return;
      if (filtroNc === 'no' && f.nc) return;
      if (filtroSv === 'blanco' && f.sv) return;
      if (filtroSv === 'si' && f.sv !== 'si') return;
      if (filtroSv === 'no' && f.sv !== 'no') return;
      visibles.push(f);
    });
    view.visibles = visibles;
    if (view.marcadas) {
      var enFiltro = {};
      visibles.forEach(function (f) { enFiltro[f.factura] = true; });
      Object.keys(view.marcadas).forEach(function (fac) {
        if (!enFiltro[fac]) delete view.marcadas[fac];
      });
    }
    var ind = indicadoresDe(visibles);
    var despCount = global.document.getElementById('liqDespCount');
    if (despCount) despCount.textContent = miles(visibles.length);
    pintarIndicadores(ind);
    if (view.soloDespachadas || view.soloRecibidas) pintarUsuariosDespacho();
    if (cambio) wrap.scrollTop = 0;
    if (wrap.getAttribute('data-listo') !== '1') {
      wrap.setAttribute('data-listo', '1');
      wrap.addEventListener('scroll', onMonitorScroll);
    }
    if (!view.scrollPagina) {
      view.scrollPagina = true;
      global.addEventListener('scroll', onMonitorScroll, true);
    }
    pintarMonitor(true);
    if (rangoCambio) {
      view.rangoFijo = false;
      pullCloud();
    }
  }

  function onMonitorScroll() {
    if (view.scrollPend) return;
    view.scrollPend = true;
    global.requestAnimationFrame(function () {
      view.scrollPend = false;
      pintarMonitor(false);
    });
  }

  function semaforoHtml(status) {
    var clase = status === 'verde' ? 'is-verde' : (status === 'amarillo' ? 'is-amarillo' : 'is-rojo');
    var titulo = status === 'verde' ? 'Liquidada' : (status === 'amarillo' ? 'En proceso' : 'Pendiente');
    return '<td class="liq-col-sem"><span class="liq-sem ' + clase + '" title="' + titulo + '"><i></i><i></i><i></i></span></td>';
  }

  function celdaSv(f) {
    var v = f.sv || '';
    if (!puedeCotejar()) {
      if (!v) return '<td class="liq-sv"></td>';
      return '<td class="liq-sv"><span class="liq-sv-fijo is-' + v + '">' + textoSv(v) + '</span></td>';
    }
    return '<td class="liq-sv"><span class="liq-sv-op" data-sv-fila="' + esc(f.factura) + '">' +
      '<button type="button" class="liq-sv-btn is-si' + (v === 'si' ? ' is-on' : '') + '" data-act="sv" data-valor="si" data-factura="' + esc(f.factura) + '" aria-pressed="' + (v === 'si' ? 'true' : 'false') + '">Sí</button>' +
      '<button type="button" class="liq-sv-btn is-no' + (v === 'no' ? ' is-on' : '') + '" data-act="sv" data-valor="no" data-factura="' + esc(f.factura) + '" aria-pressed="' + (v === 'no' ? 'true' : 'false') + '">No</button>' +
      '</span></td>';
  }

  function filaMonitorHtml(f) {
    var marcada = view.marcadas && view.marcadas[f.factura] ? ' checked' : '';
    if (view.soloNotas) {
      var nuevaNota = view.recienRecibo && view.recienRecibo[f.factura] ? ' class="is-nueva"' : '';
      return '<tr data-factura="' + esc(f.factura) + '"' + nuevaNota + '>' +
        '<td class="liq-sel"><input type="checkbox" class="liq-marca" data-factura="' + esc(f.factura) + '" aria-label="Seleccionar"' + marcada + '></td>' +
        '<td>' + esc(f.factura) + '</td><td>' + esc(f.usuario) + '</td><td>' + esc(f.idc) + '</td><td>' + esc(f.chofer) + '</td><td>' + esc(f.compania) + '</td><td>' + esc(f.cedula) + '</td><td>' + esc(f.comentarios) + '</td>' +
        '<td>' + esc(f.fecha) + '</td><td>' + esc(f.hora) + '</td></tr>';
    }
    if (view.soloRecibidas) {
      var nueva = view.recienRecibo && view.recienRecibo[f.factura] ? ' class="is-nueva"' : '';
      return '<tr data-factura="' + esc(f.factura) + '"' + nueva + '>' +
        '<td class="liq-sel"><input type="checkbox" class="liq-marca" data-factura="' + esc(f.factura) + '" aria-label="Seleccionar"' + marcada + '></td>' +
        '<td>' + esc(f.fecha) + '</td><td>' + esc(f.hora) + '</td><td>' + esc(f.idc) + '</td><td>' + esc(f.factura) + '</td><td>' + esc(f.usuario) + '</td><td>' + esc(f.chofer) + '</td><td>' + (f.compartido ? 'Sí' : 'No') + '</td><td>' + (f.compartido ? (esc(f.chofer2) || '-') : '-') + '</td><td>' + esc(f.compania) + '</td><td>' + esc(f.cedula) + '</td></tr>';
    }
    if (view.soloDespachadas) {
      return '<tr data-factura="' + esc(f.factura) + '">' +
        '<td class="liq-sel"><input type="checkbox" class="liq-marca" data-factura="' + esc(f.factura) + '" aria-label="Seleccionar"' + marcada + '></td>' +
        '<td>' + esc(f.fecha) + '</td><td>' + esc(f.hora) + '</td><td>' + esc(f.idc) + '</td><td>' + esc(f.factura) + '</td><td>' + esc(f.usuario) + '</td><td>' + esc(f.validador) + '</td><td>' + esc(f.chofer) + '</td>' +
        '<td>' + (f.compartido ? 'Sí' : 'No') + '</td><td>' + (f.compartido ? (esc(f.chofer2) || '-') : '-') + '</td>' +
        '<td>' + esc(f.compania) + '</td><td>' + esc(f.cedula) + '</td><td>' + esc(f.conduce) + '</td><td>' + esc(f.tipoCamion) + '</td>' +
        '<td>' + esc(f.comentarios) + '</td></tr>';
    }
    var nc = f.nc ? 'Sí' : 'No';
    return '<tr data-factura="' + esc(f.factura) + '">' +
      '<td class="liq-sel"><input type="checkbox" class="liq-marca" data-factura="' + esc(f.factura) + '" aria-label="Seleccionar"' + marcada + '></td>' +
      '<td>' + esc(f.almacen) + '</td><td>' + esc(f.creadoPor) + '</td><td>' + esc(f.fecha) + '</td><td>' + esc(f.factura) + '</td><td>' + esc(f.ordenVenta) + '</td>' +
      '<td>' + (f.despachado ? 'Sí' : 'No') + '</td><td>' + (f.recibido ? 'Sí' : 'No') + '</td><td>' + nc + '</td>' +
      celdaSv(f) +
      '<td class="liq-st liq-st-' + f.status + '">' + esc(f.estado) + '</td>' +
      semaforoHtml(f.status) +
      '<td>' + esc(f.idc) + '</td><td>' + esc(f.validador) + '</td><td>' + esc(f.chofer) + '</td><td>' + esc(f.compania) + '</td><td>' + esc(f.cedula) + '</td><td>' + esc(f.conduce) + '</td><td>' + esc(f.tipoCamion) + '</td><td>' + esc(f.comentarios) + '</td></tr>';
  }

  function pintarMonitor(forzar) {
    var wrap = global.document.getElementById('liqMonitorWrap');
    var body = global.document.getElementById('liqMonitorBody');
    if (!wrap || !body) return;
    var filas = view.visibles || [];
    var total = filas.length;
    var span = view.soloNotas ? 10 : (view.soloRecibidas ? 11 : (view.soloDespachadas ? 15 : 20));
    if (!total) {
      var vacio = view.cargaFallo
        ? 'Cargando el historial de todos los usuarios…'
        : ((view.desde || view.hasta)
          ? 'Sin registros en esas fechas. Desde el 1 de diciembre de 2026 queda guardado.'
          : 'Sin registros.');
      body.innerHTML = '<tr><td colspan="' + span + '">' + ((view.soloDespachadas || view.soloRecibidas || view.soloNotas) ? vacio : 'Carga el Excel de facturación para ver el detalle.') + '</td></tr>';
      view.ventana = null;
      syncSelTodos();
      return;
    }
    var historial = wrap.closest && wrap.closest('.liq-historial');
    if (historial) {
      if (!forzar && view.ventana && view.ventana.total === total && body.rows.length === total) {
        syncSelTodos();
        return;
      }
      var htmlHist = '';
      var n;
      for (n = 0; n < total; n++) htmlHist += filaMonitorHtml(filas[n]);
      body.innerHTML = htmlHist;
      view.ventana = { start: 0, end: total, total: total };
      syncSelTodos();
      return;
    }
    var alto = 28;
    var vista = wrap.clientHeight || 560;
    var start = Math.max(0, Math.floor(wrap.scrollTop / alto) - 6);
    var end = Math.min(total, start + Math.ceil(vista / alto) + 12);
    if (!forzar && view.ventana && view.ventana.start === start && view.ventana.end === end && view.ventana.total === total) return;
    view.ventana = { start: start, end: end, total: total };
    var html = '';
    if (start) html += '<tr class="liq-vpad"><td colspan="' + span + '"><div style="height:' + (start * alto) + 'px"></div></td></tr>';
    var i;
    for (i = start; i < end; i++) html += filaMonitorHtml(filas[i]);
    if (end < total) html += '<tr class="liq-vpad"><td colspan="' + span + '"><div style="height:' + ((total - end) * alto) + 'px"></div></td></tr>';
    var top = wrap.scrollTop;
    var left = wrap.scrollLeft;
    body.innerHTML = html;
    if (wrap.scrollTop !== top) wrap.scrollTop = top;
    if (wrap.scrollLeft !== left) wrap.scrollLeft = left;
    syncSelTodos();
  }

  function focoSinMover(el) {
    if (!el || !el.focus) return;
    try { el.focus({ preventScroll: true }); }
    catch (e) { el.focus(); }
  }

  function campoActivo() {
    var el = global.document.activeElement;
    if (!el || !app || !app.contains(el)) return null;
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return null;
    return {
      id: el.id || '',
      name: el.name || '',
      start: el.selectionStart,
      end: el.selectionEnd
    };
  }

  function restaurarCampo(prev) {
    if (!prev) return false;
    var el = prev.id ? global.document.getElementById(prev.id) : null;
    if (!el && prev.name) el = app.querySelector('[name="' + prev.name + '"]');
    if (!el) return false;
    focoSinMover(el);
    if (typeof prev.start === 'number' && el.setSelectionRange) {
      try {
        var largo = String(el.value || '').length;
        var start = Math.min(prev.start, largo);
        var end = Math.min(typeof prev.end === 'number' ? prev.end : start, largo);
        el.setSelectionRange(start, end);
      } catch (e) { /* un select no tiene cursor */ }
    }
    return true;
  }

  function escribiendo() {
    return !!campoActivo();
  }

  function compartidoDe(item, d) {
    if (item && typeof item === 'object' && item.compartido !== undefined) return !!item.compartido;
    return !!(d && d.compartido);
  }

  function chofer2De(item, d) {
    if (item && typeof item === 'object' && item.compartido !== undefined) return nombrePropio(item.chofer2 || '');
    return nombrePropio((d && d.chofer2) || '');
  }

  function filasDespacho() {
    if (view.despFilas && !view.despSucio && view.despSrc === state.despachos) return view.despFilas;
    var porFactura = {};
    (state.despachos || []).forEach(function (d) {
      if (!d || d.deleted || d.estado !== 'despachado') return;
      (d.facturas || []).forEach(function (item) {
        var factura = normFactura(typeof item === 'string' ? item : item && item.numero);
        if (!factura) return;
        var previo = porFactura[factura];
        if (previo && (previo.updatedAt || '') > (d.updatedAt || '')) return;
        var fechaRaw = (item && item.fecha) || d.fecha || '';
        var fecha = fechaVisible(fechaRaw);
        var fechaKey = ordenFecha(fecha);
        var hora = String((item && item.hora) || d.hora || '');
        if (!fecha || fechaKey === '00000000') {
          var local = fechaLocalDeIso(d.at || d.updatedAt || '');
          if (local) {
            fecha = local.fecha;
            fechaKey = local.key;
            if (!hora) hora = local.hora;
          }
        }
        porFactura[factura] = {
          updatedAt: d.updatedAt || '',
          factura: factura,
          idc: d.idc || '',
          validador: (item && item.validador) || d.validador || '',
          chofer: choferElegido(factura, item, d),
          compartido: compartidoDe(item, d),
          chofer2: compartidoDe(item, d) ? chofer2De(item, d) : '',
          compania: (item && item.compania) || d.compania || '',
          cedula: (item && item.cedula) || d.cedula || '',
          conduce: (item && item.conduce) || d.conduce || '',
          tipoCamion: (item && item.tipoCamion) || d.tipoCamion || '',
          comentarios: (item && item.comentario) || (item && item.comentarios) || d.comentarios || '',
          fecha: fecha,
          fechaKey: fechaKey,
          hora: hora,
          usuario: nombreUsuario((item && item.usuario) || d.usuario),
          usuarioClave: String((item && item.usuario) || d.usuario || ''),
          despachado: true
        };
        if (!porFactura[factura].compania || !porFactura[factura].cedula) {
          var backDesp = respaldoChoferFactura(factura);
          if (backDesp) {
            if (!porFactura[factura].compania) porFactura[factura].compania = backDesp.compania || '';
            if (!porFactura[factura].cedula) porFactura[factura].cedula = backDesp.cedula || '';
          }
        }
        completarDesdeGestion(factura, porFactura[factura]);
      });
    });
    var filas = Object.keys(porFactura).map(function (k) { return porFactura[k]; });
    filas.forEach(function (row) {
      row.busca = fold([row.idc, row.factura, row.validador, row.chofer, row.chofer2, row.compania, row.cedula, row.conduce, row.tipoCamion, row.comentarios, row.fecha, row.hora, row.usuario].join(' '));
    });
    filas.sort(function (a, b) {
      if (a.fechaKey !== b.fechaKey) return a.fechaKey < b.fechaKey ? 1 : -1;
      var ha = String(a.hora || '').replace(/^(\d):/, '0$1:');
      var hb = String(b.hora || '').replace(/^(\d):/, '0$1:');
      if (ha !== hb) return ha < hb ? 1 : -1;
      return a.factura < b.factura ? -1 : 1;
    });
    view.despFilas = filas;
    view.despSrc = state.despachos;
    view.despSucio = false;
    return filas;
  }

  function filasRecibo() {
    if (view.recFilas && !view.recSucio && view.recSrc === state.recibos) return view.recFilas;
    var porFactura = {};
    (state.recibos || []).forEach(function (r) {
      if (!r || r.deleted) return;
      var factura = normFactura(r.factura);
      if (!factura) return;
      var previo = porFactura[factura];
      if (previo && (previo.updatedAt || '') > (r.updatedAt || '')) return;
      var fecha = fechaVisible(r.fecha || '');
      var hora = String(r.hora || '');
      var fechaKey = ordenFecha(fecha);
      if (!fecha || fechaKey === '00000000') {
        var local = fechaLocalDeIso(r.at || r.updatedAt || '');
        if (local) {
          fecha = local.fecha;
          fechaKey = local.key;
          if (!hora) hora = local.hora;
        }
      }
      porFactura[factura] = {
        updatedAt: r.updatedAt || '',
        factura: factura,
        idc: r.idc || '',
        chofer: nombrePropio(r.chofer || ''),
        compartido: !!r.compartido,
        chofer2: r.compartido ? nombrePropio(r.chofer2 || '') : '',
        compania: r.compania || '',
        cedula: r.cedula || '',
        fecha: fecha,
        hora: hora,
        fechaKey: fechaKey,
        usuario: nombreUsuario(r.usuario),
        usuarioClave: String(r.usuario || ''),
        recibido: true
      };
    });
    var filas = Object.keys(porFactura).map(function (k) { return porFactura[k]; });
    filas.forEach(function (row) {
      row.busca = fold([row.factura, row.idc, row.chofer, row.chofer2, row.compania, row.cedula, row.fecha, row.hora, row.usuario].join(' '));
    });
    filas.sort(function (a, b) {
      if (a.fechaKey !== b.fechaKey) return a.fechaKey < b.fechaKey ? 1 : -1;
      var ha = String(a.hora || '').replace(/^(\d):/, '0$1:');
      var hb = String(b.hora || '').replace(/^(\d):/, '0$1:');
      if (ha !== hb) return ha < hb ? 1 : -1;
      return a.factura < b.factura ? -1 : 1;
    });
    view.recFilas = filas;
    view.recSrc = state.recibos;
    view.recSucio = false;
    return filas;
  }

  function filasNotas() {
    if (view.notFilas && !view.notSucio && view.notSrc === state.notas) return view.notFilas;
    var porFactura = {};
    (state.notas || []).forEach(function (n) {
      if (!n || n.deleted) return;
      var factura = normFactura(n.factura);
      if (!factura) return;
      var previo = porFactura[factura];
      if (previo && (previo.updatedAt || '') > (n.updatedAt || '')) return;
      var fecha = fechaVisible(n.fecha || '');
      var hora = String(n.hora || '');
      var fechaKey = ordenFecha(fecha);
      if (!fecha || fechaKey === '00000000') {
        var local = fechaLocalDeIso(n.at || n.updatedAt || '');
        if (local) {
          fecha = local.fecha;
          fechaKey = local.key;
          if (!hora) hora = local.hora;
        }
      }
      porFactura[factura] = {
        updatedAt: n.updatedAt || '',
        factura: factura,
        idc: n.idc || '',
        chofer: nombrePropio(n.chofer || ''),
        compania: n.compania || '',
        cedula: n.cedula || '',
        comentarios: n.comentario || '',
        fecha: fecha,
        hora: hora,
        fechaKey: fechaKey,
        usuario: nombreUsuario(n.usuario)
      };
    });
    var filas = Object.keys(porFactura).map(function (k) { return porFactura[k]; });
    filas.forEach(function (row) {
      row.busca = fold([row.factura, row.idc, row.chofer, row.compania, row.cedula, row.comentarios, row.fecha, row.hora, row.usuario].join(' '));
    });
    filas.sort(function (a, b) {
      if (a.fechaKey !== b.fechaKey) return a.fechaKey < b.fechaKey ? 1 : -1;
      return a.factura < b.factura ? -1 : 1;
    });
    view.notFilas = filas;
    view.notSrc = state.notas;
    view.notSucio = false;
    return filas;
  }

  function filasActivas() {
    if (view.soloDespachadas) return filasDespacho();
    if (view.soloRecibidas) return filasRecibo();
    if (view.soloNotas) return filasNotas();
    return filasMonitor();
  }

  function filasDelFiltro() {
    return view.visibles || [];
  }

  function facturasMarcadasVisibles() {
    return filasDelFiltro().filter(function (f) {
      return view.marcadas && view.marcadas[f.factura];
    });
  }

  function syncSelTodos() {
    var all = global.document.getElementById('liqSelTodos');
    var filas = filasDelFiltro();
    var n = 0;
    var i;
    for (i = 0; i < filas.length; i++) {
      if (view.marcadas && view.marcadas[filas[i].factura]) n += 1;
    }
    if (all) {
      all.checked = filas.length > 0 && n === filas.length;
      all.indeterminate = n > 0 && n < filas.length;
    }
    var total = global.document.getElementById('liqSelTotal');
    if (total) total.textContent = 'Seleccionadas: ' + miles(n);
  }

  function marcarVisibles(on) {
    view.marcadas = view.marcadas || {};
    filasDelFiltro().forEach(function (f) {
      if (on) view.marcadas[f.factura] = true;
      else delete view.marcadas[f.factura];
    });
    pintarMonitor(true);
  }

  function aplicarFacturacion(validas, archivo) {
    var map = {};
    (state.facturas || []).forEach(function (f) {
      if (f && f.id) map[f.id] = f;
    });
    var ahora = nowIso();
    validas.forEach(function (f) {
      f.deleted = false;
      f.updatedAt = ahora;
      map[f.id] = f;
    });
    state.facturas = Object.keys(map).map(function (id) { return map[id]; });
    ensuciar('facturas');
    var actor = currentUser();
    state.importaciones = state.importaciones || [];
    state.importaciones.push({
      id: uid('i'),
      at: ahora,
      updatedAt: ahora,
      usuario: actor ? actor.username : '',
      archivo: archivo || '',
      filas: validas.length
    });
    audit('excel', (archivo || 'Excel') + ' · ' + validas.length + ' facturas');
    view.preview = null;
  }

  function descargarMonitor() {
    var elegidas = facturasMarcadasVisibles();
    if (!elegidas.length) {
      say('Selecciona al menos una factura.');
      render();
      return;
    }
    if (!global.XLSX) {
      say('No se pudo crear el Excel.');
      render();
      return;
    }
    var filas;
    if (view.soloRecibidas) {
      filas = [
        ['Cantidad de facturas', elegidas.length],
        [],
        ['Factura', 'Usuario', 'IDC', 'Chofer', 'Compartido', 'Conductor 2', 'Compañía', 'Cédula', 'Fecha', 'Hora']
      ];
      elegidas.forEach(function (f) {
        filas.push([f.factura, f.usuario, f.idc, f.chofer, f.compartido ? 'Sí' : 'No', f.compartido ? (f.chofer2 || '-') : '-', f.compania, f.cedula, f.fecha, f.hora]);
      });
    } else if (view.soloDespachadas) {
      filas = [
        ['Cantidad de facturas', elegidas.length],
        [],
        ['IDC', 'Factura', 'Usuario', 'Validador', 'Chofer', 'Compartido', 'Conductor 2', 'Compañía', 'Cédula', 'Conduce', 'Tipo de camión', 'Comentarios', 'Fecha', 'Hora']
      ];
      elegidas.forEach(function (f) {
        filas.push([f.idc, f.factura, f.usuario, f.validador, f.chofer, f.compartido ? 'Sí' : 'No', f.compartido ? (f.chofer2 || '-') : '-', f.compania, f.cedula, f.conduce, f.tipoCamion, f.comentarios, f.fecha, f.hora]);
      });
    } else {
      var desp = 0;
      var rec = 0;
      elegidas.forEach(function (f) {
        if (f.despachado) desp += 1;
        if (f.recibido) rec += 1;
      });
      filas = [
        ['Cantidad de facturas', elegidas.length],
        ['Cantidad despachadas', desp],
        ['Cantidad recibidas', rec],
        [],
        ['Almacén', 'Creado por', 'Fecha', 'Factura', 'Orden de venta', 'Despachado', 'Recibido', 'NC', 'SV', 'Status', 'IDC', 'Validador', 'Chofer', 'Compañía', 'Cédula', 'Conduce', 'Tipo de camión', 'Comentarios']
      ];
      elegidas.forEach(function (f) {
        filas.push([
          f.almacen, f.creadoPor, f.fecha, f.factura, f.ordenVenta,
          f.despachado ? 'Sí' : 'No', f.recibido ? 'Sí' : 'No', f.nc ? 'Sí' : 'No', textoSv(f.sv), f.estado,
          f.idc, f.validador, f.chofer, f.compania, f.cedula, f.conduce, f.tipoCamion, f.comentarios
        ]);
      });
    }
    var libro = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(libro, global.XLSX.utils.aoa_to_sheet(filas), 'Monitor');
    var nombre = 'monitor-liquidacion.xlsx';
    if (view.soloRecibidas) nombre = 'facturas-recibidas.xlsx';
    else if (view.soloDespachadas) nombre = 'facturas-despachadas.xlsx';
    global.XLSX.writeFile(libro, nombre);
  }

  function borrarRecibosSeleccionados() {
    view.recSucio = true;
    view.monitorSucio = true;
    var ahora = nowIso();
    var n = 0;
    var visibles = {};
    facturasMarcadasVisibles().forEach(function (f) { visibles[f.factura] = true; });
    (state.recibos || []).forEach(function (r) {
      if (!r || r.deleted) return;
      var fac = normFactura(r.factura);
      if (!visibles[fac]) return;
      r.deleted = true;
      r.updatedAt = ahora;
      publicarOperacion('recibos', r);
      n += 1;
      if (view.marcadas) delete view.marcadas[fac];
    });
    return n;
  }

  // Quita del historial de despacho solo las facturas marcadas (un registro puede traer varias).
  function borrarDespachosSeleccionados() {
    var marcadas = {};
    facturasMarcadasVisibles().forEach(function (f) { marcadas[f.factura] = true; });
    var ahora = nowIso();
    var quitadas = {};
    (state.despachos || []).forEach(function (d) {
      if (!d || d.deleted || d.estado !== 'despachado') return;
      var items = d.facturas || [];
      var numeroDe = function (item) { return normFactura(typeof item === 'string' ? item : item && item.numero); };
      var afectadas = items.filter(function (item) { return marcadas[numeroDe(item)]; });
      if (!afectadas.length) return;
      var dia = diaDeRegistro(d);
      afectadas.forEach(function (item) { quitadas[numeroDe(item)] = true; });
      if (afectadas.length === items.length) {
        d.deleted = true;
        d.updatedAt = ahora;
        publicarOperacion('despachos', d);
        return;
      }
      if (!d.fecha && items[0] && typeof items[0] === 'object' && items[0].fecha) d.fecha = items[0].fecha;
      d.facturas = items.filter(function (item) { return !marcadas[numeroDe(item)]; });
      d.updatedAt = ahora;
      if (diaDeRegistro(d) !== dia) d.fecha = fechaVisible(dia.slice(6, 8) + '/' + dia.slice(4, 6) + '/' + dia.slice(0, 4));
      publicarOperacion('despachos', d);
      var marca = {};
      afectadas.forEach(function (item) {
        var num = numeroDe(item);
        marca[num] = null;
        if (indice.despacho) delete indice.despacho[num];
      });
      encolar(PATH + '/indice/despacho', marca, true);
    });
    var n = Object.keys(quitadas).length;
    if (n) {
      invalidarMapaDespacho();
      view.despSucio = true;
      view.monitorSucio = true;
      Object.keys(quitadas).forEach(function (fac) { if (view.marcadas) delete view.marcadas[fac]; });
    }
    return n;
  }

  function borrarFacturas(soloMarcadas) {
    view.monitorSucio = true;
    var ahora = nowIso();
    var n = 0;
    var visibles = {};
    if (soloMarcadas) facturasMarcadasVisibles().forEach(function (f) { visibles[f.factura] = true; });
    (state.facturas || []).forEach(function (f) {
      if (!f || f.deleted) return;
      var fac = normFactura(f.factura) || f.factura || '';
      if (soloMarcadas && !visibles[fac] && !visibles[f.factura || '']) return;
      if (view.soloDespachadas && !despachoDeFactura(fac)) return;
      f.deleted = true;
      f.updatedAt = ahora;
      ensuciar('facturas');
      n += 1;
      if (view.marcadas) delete view.marcadas[fac];
    });
    return n;
  }

  function renderSupervisor() {
    view.soloDespachadas = false;
    view.soloRecibidas = false;
    view.soloNotas = false;
    var filas = filasMonitor();
    var preview = view.preview;
    var prevHtml = '';
    if (preview) {
      prevHtml = '<p class="liq-msg ' + (preview.errores.length ? 'is-err' : 'is-ok') + '">' +
        esc(preview.validas.length + ' factura(s) listas') +
        (preview.errores.length ? '. ' + esc(preview.errores.slice(0, 4).join(' ')) : '') + '</p>' +
        '<div class="liq-actions"><button type="button" data-act="confirmar-excel">Importar facturación</button></div>';
    }
    var ind = indicadoresDe(filas);
    var tarjetas = '<div class="liq-kpis">' +
      '<article class="liq-kpi is-facturadas"><span>Facturadas</span><strong id="liqKpiFact">' + miles(ind.fact) + '</strong><small>Base del día</small></article>' +
      '<article class="liq-kpi is-despacho"><span>Despacho</span><strong id="liqKpiDesp">' + miles(ind.desp) + '</strong><small>Ya salieron</small></article>' +
      '<article class="liq-kpi is-recibido"><span>Recibido</span><strong id="liqKpiRec">' + miles(ind.rec) + '</strong><small>Ya regresaron</small></article>' +
      '<article class="liq-kpi is-pendiente"><span>Pendiente</span><strong id="liqKpiPend">' + miles(ind.pendiente) + '</strong><small>Salieron y no han vuelto</small></article>' +
      '<article class="liq-kpi is-efectividad"><span>Efectividad</span><strong id="liqKpiEfec">' + ind.pct + '</strong><small id="liqKpiEfecDetalle">' + miles(ind.cerradas) + ' de ' + miles(ind.desp) + ' despachadas</small></article>' +
      '<article class="liq-kpi is-nodespacho"><span>No despachadas</span><strong id="liqKpiNoDesp">' + miles(ind.noDesp) + '</strong><small>Facturadas sin salir</small></article>' +
      '</div>' +
      '<div class="liq-kpis liq-kpis-sv">' +
      '<article class="liq-kpi is-sv-si"><span>SV Sí</span><strong id="liqKpiSvSi">' + miles(ind.svSi) + '</strong><small>Pasaron por sus manos</small></article>' +
      '<article class="liq-kpi is-sv-no"><span>SV No</span><strong id="liqKpiSvNo">' + miles(ind.svNo) + '</strong><small>No las tiene</small></article>' +
      '<article class="liq-kpi is-sv-pend"><span>SV Pendiente</span><strong id="liqKpiSvPend">' + miles(ind.svPend) + '</strong><small>Pendiente por confirmar</small></article>' +
      '<article class="liq-kpi is-sv-control"><span>Control de facturas despachadas</span><strong id="liqKpiSvPct">' + ind.svPct + '</strong><small id="liqKpiSvPctDetalle">' + esc(ind.svPctDetalle) + '</small></article>' +
      '</div>';
    var despacho = rolActivo() === 'supervisor_despacho';
    return topbar(despacho ? 'Supervisor de Despacho' : 'Supervisor') +
      '<section class="liq-vista"><section class="liq-monitor-box">' +
      '<h2>Monitor de liquidación</h2>' +
      tarjetas +
      '<div class="liq-filtros">' +
      '<label class="liq-buscar">Buscar<input id="liqMonitorBuscar" type="search" autocomplete="off" placeholder="Factura, orden, almacén…" value="' + esc(view.q) + '"></label>' +
      '<label>Desde<input id="liqDesde" type="date" value="' + esc(view.desde) + '"></label>' +
      '<label>Hasta<input id="liqHasta" type="date" value="' + esc(view.hasta) + '"></label>' +
      '<label>Status<select id="liqStatus">' +
      '<option value="">Todos</option>' +
      '<option value="Liquidada"' + (view.status === 'Liquidada' ? ' selected' : '') + '>Liquidada</option>' +
      '<option value="En proceso"' + (view.status === 'En proceso' ? ' selected' : '') + '>En proceso</option>' +
      '<option value="Pendiente"' + (view.status === 'Pendiente' ? ' selected' : '') + '>Pendiente</option>' +
      '</select></label>' +
      filtroSiNo('Despachado', 'liqFiltroDesp', view.filtroDesp) +
      filtroSiNo('Recibido', 'liqFiltroRec', view.filtroRec) +
      filtroSiNo('Nota de crédito', 'liqFiltroNc', view.filtroNc) +
      '<label>SV<select id="liqFiltroSv">' +
      '<option value="">Todos</option>' +
      '<option value="blanco"' + (view.filtroSv === 'blanco' ? ' selected' : '') + '>Sin cotejo</option>' +
      '<option value="si"' + (view.filtroSv === 'si' ? ' selected' : '') + '>Sí</option>' +
      '<option value="no"' + (view.filtroSv === 'no' ? ' selected' : '') + '>No</option>' +
      '</select></label>' +
      '</div>' +
      tablaMonitor() +
      (despacho
        ? '<div class="liq-actions"><button type="button" data-act="imprimir-monitor">Imprimir monitor</button><button type="button" class="is-ghost" data-act="imprimir-monitor-sel">Imprimir seleccionadas</button><span class="liq-sel-total" id="liqSelTotal">Seleccionadas: ' + miles(Object.keys(view.marcadas || {}).length) + '</span></div><p class="liq-lead">Sí queda en verde y No en rojo. Si te equivocas, toca otra vez el mismo valor o presiona Supr para quitarlo.</p>' + msgHtml()
        : '') +
      '</section></section>' +
      (despacho ? '' : '<section class="liq-franja">' +
      '<h2>Facturación del sistema</h2>' +
      '<p class="liq-lead">Descarga el formato, completa la primera hoja y cárgala. Columnas: Almacén, Creado por, Fecha, Factura y Orden de venta.</p>' +
      '<form class="liq-form" data-form="excel"><label>Archivo Excel<input type="file" name="archivo" id="liqExcelArchivo" accept=".xlsx,.xls,.csv" required></label>' +
      botonesFacturacion() +
      prevHtml + msgHtml() + '</form></section>');
  }

  function renderAdmin() {
    var users = state.users || [];
    var roles = Object.keys(ROLES).map(function (id) {
      return '<option value="' + id + '">' + esc(ROLES[id]) + '</option>';
    }).join('');
    return topbar('Administrador') +
      '<p class="liq-lead">Crea los accesos, cambia la contraseña o desactiva un usuario. El mismo usuario puede tener otro acceso, por ejemplo Despachador y Recibidor. La contraseña queda al lado del usuario. Las que ya existían dicen No registrada hasta que uses Nueva clave. También puedes retirar un despacho o una nota con una justificación.</p>' +
      '<form class="liq-form" data-form="usuario">' +
      '<label>Nombre<input name="name" required></label>' +
      '<label>Usuario<input name="username" required autocomplete="off"></label>' +
      '<label>Contraseña<input name="password" type="password" required minlength="4" autocomplete="new-password"></label>' +
      '<label>Acceso<select name="role">' + roles + '</select></label>' +
      msgHtml() +
      '<div class="liq-actions"><button type="submit">Guardar usuario</button></div></form>' +
      '<div class="liq-table-wrap"><table class="liq-table"><thead><tr><th>Nombre</th><th>Usuario</th><th>Acceso</th><th>Contraseña</th><th></th></tr></thead><tbody>' +
      users.map(function (u) {
        return '<tr><td>' + esc(u.name) + (u.activo === false ? ' (inactivo)' : '') + '</td><td>' + esc(u.username) + '</td><td>' + esc(ROLES[u.role] || u.role) + '</td><td>' + esc(u.clave || 'No registrada') + '</td><td class="liq-inline">' +
          '<button type="button" class="liq-mini is-muted" data-act="clave" data-id="' + esc(u.id) + '">Nueva clave</button>' +
          '<button type="button" class="liq-mini is-danger" data-act="desactivar" data-id="' + esc(u.id) + '">' + (u.activo === false ? 'Reactivar' : 'Desactivar') + '</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      renderAdminRegistros();
  }

  function renderAdminRegistros() {
    var desp = (state.despachos || []).filter(function (d) { return !d.deleted; });
    var notas = (state.notas || []).filter(function (n) { return !n.deleted; });
    var html = '<p class="liq-lead">Registros. Eliminar pide justificación y no borra el historial.</p>';
    html += '<div class="liq-table-wrap"><table class="liq-table"><thead><tr><th>IDC</th><th>Estado</th><th>Usuario</th><th></th></tr></thead><tbody>';
    html += desp.slice().reverse().slice(0, 30).map(function (d) {
      return '<tr><td>' + esc(d.idc) + '</td><td>' + esc(d.estado) + '</td><td>' + esc(nombreUsuario(d.usuario)) + '</td><td><button type="button" class="liq-mini is-danger" data-act="borrar-despacho" data-id="' + esc(d.id) + '">Eliminar</button></td></tr>';
    }).join('') || '<tr><td colspan="4">Sin despachos.</td></tr>';
    html += '</tbody></table></div>';
    html += '<div class="liq-table-wrap"><table class="liq-table"><thead><tr><th>Factura NC</th><th>Usuario</th><th></th></tr></thead><tbody>';
    html += notas.slice().reverse().slice(0, 30).map(function (n) {
      return '<tr><td>' + esc(n.factura) + '</td><td>' + esc(nombreUsuario(n.usuario)) + '</td><td><button type="button" class="liq-mini is-danger" data-act="borrar-nota" data-id="' + esc(n.id) + '">Eliminar</button></td></tr>';
    }).join('') || '<tr><td colspan="3">Sin notas.</td></tr>';
    html += '</tbody></table></div>';
    return html;
  }

  function render() {
    if (!app) return;
    if (!cloudReady && !hayCuentas()) {
      global.document.body.classList.remove('is-monitor');
      app.innerHTML = '<p class="liq-lead">Cargando los accesos…</p>';
      return;
    }
    var user = currentUser();
    var rol = rolActivo();
    global.document.body.classList.toggle('is-monitor', !!(user && (rol === 'supervisor' || rol === 'supervisor_despacho') && view.screen === 'app'));
    var html;
    if (!user || view.screen === 'home' || view.screen === 'login') {
      if (view.screen === 'login') html = renderLogin();
      else html = renderHome();
    } else if (rol === 'despachador') html = renderDespacho();
    else if (rol === 'recibidor') html = renderRecibo();
    else if (rol === 'notas_credito') html = renderNotas();
    else if (rol === 'supervisor' || rol === 'supervisor_despacho') html = renderSupervisor();
    else if (rol === 'administrador') html = renderAdmin();
    else html = renderHome();
    var paginaY = global.scrollY || global.document.documentElement.scrollTop || 0;
    var paginaX = global.scrollX || global.document.documentElement.scrollLeft || 0;
    var verNuevo = !!view.verHistorial;
    var tablaPrevia = global.document.getElementById('liqMonitorWrap');
    var tablaY = tablaPrevia ? tablaPrevia.scrollTop : 0;
    var tablaX = tablaPrevia ? tablaPrevia.scrollLeft : 0;
    var foco = campoActivo();
    app.innerHTML = html;
    var tablaNueva = global.document.getElementById('liqMonitorWrap');
    if (tablaNueva && !verNuevo) {
      tablaNueva.scrollTop = tablaY;
      tablaNueva.scrollLeft = tablaX;
    }
    if (user && view.screen === 'app' && (rol === 'despachador' || rol === 'recibidor' || rol === 'notas_credito')) {
      pintarFacturas();
      if (rol === 'despachador') {
        pintarIdcs();
        pintarRetorno();
        cargarValidadores();
      }
    }
    var scan = global.document.getElementById('liqScan');
    var idc = global.document.getElementById('liqIdc');
    if (!restaurarCampo(foco)) {
      if (user && rol === 'despachador' && view.screen === 'app') {
        if (idc && !idcListo(draft.idc) && !(draft.cargas && draft.cargas.length)) focoSinMover(idc);
        else focoSinMover(scan);
      } else if (scan && user && (rol === 'recibidor' || rol === 'notas_credito')) focoSinMover(scan);
    }
    if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    if (verNuevo) {
      view.verHistorial = false;
      var aviso = global.document.getElementById('liqMsg');
      var destino = aviso && aviso.textContent ? aviso : global.document.querySelector('.liq-historial');
      if (destino && destino.scrollIntoView) destino.scrollIntoView({ block: 'start' });
    } else if (paginaY || paginaX) global.scrollTo(paginaX, paginaY);
  }

  function pintarFacturas() {
    var box = global.document.getElementById('liqChips');
    var msg = global.document.getElementById('liqMsg');
    if (box && esRecibidor()) pintarJuego();
    else if (box) {
      box.innerHTML = draft.facturas.map(chipFactura).join('');
    }
    if (msg) {
      msg.textContent = view.msg || '';
      msg.className = 'liq-msg' + (view.msg ? (view.msgOk ? ' is-ok' : ' is-err') : '');
    }
    var idcMsg = global.document.getElementById('liqIdcMsg');
    if (idcMsg) {
      idcMsg.textContent = view.msg || '';
      idcMsg.className = 'liq-msg' + (view.msg ? (view.msgOk ? ' is-ok' : ' is-err') : '');
    }
  }

  function pintarIdcs() {
    var box = global.document.getElementById('liqIdcChips');
    if (!box) return;
    box.innerHTML = (draft.cargas || []).map(chipIdc).join('');
  }

  function opcionesCamion(selected) {
    var names = CAMIONES.slice();
    if (selected && names.indexOf(selected) < 0) names.push(selected);
    return '<option value="">Seleccione el tipo</option>' + names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === selected ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');
  }

  function opcionesValidador(selected) {
    var names = validadores.slice();
    if (selected && names.indexOf(selected) < 0) names.unshift(selected);
    return '<option value="">Seleccione quién validó</option>' + names.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === selected ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');
  }

  function aplicarValidadores(list) {
    var next = [];
    var seen = {};
    (list || []).forEach(function (n) {
      var name = String(n || '').replace(/\s+/g, ' ').trim();
      if (!name || name.toLowerCase() === 'no asignado') return;
      var key = name.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      next.push(name);
    });
    if (!next.length || next.join('|') === validadores.join('|')) return;
    validadores = next;
    var sel = global.document.getElementById('liqValidador');
    if (!sel) return;
    var actual = sel.value || draft.validador;
    sel.innerHTML = opcionesValidador(actual);
    sel.value = actual;
    draft.validador = sel.value;
  }

  function cargarValidadores() {
    try {
      var raw = global.localStorage.getItem('almacen_platform_data_despacho');
      var data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.validadoresAsignables)) aplicarValidadores(data.validadoresAsignables);
    } catch (e) { /* el catálogo de la nube lo completa */ }
    if (validadoresPedido) return;
    var bridge = global.PlatformFirebaseBridge;
    if (!bridge || !bridge.pull) return;
    validadoresPedido = true;
    bridge.pull('despacho/snapshot/validadoresAsignables').then(function (list) {
      validadoresPedido = false;
      if (Array.isArray(list)) aplicarValidadores(list);
    }, function () { validadoresPedido = false; });
  }

  function despachoDeFactura(factura) {
    factura = normFactura(factura);
    if (!factura) return null;
    asegurarMapaDespacho();
    var d = mapaDespachoFactura[factura];
    if (d && !d.deleted && d.estado === 'despachado') return d;
    return null;
  }

  function despachoDelIdc(idc) {
    var key = normIdc(idc);
    return (state.despachos || []).filter(function (d) {
      return !d.deleted && normIdc(d.idc) === key;
    })[0];
  }

  function pintarJuego() {
    var box = global.document.getElementById('liqChips');
    var idc = global.document.getElementById('liqIdc');
    var chofer = global.document.getElementById('liqChofer');
    var comp = global.document.getElementById('liqCompania');
    var ced = global.document.getElementById('liqCedula');
    if (idc) idc.value = idcListo(draft.idc);
    if (chofer) chofer.value = draft.chofer || '';
    if (comp) comp.value = draft.compania || '';
    if (ced) ced.value = draft.cedula || '';
    sincronizarCompartido();
    if (!box) return;
    box.innerHTML = esRecibidor() ? chipsRecibo() : draft.facturas.map(chipFactura).join('');
  }

  function esNotas() {
    return rolActivo() === 'notas_credito';
  }

  function facturasListas(valor) {
    var limpio = String(valor || '').replace(/['`´‘’‛′ʼ΄ˊʹ＇]/g, '-').replace(/\s+/g, '').toUpperCase();
    var facturas = [];
    var re = /FT[^0-9]*(\d{9})/g;
    var m;
    var last = 0;
    while ((m = re.exec(limpio))) {
      facturas.push('FT-' + m[1]);
      last = re.lastIndex;
    }
    return { facturas: facturas, resto: limpio.slice(last) };
  }

  function partirFacturas(valor) {
    var bloques = String(valor || '').split(/[\r\n,;]+/);
    var out = [];
    bloques.forEach(function (bloque) {
      var listo = facturasListas(bloque);
      listo.facturas.forEach(function (factura) {
        if (out.indexOf(factura) < 0) out.push(factura);
      });
      var resto = normFactura(listo.resto);
      if (resto && out.indexOf(resto) < 0) out.push(resto);
    });
    return out;
  }

  function sumarNotas(lista) {
    var nuevas = 0;
    var repetidas = 0;
    lista.forEach(function (factura) {
      factura = normFactura(factura);
      if (!factura) return;
      if (draft.facturas.indexOf(factura) >= 0 || notaDeFactura(factura)) {
        repetidas += 1;
        return;
      }
      if (!draft.chofer) {
        var ruta = rutaDeFactura(factura);
        if (ruta.chofer) draft.chofer = ruta.chofer;
        if (ruta.compania) draft.compania = ruta.compania;
        if (ruta.cedula) draft.cedula = ruta.cedula;
        if (ruta.idc) draft.idc = ruta.idc;
      }
      draft.facturas.push(factura);
      nuevas += 1;
    });
    var chofer = global.document.getElementById('liqChofer');
    if (chofer && draft.chofer) chofer.value = draft.chofer;
    if (nuevas) say(nuevas > 1 ? 'Facturas registradas.' : 'Factura registrada.', true);
    else if (repetidas) say('Esta factura ya ha sido registrada.');
    pintarFacturas();
    return nuevas;
  }

  function agruparNotas(valor) {
    var partes = partirFacturas(valor);
    if (!partes.length) return 0;
    var nuevas = sumarNotas(partes);
    var input = global.document.getElementById('liqScan');
    if (input) {
      input.value = '';
      input.focus();
    }
    return nuevas;
  }

  function agruparRecibo(valor) {
    var partes = partirFacturas(valor);
    if (!partes.length) return;
    var inputPrevio = global.document.getElementById('liqScan');
    var faltaDia = partes.some(function (p) {
      var f = normFactura(p);
      return f && indice.recibo && indice.recibo[f] && !recibosVivosDe(f).length;
    });
    if (faltaDia && inputPrevio && !tomandoNota) {
      tomarEscaneoRecibo(inputPrevio);
      return;
    }
    scanPendiente = '';
    agregarFacturas(partes.join('\n'));
    var input = global.document.getElementById('liqScan');
    draft.facturaPendiente = '';
    if (input) {
      input.value = '';
      input.focus();
    }
    pintarFacturas();
  }

  function cargaDe(idc) {
    idc = normIdc(idc);
    return (draft.cargas || []).filter(function (c) { return c.idc === idc; })[0];
  }

  function ponerRutaEnFormulario() {
    var campos = [
      ['liqValidador', 'validador'],
      ['liqChofer', 'chofer'],
      ['liqCompania', 'compania'],
      ['liqCedula', 'cedula'],
      ['liqConduce', 'conduce'],
      ['liqTipoCamion', 'tipoCamion'],
      ['liqComentarios', 'comentarios']
    ];
    campos.forEach(function (par) {
      var el = global.document.getElementById(par[0]);
      if (el && draft[par[1]]) el.value = draft[par[1]];
    });
    sincronizarCompartido();
  }

  function completarRutaDesdeIdc(idc) {
    var known = (state.despachos || []).filter(function (d) {
      return !d.deleted && normIdc(d.idc) === normIdc(idc);
    })[0];
    if (!known) return;
    if (!draft.validador && known.validador) draft.validador = known.validador;
    if (!draft.chofer && known.chofer) {
      draft.chofer = known.chofer;
      draft.compartido = !!known.compartido;
      draft.chofer2 = known.compartido ? (known.chofer2 || '') : '';
    }
    if (!draft.compania && known.compania) draft.compania = known.compania;
    if (!draft.cedula && known.cedula) draft.cedula = known.cedula;
    if (!draft.conduce && known.conduce) draft.conduce = known.conduce;
    if (!draft.tipoCamion && known.tipoCamion) draft.tipoCamion = known.tipoCamion;
    if (!draft.comentarios && known.comentarios) draft.comentarios = known.comentarios;
    ponerRutaEnFormulario();
  }

  function activarCarga(idc) {
    idc = normIdc(conPrefijoIdc(idc));
    if (!idcListo(idc)) return null;
    var carga = cargaDe(idc);
    if (!carga) {
      var facturas = (!draft.idcActivo && draft.facturas && draft.facturas.length) ? draft.facturas : [];
      carga = { idc: idc, facturas: facturas };
      if (!draft.cargas) draft.cargas = [];
      draft.cargas.push(carga);
    }
    draft.idcActivo = idc;
    draft.facturas = carga.facturas;
    completarRutaDesdeIdc(idc);
    return carga;
  }

  function idcsListos(valor) {
    var limpio = normIdc(valor).replace(/\s+/g, '');
    var idcs = [];
    var re = /IDC-(\d{9})/g;
    var encontrado;
    var last = 0;
    while ((encontrado = re.exec(limpio))) {
      idcs.push('IDC-' + encontrado[1]);
      last = re.lastIndex;
    }
    return { idcs: idcs, resto: limpio.slice(last) };
  }

  function sumarIdcs(lista) {
    var nuevas = 0;
    lista.forEach(function (idc) {
      idc = normIdc(conPrefijoIdc(idc));
      if (!idcListo(idc)) return;
      var ya = cargaDe(idc);
      activarCarga(idc);
      if (!ya) nuevas += 1;
    });
    if (nuevas) say(nuevas > 1 ? 'IDC registrados.' : 'IDC registrado.', true);
    else say('Este IDC ya está en el grupo.');
    pintarIdcs();
    pintarFacturas();
    return nuevas;
  }

  function agruparIdcs(valor) {
    var listo = idcsListos(valor);
    var partes = listo.idcs.slice();
    var resto = idcListo(listo.resto);
    if (resto && partes.indexOf(normIdc(resto)) < 0) partes.push(normIdc(resto));
    if (!partes.length) {
      say('Escribe el ID de carga y presiona Enter.');
      pintarFacturas();
      return 0;
    }
    var nuevas = sumarIdcs(partes);
    var input = global.document.getElementById('liqIdc');
    draft.idc = PREFIJO_IDC;
    if (input) {
      input.value = PREFIJO_IDC;
      input.focus();
      if (input.setSelectionRange) input.setSelectionRange(PREFIJO_IDC.length, PREFIJO_IDC.length);
    }
    return nuevas;
  }

  function facturaGuardada(desp, numero, momento, usuario, ruta) {
    var anterior = (desp && desp.facturas || []).filter(function (f) {
      return normFactura(typeof f === 'string' ? f : f && f.numero) === numero;
    })[0];
    var fecha = momento ? momento.fecha : '';
    var hora = momento ? momento.hora : '';
    var quien = usuario || '';
    var rutaNueva = ruta || {};
    if (anterior && typeof anterior !== 'string') {
      return {
        numero: numero,
        fecha: anterior.fecha || fecha,
        hora: anterior.hora || hora,
        comentario: anterior.comentario || '',
        retorno: !!anterior.retorno,
        usuario: anterior.usuario || quien,
        chofer: anterior.chofer || (desp && desp.chofer) || '',
        compania: anterior.compania || (desp && desp.compania) || '',
        cedula: anterior.cedula || (desp && desp.cedula) || '',
        validador: anterior.validador || (desp && desp.validador) || '',
        conduce: anterior.conduce || (desp && desp.conduce) || '',
        tipoCamion: anterior.tipoCamion || (desp && desp.tipoCamion) || '',
        comentarios: anterior.comentarios || '',
        compartido: anterior.compartido !== undefined ? !!anterior.compartido : !!(desp && desp.compartido),
        chofer2: (anterior.compartido !== undefined ? (anterior.compartido ? anterior.chofer2 : '') : (desp && desp.compartido ? desp.chofer2 : '')) || ''
      };
    }
    return {
      numero: numero,
      fecha: fecha,
      hora: hora,
      usuario: quien,
      chofer: rutaNueva.chofer || '',
      compania: rutaNueva.compania || '',
      cedula: rutaNueva.cedula || '',
      validador: rutaNueva.validador || '',
      conduce: rutaNueva.conduce || '',
      tipoCamion: rutaNueva.tipoCamion || '',
      comentarios: rutaNueva.comentarios || '',
      compartido: !!rutaNueva.compartido,
      chofer2: rutaNueva.compartido ? (rutaNueva.chofer2 || '') : ''
    };
  }

  function hoyCampo() {
    var d = new Date();
    var mes = d.getMonth() + 1;
    var dia = d.getDate();
    return d.getFullYear() + '-' + (mes < 10 ? '0' : '') + mes + '-' + (dia < 10 ? '0' : '') + dia;
  }

  function fechaDesdeCampo(iso) {
    var partes = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!partes) return '';
    return partes[3] + '/' + partes[2] + '/' + partes[1];
  }

  function despachoConFactura(factura) {
    factura = normFactura(factura);
    if (!factura) return null;
    asegurarMapaDespacho();
    var d = mapaDespachoFactura[factura];
    return d && !d.deleted ? d : null;
  }

  function pintarRetorno() {
    var box = global.document.getElementById('liqRetorno');
    if (!box) return;
    var p = draft.retorno;
    if (!p) {
      box.innerHTML = '';
      return;
    }
    if (!p.confirmado) {
      box.innerHTML = '<div class="liq-panel"><p class="liq-lead">La factura ' + esc(p.factura) + ' ya está registrada. ¿Es un retorno?</p><div class="liq-actions"><button type="button" data-act="retorno-si">Sí, es retorno</button><button type="button" class="is-ghost" data-act="retorno-no">No</button></div></div>';
      return;
    }
    box.innerHTML = '<div class="liq-panel"><p class="liq-lead">Retorno de ' + esc(p.factura) + '. Actualiza la fecha de salida y escribe el comentario.</p><label>Fecha de salida<input type="date" id="liqRetornoFecha" value="' + esc(p.fecha || hoyCampo()) + '"></label><label>Comentario<textarea id="liqRetornoComentario" rows="2" placeholder="Escribe el comentario del retorno">' + esc(p.comentario || '') + '</textarea></label><div class="liq-actions"><button type="button" data-act="retorno-guardar">Guardar retorno</button><button type="button" class="is-ghost" data-act="retorno-no">Cancelar</button></div></div>';
  }

  function preguntarRetorno(factura) {
    if (draft.retorno && draft.retorno.confirmado && draft.retorno.factura !== factura) {
      say('Termina el retorno de ' + draft.retorno.factura + ' antes de registrar otra factura.');
      return;
    }
    draft.retorno = { factura: factura, confirmado: false, fecha: hoyCampo(), comentario: '' };
    pintarRetorno();
  }

  function guardarRetorno() {
    var p = draft.retorno;
    if (!p || !p.confirmado) return;
    var fechaEl = global.document.getElementById('liqRetornoFecha');
    var comentarioEl = global.document.getElementById('liqRetornoComentario');
    var fechaIso = fechaEl ? fechaEl.value : p.fecha;
    var comentario = comentarioEl ? comentarioEl.value.trim() : '';
    var fecha = fechaDesdeCampo(fechaIso);
    if (!fecha) {
      say('Elige la fecha de salida del retorno.');
      pintarFacturas();
      return;
    }
    if (!comentario) {
      say('Escribe el comentario del retorno.');
      pintarFacturas();
      return;
    }
    var desp = despachoConFactura(p.factura);
    if (!desp) {
      say('No se encontró el despacho de esa factura.');
      pintarFacturas();
      return;
    }
    var marca = ahoraLocal();
    fijarRutaEnFacturas(desp);
    desp.facturas = (desp.facturas || []).map(function (item) {
      var numero = normFactura(typeof item === 'string' ? item : item && item.numero);
      var base = typeof item === 'string' ? { numero: numero } : Object.assign({}, item);
      if (numero !== p.factura) return base;
      base.numero = numero;
      base.fecha = fecha;
      base.hora = marca.hora;
      base.comentario = comentario;
      base.retorno = true;
      if (!base.chofer && desp.chofer) base.chofer = desp.chofer;
      if (!base.compania && desp.compania) base.compania = desp.compania;
      if (!base.cedula && desp.cedula) base.cedula = desp.cedula;
      return base;
    });
    desp.updatedAt = nowIso();
    publicarOperacion('despachos', desp);
    view.despSucio = true;
    view.monitorSucio = true;
    audit('retorno', p.factura + ' · ' + fecha + ' · ' + comentario);
    draft.retorno = null;
    say('Retorno guardado. Se actualizó la fecha de salida de ' + p.factura + '.', true);
    commit();
  }

  function facturaEnCargas(factura) {
    return (draft.cargas || []).some(function (c) {
      return c.facturas.indexOf(factura) >= 0;
    });
  }

  function sumarDespacho(lista) {
    var nuevas = 0;
    var repetidas = 0;
    var ocupadas = [];
    var sinIdc = false;
    lista.forEach(function (factura) {
      factura = normFactura(factura);
      if (!factura) return;
      if (facturaEnCargas(factura)) {
        repetidas += 1;
        return;
      }
      if (facturaOcupada(factura)) {
        ocupadas.push(factura);
        return;
      }
      if (!draft.idcActivo) {
        sinIdc = true;
        return;
      }
      var carga = cargaDe(draft.idcActivo);
      var destino = carga ? carga.facturas : draft.facturas;
      destino.push(factura);
      draft.facturas = destino;
      if (carga) carga.facturas = destino;
      nuevas += 1;
    });
    if (ocupadas.length) preguntarRetorno(ocupadas[0]);
    else if (sinIdc && !nuevas) say('Primero agrega el ID de carga. Las facturas entran en ese IDC.');
    else if (nuevas) say(nuevas > 1 ? 'Facturas registradas.' : 'Factura registrada.', true);
    else if (repetidas) say('Esta factura ya ha sido registrada.');
    pintarFacturas();
    return nuevas;
  }

  function agruparDespacho(valor) {
    var partes = partirFacturas(valor);
    if (!partes.length) return;
    var nuevas = sumarDespacho(partes);
    if (!nuevas && !draft.idcActivo) return;
    var input = global.document.getElementById('liqScan');
    draft.facturaPendiente = '';
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  function aplicarNota(valor) {
    agruparNotas(valor);
  }

  function esRecibidor() {
    return rolActivo() === 'recibidor';
  }

  // Un mismo chofer puede traer varios IDC: cada factura guarda el suyo.
  function idcDeRecibo(factura) {
    var mapa = draft.idcFactura || {};
    return mapa[factura] || idcListo(draft.idc) || '';
  }

  function gruposRecibo(facturas, idcDefecto) {
    var orden = [];
    var grupos = {};
    (facturas || []).forEach(function (f) {
      var idc = (draft.idcFactura && draft.idcFactura[f]) || idcDefecto || '';
      if (!grupos[idc]) {
        grupos[idc] = { idc: idc, facturas: [] };
        orden.push(idc);
      }
      grupos[idc].facturas.push(f);
    });
    return orden.map(function (k) { return grupos[k]; });
  }

  function chipsRecibo() {
    return gruposRecibo(draft.facturas, idcListo(draft.idc)).map(function (g) {
      var etiqueta = g.idc ? '<span class="liq-chip-idc">' + esc(g.idc) + '</span>' : '';
      return '<span class="liq-chip-grupo">' + etiqueta + g.facturas.map(chipFactura).join('') + '</span>';
    }).join('');
  }

  function recibosVivosDe(factura) {
    factura = normFactura(factura);
    return (state.recibos || []).filter(function (r) {
      return r && !r.deleted && normFactura(r.factura) === factura;
    });
  }

  // Un recibo de carga masiva trae solo factura, IDC y fecha: sin hora ni chofer.
  function reciboCompleto(r) {
    return !!(String(r.hora || '').trim() || String(r.chofer || '').trim());
  }

  function recibosIncompletosDe(factura) {
    var vivos = recibosVivosDe(factura);
    if (!vivos.length || vivos.some(reciboCompleto)) return [];
    return vivos;
  }

  function facturaOcupada(factura) {
    factura = normFactura(factura);
    if (esRecibidor()) {
      var vivos = recibosVivosDe(factura);
      if (vivos.length) return vivos.some(reciboCompleto);
      return !!(indice.recibo && indice.recibo[factura]);
    }
    if (indice.despacho && indice.despacho[factura]) return true;
    return (state.despachos || []).some(function (d) {
      return !d.deleted && facturasDe(d).indexOf(factura) >= 0;
    });
  }

  function asegurarDespachos(facturas) {
    var bridge = global.PlatformFirebaseBridge;
    var vistos = {};
    var dias = [];
    (facturas || []).forEach(function (factura) {
      factura = normFactura(factura);
      if (!factura || despachoDeFactura(factura)) return;
      var dia = indice.despacho && indice.despacho[factura];
      if (!dia || vistos[dia]) return;
      vistos[dia] = true;
      dias.push(dia);
    });
    if (!dias.length || !bridge || !bridge.pull) return Promise.resolve();
    return Promise.all(dias.map(function (dia) { return pullDia(bridge, dia, true); }));
  }

  function asegurarRecibos(facturas) {
    var bridge = global.PlatformFirebaseBridge;
    var vistos = {};
    var dias = [];
    (facturas || []).forEach(function (factura) {
      factura = normFactura(factura);
      if (!factura || recibosVivosDe(factura).length) return;
      var dia = indice.recibo && indice.recibo[factura];
      if (!dia || vistos[dia]) return;
      vistos[dia] = true;
      dias.push(dia);
    });
    if (!dias.length || !bridge || !bridge.pull) return Promise.resolve();
    return Promise.all(dias.map(function (dia) { return pullDia(bridge, dia, true); }));
  }

  function agregarFacturas(texto) {
    var partes = String(texto || '').split(/[\r\n,;]+/);
    var completadas = 0;
    var agregadas = 0;
    var repetidas = 0;
    var sinDespacho = 0;
    var otrosChoferes = [];
    if (!esRecibidor() && !idcListo(draft.idc)) {
      say('Primero escribe los dígitos del ID de carga. Las facturas entran en ese IDC.');
      return;
    }
    partes.forEach(function (parte) {
      var factura = normFactura(parte);
      if (!factura) return;
      if (esRecibidor()) {
        var ruta = rutaDeFactura(factura);
        var desp = ruta.despacho;
        var idcFactura = ruta.idc ? normIdc(ruta.idc) : '';
        if (draft.facturas.indexOf(factura) >= 0 || facturaOcupada(factura)) {
          repetidas += 1;
          return;
        }
        if (recibosIncompletosDe(factura).length) completadas += 1;
        if (!draft.idcFactura) draft.idcFactura = {};
        if (idcFactura) {
          draft.idcFactura[factura] = idcFactura;
          draft.idc = idcFactura;
        } else if (idcListo(draft.idc)) {
          draft.idcFactura[factura] = idcListo(draft.idc);
        }
        if (draft.chofer && ruta.chofer && !mismoChofer(ruta.chofer, draft.chofer)) otrosChoferes.push(nombrePropio(ruta.chofer));
        if (!draft.chofer && ruta.chofer) {
          draft.chofer = ruta.chofer;
          if (ruta.compartido && !draft.compartido && !draft.chofer2) {
            draft.compartido = true;
            draft.chofer2 = ruta.chofer2 || '';
          }
        }
        if (!draft.compania && ruta.compania) draft.compania = ruta.compania;
        if (!draft.cedula && ruta.cedula) draft.cedula = ruta.cedula;
        draft.facturas.push(factura);
        agregadas += 1;
        if (!desp) sinDespacho += 1;
        return;
      }
      if (draft.facturas.indexOf(factura) >= 0 || facturaOcupada(factura)) {
        repetidas += 1;
        return;
      }
      draft.facturas.push(factura);
      agregadas += 1;
    });
    if (esRecibidor() && !agregadas && repetidas) {
      say('Esta factura ya ha sido registrada.');
      return;
    }
    if (repetidas && !esRecibidor()) say('Esta factura ya ha sido registrada.');
    else if (esRecibidor() && agregadas) {
      if (sinDespacho && (!idcListo(draft.idc) || !draft.chofer || !draft.compania || !draft.cedula)) {
        say('Factura registrada. El despacho aún no está. Completa el IDC, el chofer, la compañía y la cédula.', true);
      } else if (sinDespacho) {
        say('Factura registrada. Puedes recibirla aunque el despacho aún no esté.', true);
      } else {
        var idcActual = idcListo(draft.idc);
        var juego = despachoDelIdc(draft.idc);
        var enIdc = draft.facturas.filter(function (f) { return idcDeRecibo(f) === idcActual; }).length;
        var total = juego ? facturasDe(juego).length : enIdc;
        var faltan = total - enIdc;
        var base = agregadas > 1 ? 'Facturas registradas.' : 'Factura registrada.';
        say(faltan ? base + ' Faltan ' + faltan + ' factura(s) del ' + idcActual + '.' : base, true);
      }
      var cantIdc = gruposRecibo(draft.facturas, idcListo(draft.idc)).length;
      if (cantIdc > 1) view.msg += ' Este registro lleva ' + cantIdc + ' IDC del mismo chofer.';
      if (otrosChoferes.length) view.msg += ' Ojo: salió despachada con otro chofer (' + otrosChoferes[0] + '); revisa que sea el mismo.';
      if (completadas) {
        view.msg += completadas > 1
          ? ' ' + completadas + ' venían de la carga masiva sin chofer ni hora; esta recepción las completa con todos los datos.'
          : ' Venía de la carga masiva sin chofer ni hora; esta recepción la completa con todos los datos.';
      }
    } else if (agregadas === 1) say('Factura ingresada en el IDC ' + normIdc(draft.idc) + '.', true);
    else if (agregadas) say(agregadas + ' facturas ingresadas en el IDC ' + normIdc(draft.idc) + '.', true);
  }

  function tomarChofer2(form) {
    if (!draft.compartido) {
      draft.chofer2 = '';
      return;
    }
    if (form && form.chofer2 && !form.chofer2.disabled) draft.chofer2 = nombrePropio(form.chofer2.value.trim());
    var elegido2 = choferes.filter(function (c) { return fold(c.nombre) === fold(draft.chofer2); });
    if (elegido2.length >= 1) draft.chofer2 = elegido2[0].nombre;
  }

  function guardarDespacho(form, estado) {
    draft.validador = form.validador.value.trim();
    draft.chofer = form.chofer.value.trim();
    draft.compania = form.compania.value.trim();
    draft.cedula = form.cedula.value.trim();
    draft.conduce = form.conduce.value.trim();
    draft.tipoCamion = form.tipoCamion.value.trim();
    draft.comentarios = form.comentarios.value.trim();
    draft.chofer = nombrePropio(draft.chofer);
    recordarChofer(draft.chofer, draft.compania, draft.cedula);
    var elegido = choferes.filter(function (c) { return fold(c.nombre) === fold(draft.chofer); });
    if (elegido.length === 1) draft.chofer = elegido[0].nombre;
    tomarChofer2(form);
    if (draft.compartido && !draft.chofer2) {
      say('Escribe el nombre del 2.º conductor del viaje compartido.');
      render();
      return;
    }
    var cargas = (draft.cargas || []).filter(function (c) { return c.idc && c.facturas.length; });
    var vacia = (draft.cargas || []).filter(function (c) { return c.idc && !c.facturas.length; })[0];
    if (vacia) {
      say('Al ' + vacia.idc + ' le falta al menos una factura.');
      render();
      return;
    }
    if (!cargas.length || !draft.validador || !draft.chofer || !draft.compania || !draft.cedula || !draft.conduce || !draft.tipoCamion) {
      say('Agrega al menos un IDC con facturas, y completa el validador, el chofer, la compañía, la cédula, el conduce y el tipo de camión.');
      render();
      return;
    }
    var duplicada = false;
    cargas.forEach(function (c) {
      c.facturas.forEach(function (f) {
        if (facturaOcupada(f)) duplicada = true;
      });
    });
    if (duplicada) {
      say('Esta factura ya ha sido registrada.');
      render();
      return;
    }
    view.despSucio = true;
    view.monitorSucio = true;
    var user = currentUser();
    var choferRuta = draft.chofer;
    var momento = ahoraLocal();
    var rutaActual = {
      chofer: draft.chofer,
      compania: draft.compania,
      cedula: draft.cedula,
      validador: draft.validador,
      conduce: draft.conduce,
      tipoCamion: draft.tipoCamion,
      comentarios: draft.comentarios,
      compartido: !!draft.compartido,
      chofer2: draft.compartido ? draft.chofer2 : ''
    };
    cargas.forEach(function (carga) {
      var idc = carga.idc;
      var prev = (state.despachos || []).filter(function (d) { return !d.deleted && normIdc(d.idc) === idc; })[0];
      var facturas = carga.facturas.slice();
      var nuevasDeCarga = {};
      carga.facturas.forEach(function (f) { nuevasDeCarga[f] = true; });
      if (prev) {
        fijarRutaEnFacturas(prev);
        facturasDe(prev).forEach(function (f) {
          if (facturas.indexOf(f) < 0) facturas.push(f);
        });
        prev.facturas = facturas.map(function (numero) {
          if (nuevasDeCarga[numero] && !itemFacturaDespacho(prev, numero)) {
            return facturaGuardada(prev, numero, momento, user ? user.username : '', rutaActual);
          }
          return facturaGuardada(prev, numero, momento, user ? user.username : '');
        });
        prev.validador = draft.validador;
        prev.chofer = draft.chofer;
        prev.compania = draft.compania;
        prev.cedula = draft.cedula;
        prev.conduce = draft.conduce;
        prev.tipoCamion = draft.tipoCamion;
        prev.comentarios = draft.comentarios;
        prev.compartido = !!draft.compartido;
        prev.chofer2 = draft.compartido ? draft.chofer2 : '';
        prev.estado = estado;
        prev.fecha = prev.fecha || momento.fecha;
        prev.hora = prev.hora || momento.hora;
        prev.updatedAt = nowIso();
        if (!prev.usuario) prev.usuario = user ? user.username : '';
      } else {
        state.despachos.push({
          id: uid('d'),
          idc: idc,
          facturas: facturas.map(function (numero) {
            return {
              numero: numero,
              fecha: momento.fecha,
              hora: momento.hora,
              usuario: user ? user.username : '',
              chofer: draft.chofer,
              compania: draft.compania,
              cedula: draft.cedula,
              validador: draft.validador,
              conduce: draft.conduce,
              tipoCamion: draft.tipoCamion,
              comentarios: draft.comentarios,
              compartido: !!draft.compartido,
              chofer2: draft.compartido ? draft.chofer2 : ''
            };
          }),
          validador: draft.validador,
          chofer: draft.chofer,
          compartido: !!draft.compartido,
          chofer2: draft.compartido ? draft.chofer2 : '',
          compania: draft.compania,
          cedula: draft.cedula,
          conduce: draft.conduce,
          tipoCamion: draft.tipoCamion,
          comentarios: draft.comentarios,
          estado: estado,
          fecha: momento.fecha,
          hora: momento.hora,
          usuario: user ? user.username : '',
          at: nowIso(),
          updatedAt: nowIso()
        });
      }
      audit('despacho', idc + ' ' + estado + ' · ' + draft.validador + ' · ' + facturas.join(', '));
    });
    draft.cargas = [];
    draft.idcActivo = '';
    vaciarCaptura();
    say(cargas.length === 1 ? 'Ruta ' + cargas[0].idc + ' despachada.' : cargas.length + ' IDC despachados con ' + choferRuta + '.', true);
    view.verHistorial = true;
    cargas.forEach(function (carga) {
      var guardado = (state.despachos || []).filter(function (d) {
        return !d.deleted && normIdc(d.idc) === carga.idc;
      })[0];
      if (guardado) publicarOperacion('despachos', guardado);
    });
    commit();
  }

  function guardarRecibo(form) {
    draft.idc = form.idc ? form.idc.value.trim() : draft.idc;
    draft.chofer = nombrePropio(form.chofer ? form.chofer.value.trim() : draft.chofer);
    draft.compania = form.compania ? form.compania.value.trim() : draft.compania;
    draft.cedula = form.cedula ? form.cedula.value.trim() : draft.cedula;
    tomarChofer2(form);
    if (!draft.facturas.length) {
      say('Escanea al menos una factura.');
      render();
      return;
    }
    if (draft.compartido && !draft.chofer2) {
      say('Escribe el nombre del 2.º conductor del viaje compartido.');
      render();
      return;
    }
    if (draft.facturas.some(function (f) { return !idcDeRecibo(f); }) || !draft.chofer || !draft.compania || !draft.cedula) {
      say('Completa el IDC, el chofer, la compañía y la cédula para recibir.');
      render();
      return;
    }
    draft.idc = idcListo(draft.idc);
    recordarChofer(draft.chofer, draft.compania, draft.cedula);
    var duplicada = draft.facturas.some(facturaOcupada);
    if (duplicada) {
      say('Esta factura ya ha sido registrada.');
      render();
      return;
    }
    view.recSucio = true;
    view.monitorSucio = true;
    var user = currentUser();
    var momento = ahoraLocal();
    var reemplazadas = {};
    draft.facturas.forEach(function (factura) {
      recibosIncompletosDe(factura).forEach(function (previo) {
        previo.deleted = true;
        previo.updatedAt = nowIso();
        encolar(PATH + '/dias/' + diaDeRegistro(previo) + '/recibos/' + previo.id, null);
        reemplazadas[factura] = (reemplazadas[factura] || []).concat(previo.id);
      });
    });
    var grupos = gruposRecibo(draft.facturas, draft.idc);
    view.ultimaRecepcion = {
      cargas: grupos,
      chofer: draft.chofer,
      compartido: !!draft.compartido,
      chofer2: draft.compartido ? draft.chofer2 : '',
      compania: draft.compania,
      cedula: draft.cedula,
      fecha: momento.fecha,
      hora: momento.hora,
      usuario: user ? user.username : '',
      facturas: draft.facturas.slice()
    };
    var idcsRecibo = {};
    draft.facturas.forEach(function (factura) { idcsRecibo[factura] = idcDeRecibo(factura); });
    draft.facturas.forEach(function (factura) {
      var recibo = {
        id: uid('r'),
        idc: normIdc(idcsRecibo[factura]),
        factura: factura,
        chofer: draft.chofer,
        compartido: !!draft.compartido,
        chofer2: draft.compartido ? draft.chofer2 : '',
        compania: draft.compania,
        cedula: draft.cedula,
        fecha: momento.fecha,
        hora: momento.hora,
        usuario: user ? user.username : '',
        at: nowIso(),
        updatedAt: nowIso()
      };
      if (reemplazadas[factura]) recibo.reemplaza = reemplazadas[factura];
      state.recibos.push(recibo);
      publicarOperacion('recibos', recibo);
    });
    audit('recibo', grupos.map(function (g) { return normIdc(g.idc); }).join(' + ') + ' · ' + draft.chofer + ' · ' + draft.facturas.join(', '));
    var guardadas = draft.facturas.slice();
    vaciarCaptura();
    view.recienRecibo = {};
    guardadas.forEach(function (factura) { view.recienRecibo[factura] = true; });
    say(guardadas.length === 1
      ? 'Factura ' + guardadas[0] + ' recibida y guardada.'
      : guardadas.length + ' facturas recibidas y guardadas' + (grupos.length > 1 ? ' de ' + grupos.length + ' IDC en un solo registro' : '') + ': ' + guardadas.join(', ') + '.', true);
    view.verHistorial = true;
    commit();
  }

  function headerKey(h) {
    return String(h || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function pick(row, names) {
    var keys = Object.keys(row || {});
    var i;
    for (i = 0; i < keys.length; i++) {
      var key = headerKey(keys[i]);
      if (names.indexOf(key) >= 0) return row[keys[i]];
    }
    return '';
  }

  function esLiquidada(value) {
    var v = headerKey(value);
    return v === 'si' || v === 's' || v === '1' || v === 'true' || v === 'x' || v === 'liquidada' || v === 'liquidado';
  }

  function leerExcel(file) {
    return file.arrayBuffer().then(function (buf) {
      if (!global.XLSX) throw new Error('No se pudo leer Excel.');
      var wb = global.XLSX.read(buf, { type: 'array', cellDates: true });
      var sheet = wb.Sheets[wb.SheetNames[0]];
      var rows = global.XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
      var validas = [];
      var errores = [];
      var vistas = {};
      rows.forEach(function (row, idx) {
        var factura = normFactura(pick(row, ['factura', 'numero de factura', 'no factura', 'n factura', 'numero factura']));
        if (!factura) {
          errores.push('Fila ' + (idx + 2) + ' sin número de factura.');
          return;
        }
        if (vistas[factura]) errores.push('Factura ' + factura + ' repetida. Se queda la última.');
        vistas[factura] = true;
        validas.push({
          id: 'f_' + factura,
          factura: factura,
          almacen: String(pick(row, ['almacen']) || '').trim(),
          creadoPor: String(pick(row, ['creado por']) || '').trim(),
          fecha: fechaTexto(pick(row, ['fecha'])),
          ordenVenta: String(pick(row, ['orden de venta']) || '').trim(),
          updatedAt: nowIso()
        });
      });
      var orden = [];
      var last = {};
      validas.forEach(function (f) {
        if (!last[f.factura]) orden.push(f.factura);
        last[f.factura] = f;
      });
      var unicas = orden.map(function (k) { return last[k]; });
      return { validas: unicas, errores: errores, archivo: file.name };
    });
  }

  function tipoCamionDe(valor) {
    var t = fold(valor);
    var i;
    for (i = 0; i < CAMIONES.length; i++) {
      if (fold(CAMIONES[i]) === t) return CAMIONES[i];
    }
    return '';
  }

  function matrizExcel(file) {
    return file.arrayBuffer().then(function (buf) {
      if (!global.XLSX) throw new Error('No se pudo leer Excel.');
      var wb = global.XLSX.read(buf, { type: 'array' });
      var sheet = wb.Sheets[wb.SheetNames[0]];
      return global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
    });
  }

  function fechaTexto(valor) {
    if (valor instanceof Date && !isNaN(valor.getTime())) {
      var dia = valor.getUTCDate();
      var mes = valor.getUTCMonth() + 1;
      return (dia < 10 ? '0' : '') + dia + '/' + (mes < 10 ? '0' : '') + mes + '/' + valor.getUTCFullYear();
    }
    var s = String(valor || '').trim();
    var serial = Number(s);
    if (s && /^\d+(\.\d+)?$/.test(s) && serial > 20000 && serial < 80000) {
      var utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      var dia2 = utc.getUTCDate();
      var mes2 = utc.getUTCMonth() + 1;
      return (dia2 < 10 ? '0' : '') + dia2 + '/' + (mes2 < 10 ? '0' : '') + mes2 + '/' + utc.getUTCFullYear();
    }
    return s;
  }

  function horaTexto(valor) {
    if (valor instanceof Date && !isNaN(valor.getTime())) {
      var h = valor.getHours();
      var m = valor.getMinutes();
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    }
    var s = String(valor || '').trim();
    var serial = Number(s);
    if (s && /^\d+(\.\d+)?$/.test(s) && serial >= 0 && serial < 1) {
      var mins = Math.round(serial * 24 * 60);
      var hh = Math.floor(mins / 60) % 24;
      var mm = mins % 60;
      return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    }
    return s;
  }

  function filaVacia(celdas) {
    return !(celdas || []).some(function (c) { return String(c || '').trim(); });
  }

  function facturaYaDespachada(factura) {
    return (state.despachos || []).some(function (d) {
      return !d.deleted && facturasDe(d).indexOf(factura) >= 0;
    });
  }

  function importarHistoricoDespacho(filas) {
    var grupos = {};
    var orden = [];
    var errores = [];
    var repetidas = 0;
    var nuevas = 0;
    var cargados = { IDC: 0, Factura: 0, Validador: 0, Chofer: 0, 'Compañía': 0, 'Cédula': 0, Conduce: 0, 'Tipo de camión': 0, Comentarios: 0, Fecha: 0, Hora: 0 };
    filas.forEach(function (celdas, idx) {
      if (filaVacia(celdas)) return;
      var titulo = headerKey(celdas[0]);
      if (idx === 0 && (titulo === 'idc' || titulo === 'id de carga' || titulo === 'factura' || titulo === 'fecha')) return;
      var colA = String(celdas[0] || '').trim();
      var idc = pareceIdc(colA);
      var factura = normFactura(celdas[1]);
      var desde = 2;
      if (!factura) {
        if (idc) return;
        factura = normFactura(colA);
        desde = 1;
      }
      if (!factura) return;
      var validador = String(celdas[desde] || '').trim();
      var chofer = String(celdas[desde + 1] || '').trim();
      var compania = String(celdas[desde + 2] || '').trim();
      var cedula = String(celdas[desde + 3] || '').trim();
      var conduce = String(celdas[desde + 4] || '').trim();
      var tipoRaw = String(celdas[desde + 5] || '').trim();
      var tipo = tipoCamionDe(tipoRaw) || tipoRaw;
      var comentarios = String(celdas[desde + 6] || '').trim();
      var fecha = fechaTexto(celdas[desde + 7]);
      var hora = horaTexto(celdas[desde + 8]);
      var clave = idc || ('factura:' + factura);
      var ya = facturaYaDespachada(factura);
      var iGrupo;
      var claves = Object.keys(grupos);
      for (iGrupo = 0; iGrupo < claves.length; iGrupo++) {
        if (grupos[claves[iGrupo]].facturas.some(function (f) { return f.numero === factura; })) ya = true;
      }
      if (ya) {
        repetidas += 1;
        return;
      }
      if (!grupos[clave]) {
        grupos[clave] = {
          idc: idc,
          facturas: [],
          validador: validador,
          chofer: chofer,
          compania: compania,
          cedula: cedula,
          conduce: conduce,
          tipoCamion: tipo,
          comentarios: comentarios,
          fecha: fecha,
          hora: hora
        };
        orden.push(clave);
      } else {
        if (!grupos[clave].validador && validador) grupos[clave].validador = validador;
        if (!grupos[clave].chofer && chofer) grupos[clave].chofer = chofer;
        if (!grupos[clave].compania && compania) grupos[clave].compania = compania;
        if (!grupos[clave].cedula && cedula) grupos[clave].cedula = cedula;
        if (!grupos[clave].conduce && conduce) grupos[clave].conduce = conduce;
        if (!grupos[clave].tipoCamion && tipo) grupos[clave].tipoCamion = tipo;
        if (!grupos[clave].comentarios && comentarios) grupos[clave].comentarios = comentarios;
        if (!grupos[clave].fecha && fecha) grupos[clave].fecha = fecha;
        if (!grupos[clave].hora && hora) grupos[clave].hora = hora;
      }
      grupos[clave].facturas.push({
        numero: factura,
        fecha: fecha,
        hora: hora,
        chofer: chofer,
        compania: compania,
        cedula: cedula,
        validador: validador,
        conduce: conduce,
        tipoCamion: tipo,
        comentarios: comentarios
      });
      if (idc) cargados.IDC += 1;
      cargados.Factura += 1;
      if (validador) cargados.Validador += 1;
      if (chofer) cargados.Chofer += 1;
      if (compania) cargados['Compañía'] += 1;
      if (cedula) cargados['Cédula'] += 1;
      if (conduce) cargados.Conduce += 1;
      if (tipo) cargados['Tipo de camión'] += 1;
      if (comentarios) cargados.Comentarios += 1;
      if (fecha) cargados.Fecha += 1;
      if (hora) cargados.Hora += 1;
      nuevas += 1;
    });
    var actor = currentUser();
    var ahora = nowIso();
    orden.forEach(function (idc) {
      var g = grupos[idc];
      var prev = (state.despachos || []).filter(function (d) { return !d.deleted && normIdc(d.idc) === idc; })[0];
      if (prev) {
        fijarRutaEnFacturas(prev);
        var todas = (prev.facturas || []).map(function (f) {
          if (typeof f === 'string') return { numero: normFactura(f), fecha: '', hora: '', usuario: '' };
          return {
            numero: normFactura(f.numero),
            fecha: f.fecha || '',
            hora: f.hora || '',
            usuario: f.usuario || '',
            chofer: f.chofer || '',
            compania: f.compania || '',
            cedula: f.cedula || '',
            validador: f.validador || '',
            conduce: f.conduce || '',
            tipoCamion: f.tipoCamion || '',
            comentarios: f.comentarios || '',
            comentario: f.comentario || '',
            retorno: !!f.retorno
          };
        }).filter(function (f) { return f.numero; });
        g.facturas.forEach(function (f) {
          if (!todas.some(function (x) { return x.numero === f.numero; })) todas.push(f);
        });
        prev.facturas = todas;
        if (g.fecha) prev.fecha = g.fecha;
        if (g.hora) prev.hora = g.hora;
        if (g.validador) prev.validador = g.validador;
        if (g.chofer) prev.chofer = g.chofer;
        if (g.compania) prev.compania = g.compania;
        if (g.cedula) prev.cedula = g.cedula;
        if (g.conduce) prev.conduce = g.conduce;
        if (g.tipoCamion) prev.tipoCamion = g.tipoCamion;
        if (g.comentarios) prev.comentarios = g.comentarios;
        prev.estado = 'despachado';
        prev.updatedAt = ahora;
        if (!prev.usuario) prev.usuario = actor ? actor.username : '';
      } else {
        state.despachos.push({
          id: uid('d'),
          idc: g.idc,
          facturas: g.facturas,
          fecha: g.fecha,
          hora: g.hora,
          validador: g.validador,
          chofer: g.chofer,
          compania: g.compania,
          cedula: g.cedula,
          conduce: g.conduce,
          tipoCamion: g.tipoCamion,
          comentarios: g.comentarios,
          estado: 'despachado',
          usuario: actor ? actor.username : '',
          at: ahora,
          updatedAt: ahora
        });
      }
    });
    if (nuevas) {
      view.despSucio = true;
      view.monitorSucio = true;
      (state.despachos || []).forEach(function (d) {
        if (d && d.updatedAt === ahora) publicarOperacion('despachos', d);
      });
    }
    var rutas = orden.filter(function (clave) { return grupos[clave] && grupos[clave].idc; }).length;
    return { nuevas: nuevas, repetidas: repetidas, errores: errores, rutas: rutas, cargados: cargados };
  }

  function importarHistoricoRecibo(filas) {
    var errores = [];
    var repetidas = 0;
    var nuevas = 0;
    var cargados = { Factura: 0, IDC: 0, Chofer: 0, 'Compañía': 0, 'Cédula': 0, Fecha: 0, Hora: 0 };
    var actor = currentUser();
    var ahora = nowIso();
    filas.forEach(function (celdas, idx) {
      if (filaVacia(celdas)) return;
      if (idx === 0 && headerKey(celdas[0]) === 'factura') return;
      var factura = normFactura(celdas[0]);
      var ruta = factura ? rutaDeFactura(factura) : { idc: '', chofer: '', compania: '', cedula: '' };
      var idc = idcListo(celdas[1]) || (ruta.idc ? normIdc(ruta.idc) : '');
      var chofer = String(celdas[2] || '').trim() || ruta.chofer || '';
      var compania = String(celdas[3] || '').trim() || ruta.compania || '';
      var cedula = String(celdas[4] || '').trim() || ruta.cedula || '';
      var fecha = fechaTexto(celdas[5]);
      var hora = horaTexto(celdas[6]);
      if (!factura) return;
      if (facturaRecibida(factura)) {
        repetidas += 1;
        return;
      }
      var reciboHist = {
        id: uid('r'),
        idc: idc,
        factura: factura,
        chofer: chofer,
        compania: compania,
        cedula: cedula,
        fecha: fecha,
        hora: hora,
        usuario: actor ? actor.username : '',
        at: ahora,
        updatedAt: ahora
      };
      state.recibos.push(reciboHist);
      publicarOperacion('recibos', reciboHist);
      cargados.Factura += 1;
      if (idc) cargados.IDC += 1;
      if (chofer) cargados.Chofer += 1;
      if (compania) cargados['Compañía'] += 1;
      if (cedula) cargados['Cédula'] += 1;
      if (fecha) cargados.Fecha += 1;
      if (hora) cargados.Hora += 1;
      nuevas += 1;
    });
    if (nuevas) {
      view.recSucio = true;
      view.monitorSucio = true;
    }
    return { nuevas: nuevas, repetidas: repetidas, errores: errores, rutas: nuevas, cargados: cargados };
  }

  function resumenHistorico(puesto, res) {
    var nombres = puesto === 'recibidor'
      ? ['Factura', 'IDC', 'Chofer', 'Compañía', 'Cédula', 'Fecha', 'Hora']
      : ['IDC', 'Factura', 'Validador', 'Chofer', 'Compañía', 'Cédula', 'Conduce', 'Tipo de camión', 'Comentarios', 'Fecha', 'Hora'];
    var partes = ['Rutas: ' + (res.rutas || 0)];
    nombres.forEach(function (nombre) {
      partes.push(nombre + ': ' + ((res.cargados && res.cargados[nombre]) || 0));
    });
    return 'Archivo recibido. ' + partes.join('. ') + '.';
  }

  function onSubmit(ev) {
    var form = ev.target;
    if (!form || !form.getAttribute) return;
    var kind = form.getAttribute('data-form');
    if (!kind) return;
    ev.preventDefault();
    if (kind === 'login') {
      var un = form.username.value.trim().toLowerCase();
      var pass = hashPass(form.password.value);
      var user = (state.users || []).filter(function (u) {
        var mismo = String(u.username || '').toLowerCase() === un && u.activo !== false && u.passwordHash === pass;
        return mismo && puedeEntrar(u, view.role);
      })[0];
      if (!user) {
        say('Usuario o contraseña no coinciden con este acceso.');
        render();
        return;
      }
      setSession(user, view.role);
      view.screen = 'app';
      say('', true);
      render();
      pullCloud();
      return;
    }
    if (kind === 'despacho') {
      if (form.idc && idcListo(form.idc.value)) agruparIdcs(form.idc.value);
      if (form.scan && form.scan.value) agruparDespacho(form.scan.value);
      guardarDespacho(form, 'despachado');
      return;
    }
    if (kind === 'recibo') {
      if (form.scan && form.scan.value) agruparRecibo(form.scan.value);
      guardarRecibo(form);
      return;
    }
    if (kind === 'nota') {
      if (form.factura && form.factura.value) agruparNotas(form.factura.value);
      var grupo = draft.facturas.slice();
      var comentario = form.comentario.value.trim();
      var choferNota = nombrePropio(form.chofer.value);
      if (!grupo.length) {
        say('Escanea al menos una factura.');
        render();
        return;
      }
      if (!choferNota) {
        say('Escribe el nombre del chofer.');
        render();
        return;
      }
      if (!comentario) {
        say('Escribe las observaciones de la nota.');
        render();
        return;
      }
      var actor = currentUser();
      var marcaNota = nowIso();
      var momentoNota = ahoraLocal();
      var archivadas = 0;
      var registradasAhora = [];
      grupo.forEach(function (factura) {
        if (notaDeFactura(factura)) return;
        var rutaNota = rutaDeFactura(factura);
        var nota = {
          id: uid('n'),
          factura: factura,
          idc: rutaNota.idc ? normIdc(rutaNota.idc) : '',
          chofer: choferNota,
          compania: rutaNota.compania || draft.compania || '',
          cedula: rutaNota.cedula || draft.cedula || '',
          comentario: comentario,
          fecha: momentoNota.fecha,
          hora: momentoNota.hora,
          usuario: actor ? actor.username : '',
          at: marcaNota,
          updatedAt: marcaNota
        };
        state.notas.push(nota);
        publicarOperacion('notas', nota);
        registradasAhora.push(factura);
        archivadas += 1;
      });
      if (!archivadas) {
        say('Estas facturas ya estaban registradas.');
        render();
        return;
      }
      view.ultimaNota = registradasAhora;
      audit('nota', archivadas + ' facturas · ' + choferNota);
      view.monitorSucio = true;
      view.notSucio = true;
      view.verHistorial = true;
      vaciarCaptura();
      say('Se archivaron ' + archivadas + ' facturas.', true);
      commit();
      return;
    }
    if (kind === 'historico' || kind === 'excel') {
      if (!esJefe()) {
        say('Solo el administrador y el supervisor pueden cargar o borrar archivos.');
        render();
        return;
      }
    }
    if (kind === 'historico') {
      var historico = form.archivo.files && form.archivo.files[0];
      var puesto = form.getAttribute('data-puesto');
      if (!historico) return;
      matrizExcel(historico).then(function (filas) {
        var res = puesto === 'recibidor' ? importarHistoricoRecibo(filas) : importarHistoricoDespacho(filas);
        var texto = resumenHistorico(puesto, res);
        if (res.repetidas) texto += ' ' + res.repetidas + ' ya estaban registradas.';
        say(texto, true);
        if (res.nuevas) audit('historico', (puesto || '') + ' · ' + historico.name + ' · ' + res.nuevas);
        if (res.nuevas) commit();
        else render();
      }).catch(function () {
        say('No se pudo leer el Excel.');
        render();
      });
      return;
    }
    if (kind === 'excel') {
      var file = form.archivo.files && form.archivo.files[0];
      if (!file) return;
      leerExcel(file).then(function (preview) {
        if (!preview.validas.length) {
          view.preview = preview;
          say('El archivo no trae facturas reconocibles.');
          render();
          return;
        }
        aplicarFacturacion(preview.validas, preview.archivo);
        var extra = preview.errores.length ? ' ' + preview.errores.slice(0, 3).join(' ') : '';
        say('Facturación cargada. ' + preview.validas.length + ' factura(s). El historial de despacho y recepción se mantiene.' + extra, !preview.errores.length);
        commit();
      }).catch(function () {
        say('No se pudo leer el archivo.');
        render();
      });
      return;
    }
    if (kind === 'usuario') {
      var nuevo = form.username.value.trim();
      var rolNuevo = form.role.value;
      var existe = (state.users || []).some(function (u) {
        return String(u.username || '').toLowerCase() === nuevo.toLowerCase() && u.role === rolNuevo;
      });
      if (existe) {
        say('Ese usuario ya tiene el acceso de ' + (ROLES[rolNuevo] || rolNuevo) + '. Usa Nueva clave si vas a cambiar la contraseña.');
        render();
        return;
      }
      ensuciar('users');
      state.users.push({
        id: uid('u'),
        name: form.name.value.trim(),
        username: nuevo,
        role: form.role.value,
        clave: form.password.value,
        passwordHash: hashPass(form.password.value),
        activo: true,
        at: nowIso(),
        updatedAt: nowIso()
      });
      audit('usuario', 'Alta ' + nuevo + ' ' + rolNuevo);
      say('Usuario ' + nuevo + ' creado.', true);
      commit();
    }
  }

  function imprimirConstancia() {
    var campo = function (id, respaldo) {
      var el = global.document.getElementById(id);
      var texto = el ? String(el.value || '').trim() : '';
      return texto || respaldo || '';
    };
    var cargas = (draft.cargas || []).filter(function (c) { return c && c.idc; }).map(function (c) {
      return { idc: c.idc, facturas: (c.facturas || []).slice() };
    });
    var chofer = nombrePropio(campo('liqChofer', draft.chofer));
    var compania = campo('liqCompania', draft.compania);
    var cedula = campo('liqCedula', draft.cedula);
    var recibo = esRecibidor();
    var ultima = null;
    var viajeCompartido = !!draft.compartido;
    var conductor2 = viajeCompartido ? nombrePropio(campo('liqChofer2', draft.chofer2)) : '';
    if (recibo) {
      var idcRecibo = normIdc(campo('liqIdc', draft.idc));
      var factsRecibo = (draft.facturas || []).slice();
      if (!factsRecibo.length && view.ultimaRecepcion) {
        ultima = view.ultimaRecepcion;
        factsRecibo = (ultima.facturas || []).slice();
        chofer = nombrePropio(ultima.chofer);
        compania = ultima.compania;
        cedula = ultima.cedula;
        viajeCompartido = !!ultima.compartido;
        conductor2 = viajeCompartido ? nombrePropio(ultima.chofer2) : '';
        cargas = (ultima.cargas || []).map(function (g) { return { idc: g.idc, facturas: g.facturas.slice() }; });
      } else {
        cargas = gruposRecibo(factsRecibo, idcListo(idcRecibo)).map(function (g) { return { idc: g.idc || 'IDC sin definir', facturas: g.facturas }; });
      }
    }
    var validador = campo('liqValidador', draft.validador);
    var conduce = campo('liqConduce', draft.conduce);
    var tipo = campo('liqTipoCamion', draft.tipoCamion);
    var comentarios = campo('liqComentarios', draft.comentarios);
    var facturas = cargas.reduce(function (n, c) { return n + c.facturas.length; }, 0);
    if (recibo && (!chofer || !facturas)) {
      say('Escanea al menos una factura para imprimir la constancia.');
      pintarFacturas();
      return;
    }
    if (!recibo && (!chofer || !cargas.length)) {
      say('Registra el chofer y al menos un IDC para imprimir la constancia.');
      pintarFacturas();
      return;
    }
    var momento = ultima ? { fecha: ultima.fecha, hora: ultima.hora } : ahoraLocal();
    var actor = currentUser();
    var despRows = filasDespacho();
    var nombreActor = actor ? (actor.name || actor.username || '') : '';
    var anchoRec = '<colgroup><col><col><col><col><col><col></colgroup>';
    var filas = cargas.map(function (c) {
      var titulo = '<div class="idc"><span>' + esc(c.idc) + '</span><span>' + c.facturas.length + (c.facturas.length === 1 ? ' factura' : ' facturas') + '</span></div>';
      var detalle = c.facturas.map(function (f, i) {
        var d = despRows.filter(function (r) { return r.factura === f; })[0];
        if (!d && !recibo) d = { fecha: momento.fecha, hora: momento.hora, usuario: nombreActor, conduce: conduce };
        if (!d) return '<tr><td class="c">' + (i + 1) + '</td><td class="n">' + esc(f) + '</td><td colspan="4" class="mut">Despacho aún no registrado</td></tr>';
        return '<tr><td class="c">' + (i + 1) + '</td>' +
          '<td class="n">' + esc(f) + '</td>' +
          '<td class="n">' + esc(d.fecha) + '</td>' +
          '<td class="n">' + esc(d.hora) + '</td>' +
          '<td>' + esc(d.usuario) + '</td>' +
          '<td class="n">' + esc(d.conduce) + '</td></tr>';
      }).join('');
      return '<section>' + titulo + '<table class="t-rec">' + anchoRec +
        '<thead><tr><th class="c">#</th><th>Factura</th><th>Desp. fecha</th><th>Hora</th><th>Despachador</th><th>Conduce</th></tr></thead><tbody>' +
        (detalle || '<tr><td colspan="6" class="mut">Sin facturas</td></tr>') + '</tbody></table></section>';
    }).join('');
    var linea = function (rotulo, valor) {
      return '<p class="linea"><b>' + rotulo + ':</b> ' + (esc(valor) || '—') + '</p>';
    };
    var datos = recibo
      ? '<p class="linea"><b>Chofer:</b> ' + (esc(chofer) || '—') + ' &nbsp;·&nbsp; <b>Compañía:</b> ' + (esc(compania) || '—') + ' &nbsp;·&nbsp; <b>Cédula:</b> ' + (esc(cedula) || '—') + '</p>' +
        linea('Viaje compartido', viajeCompartido ? 'Sí · Conductor 2: ' + (conductor2 || '—') : 'No') +
        linea('Cantidad', cargas.length + ' IDC · ' + facturas + (facturas === 1 ? ' factura' : ' facturas'))
      : '<p class="linea"><b>Chofer:</b> ' + (esc(chofer) || '—') + ' &nbsp;·&nbsp; <b>Compañía:</b> ' + (esc(compania) || '—') + ' &nbsp;·&nbsp; <b>Cédula:</b> ' + (esc(cedula) || '—') + '</p>' +
        linea('Viaje compartido', viajeCompartido ? 'Sí · Conductor 2: ' + (conductor2 || '—') : 'No') +
        '<p class="linea"><b>Validador:</b> ' + (esc(validador) || '—') + ' &nbsp;·&nbsp; <b>Conduce:</b> ' + (esc(conduce) || '—') + ' &nbsp;·&nbsp; <b>Tipo de camión:</b> ' + (esc(tipo) || '—') + '</p>' +
        (comentarios ? linea('Comentarios', comentarios) : '') +
        linea('Cantidad', cargas.length + ' IDC · ' + facturas + (facturas === 1 ? ' factura' : ' facturas'));
    var baseCss = String(global.location.href || '').replace(/[^/]*$/, '');
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Constancia ' + esc(chofer) + '</title><link rel="stylesheet" href="' + esc(baseCss) + 'css/liquidacion-constancia.css?v=3"></head><body>' +
      '<p class="marca">Almacén Central 001</p><h1>' + (recibo ? 'Constancia de recepción' : 'Constancia de despacho') + '</h1>' +
      '<p class="linea">' + (ultima ? 'Recepción registrada' : (recibo ? 'Acuse de recepción' : 'Acuse de despacho')) + ' · ' + esc(momento.fecha) + ' ' + esc(momento.hora) + '</p>' +
      datos +
      filas +
      '<div class="firmas"><div>' + (recibo ? 'Recibidor' : 'Despachador') + (actor ? ' · ' + esc(actor.name || actor.username) : '') + '</div><div>Chofer · ' + esc(chofer) + '</div>' + (viajeCompartido ? '<div>Conductor 2 · ' + esc(conductor2) + '</div>' : '') + '</div>' +
      '<p class="pie">Conserve este juego de acuse junto a la ruta.</p></body></html>';
    var ventana = global.open('', 'constancia-despacho');
    if (!ventana) {
      say('Permite las ventanas emergentes para imprimir la constancia.');
      pintarFacturas();
      return;
    }
    escribirEImprimir(ventana, html);
  }

  // La hoja de estilos externa debe cargar antes de imprimir (la política CSP no permite estilos en línea).
  function escribirEImprimir(ventana, html) {
    var hecho = false;
    function imprimir() {
      if (hecho) return;
      hecho = true;
      try { ventana.focus(); ventana.print(); } catch (e) { /* ventana cerrada */ }
    }
    ventana.document.open();
    ventana.addEventListener('load', function () { global.setTimeout(imprimir, 100); });
    ventana.document.write(html);
    ventana.document.close();
    global.setTimeout(imprimir, 2500);
  }

  function lineaConstancia(rotulo, valor) {
    return '<p class="linea"><b>' + rotulo + ':</b> ' + (esc(valor) || '—') + '</p>';
  }

  function unicosDe(filas, clave) {
    var visto = {};
    var salida = [];
    filas.forEach(function (r) {
      var v = String(r[clave] || '').trim();
      if (v && !visto[v]) {
        visto[v] = true;
        salida.push(v);
      }
    });
    return salida;
  }

  // Constancia impresa de una lista de registros (despacho, recepción o nota de crédito) en el formato
  // de la Opción 2: cada IDC con título grande y su tabla numerada.
  // opciones: { tipo, filas, quien, rango, busqueda, titulo, acuse }
  function imprimirRegistros(op) {
    var tipo = op.tipo;
    var filas = op.filas;
    var momento = ahoraLocal();
    var actor = currentUser();
    var nombreActor = actor ? (actor.name || actor.username || '') : '';
    var hayComentarios = tipo === 'despacho' && filas.some(function (f) { return String(f.comentarios || '').trim(); });
    var columnas;
    var clase;
    if (tipo === 'nota') {
      columnas = ['#', 'Factura', 'Fecha', 'Hora', 'Registrado por', 'Observaciones'];
      clase = 't-h2-nota';
    } else if (tipo === 'recibo') {
      columnas = ['#', 'Factura', 'Fecha', 'Hora', 'Recibidor'];
      clase = 't-h2-rec';
    } else {
      columnas = ['#', 'Factura', 'Fecha', 'Hora', 'Despachador', 'Validador', 'Conduce', 'Camión'];
      clase = 't-h2-desp';
      if (hayComentarios) {
        columnas.push('Comentarios');
        clase += ' t-h2-desp-c';
      }
    }
    var grupos = [];
    var porIdc = {};
    filas.forEach(function (f) {
      var clave = f.idc || '';
      if (!porIdc[clave]) {
        porIdc[clave] = { idc: clave || 'IDC sin definir', filas: [] };
        grupos.push(porIdc[clave]);
      }
      porIdc[clave].filas.push(f);
    });
    var secciones = grupos.map(function (g) {
      var titulo = '<div class="idc"><span>' + esc(g.idc) + '</span><span>' + g.filas.length + (g.filas.length === 1 ? ' factura' : ' facturas') + '</span></div>';
      var choferes = unicosDe(g.filas, 'chofer').join(' / ');
      var companias = unicosDe(g.filas, 'compania').join(' / ');
      var cedulas = unicosDe(g.filas, 'cedula').join(' / ');
      var info = '<p class="linea"><b>Chofer:</b> ' + (esc(choferes) || '—') + ' &nbsp;·&nbsp; <b>Compañía:</b> ' + (esc(companias) || '—') + ' &nbsp;·&nbsp; <b>Cédula:</b> ' + (esc(cedulas) || '—') + '</p>';
      if (tipo !== 'nota') {
        var comp = g.filas.filter(function (f) { return f.compartido; });
        info += lineaConstancia('Viaje compartido', comp.length ? 'Sí · Conductor 2: ' + (unicosDe(comp, 'chofer2').join(' / ') || '—') : 'No');
      }
      var cuerpo = g.filas.map(function (f, i) {
        var celdas = '<td class="c">' + (i + 1) + '</td>' +
          '<td class="n">' + esc(f.factura) + '</td>' +
          '<td class="n">' + esc(f.fecha) + '</td>' +
          '<td class="n">' + esc(f.hora) + '</td>' +
          '<td>' + esc(f.usuario) + '</td>';
        if (tipo === 'nota') celdas += '<td>' + esc(f.comentarios) + '</td>';
        else if (tipo === 'despacho') {
          celdas += '<td>' + esc(f.validador) + '</td><td class="n">' + esc(f.conduce) + '</td><td>' + esc(f.tipoCamion) + '</td>';
          if (hayComentarios) celdas += '<td>' + esc(f.comentarios) + '</td>';
        }
        return '<tr>' + celdas + '</tr>';
      }).join('');
      var cabeza = columnas.map(function (c, i) { return '<th' + (i === 0 ? ' class="c"' : '') + '>' + esc(c) + '</th>'; }).join('');
      var cols = columnas.map(function () { return '<col>'; }).join('');
      return '<section>' + titulo + info + '<table class="' + clase + '"><colgroup>' + cols + '</colgroup><thead><tr>' + cabeza + '</tr></thead><tbody>' + cuerpo + '</tbody></table></section>';
    }).join('');
    var rol = tipo === 'nota' ? 'Notas de crédito' : (tipo === 'recibo' ? 'Recibidor' : 'Despachador');
    var base = String(global.location.href || '').replace(/[^/]*$/, '');
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>' + esc(op.titulo) + '</title>' +
      '<link rel="stylesheet" href="' + esc(base) + 'css/liquidacion-constancia.css?v=3"></head><body>' +
      '<p class="marca">Almacén Central 001</p><h1>' + esc(op.titulo) + '</h1>' +
      '<p class="linea">' + esc(op.acuse || 'Registro impreso') + ' · ' + esc(momento.fecha) + ' ' + esc(momento.hora) + '</p>' +
      (op.quien ? lineaConstancia('Usuario de la lista', op.quien) : '') +
      (op.rango ? lineaConstancia('Rango', op.rango) : '') +
      (op.busqueda ? lineaConstancia('Búsqueda', op.busqueda) : '') +
      lineaConstancia('Cantidad', grupos.length + (grupos.length === 1 ? ' IDC' : ' IDC') + ' · ' + filas.length + (filas.length === 1 ? ' factura' : ' facturas')) +
      secciones +
      '<div class="firmas"><div>' + rol + (nombreActor ? ' · ' + esc(nombreActor) : '') + '</div><div>Recibido / supervisión</div></div>' +
      '<p class="pie">Conserve este registro como constancia de las facturas impresas.</p></body></html>';
    var ventana = global.open('', 'constancia-registro');
    if (!ventana) {
      say('Permite las ventanas emergentes para imprimir la constancia.');
      pintarFacturas();
      return;
    }
    escribirEImprimir(ventana, html);
  }

  function imprimirRegistroHistorial() {
    var tipo = view.soloNotas ? 'nota' : (view.soloRecibidas ? 'recibo' : 'despacho');
    var filas = (view.visibles || []).slice();
    if (tipo !== 'despacho') {
      filas = filas.filter(function (f) { return view.marcadas && view.marcadas[f.factura]; });
    }
    if (!filas.length) {
      say(tipo === 'nota' ? 'Selecciona las notas de crédito que quieres imprimir.' : (tipo === 'recibo' ? 'Selecciona las facturas recibidas que quieres imprimir.' : 'No hay facturas visibles para imprimir la constancia.'));
      pintarFacturas();
      return;
    }
    var desde = view.desde || '';
    var hasta = view.hasta || '';
    var quien = tipo === 'despacho' ? 'Ambos usuarios' : 'Todos los usuarios';
    if (view.filtroDespUsuario) {
      var hallado = filas.filter(function (f) {
        return fold(f.usuario) === fold(view.filtroDespUsuario) || fold(f.usuarioClave || '') === fold(view.filtroDespUsuario);
      })[0];
      quien = (hallado && hallado.usuario) || view.filtroDespUsuario;
    }
    var rango = '';
    if (desde && hasta) rango = fechaVisible(desde) + ' al ' + fechaVisible(hasta);
    else if (desde) rango = 'Desde ' + fechaVisible(desde);
    else if (hasta) rango = 'Hasta ' + fechaVisible(hasta);
    else if (view.historialCompleto) rango = 'Histórico completo';
    else rango = 'Historial vigente';
    imprimirRegistros({
      tipo: tipo,
      filas: filas,
      quien: quien,
      rango: rango,
      busqueda: view.q || '',
      titulo: tipo === 'nota' ? 'Constancia de notas de crédito' : (tipo === 'recibo' ? 'Constancia de facturas recibidas' : 'Constancia de facturas despachadas'),
      acuse: tipo === 'despacho' ? 'Registro de las facturas listadas según el filtro y el usuario' : 'Registro de las facturas seleccionadas'
    });
  }

  // Constancia de las notas de crédito en captura o, si no hay, de la última tanda registrada.
  function imprimirConstanciaNotas() {
    var lista = (draft.facturas || []).slice();
    var guardadas = !lista.length;
    if (guardadas) lista = (view.ultimaNota || []).slice();
    if (!lista.length) {
      say('Escanea al menos una factura o registra una nota para imprimir la constancia.');
      pintarFacturas();
      return;
    }
    var formChofer = global.document.getElementById('liqChofer');
    var formComentario = global.document.getElementById('liqComentario');
    var chofer = nombrePropio(formChofer ? formChofer.value : '') || nombrePropio(draft.chofer || '');
    var comentario = formComentario ? String(formComentario.value || '').trim() : '';
    var momento = ahoraLocal();
    var actor = currentUser();
    var registradas = {};
    filasNotas().forEach(function (r) { registradas[r.factura] = r; });
    var filas = lista.map(function (factura) {
      if (registradas[factura]) return registradas[factura];
      var ruta = rutaDeFactura(factura);
      return {
        factura: factura,
        idc: ruta.idc ? normIdc(ruta.idc) : '',
        chofer: chofer || nombrePropio(ruta.chofer || ''),
        compania: ruta.compania || draft.compania || '',
        cedula: ruta.cedula || draft.cedula || '',
        comentarios: comentario,
        fecha: momento.fecha,
        hora: momento.hora,
        usuario: actor ? (actor.name || actor.username) : ''
      };
    });
    imprimirRegistros({
      tipo: 'nota',
      filas: filas,
      titulo: 'Constancia de nota de crédito',
      acuse: guardadas ? 'Notas registradas' : 'Acuse de notas de crédito'
    });
  }

  function limpiarColaSv(key) {
    function queda(item) {
      if (!item) return false;
      if (item.path === PATH + '/sv/' + key) return false;
      if (item.patch && item.path === PATH + '/sv' && item.data && Object.prototype.hasOwnProperty.call(item.data, key)) return false;
      return true;
    }
    salida = salida.filter(queda);
    outbox = outbox.filter(queda);
    guardarOutbox();
  }

  function enfocarSv(factura) {
    view.svFoco = factura || '';
    if (!factura) return;
    var btn = global.document.querySelector('.liq-sv-btn[data-factura="' + factura + '"]');
    if (btn) focoSinMover(btn);
  }

  function guardarSv(factura, valor) {
    if (!puedeCotejar()) return;
    factura = normFactura(factura);
    if (!factura || (valor !== 'si' && valor !== 'no')) return;
    if (valorSv(factura) === valor) {
      borrarSv(factura);
      return;
    }
    var user = currentUser();
    var key = claveSv(factura);
    var rec = { factura: factura, v: valor, u: user ? user.username : '', updatedAt: nowIso() };
    if (!state.sv) state.sv = {};
    state.sv[key] = rec;
    view.svAbierta = '';
    view.svFoco = factura;
    view.monitorSucio = true;
    limpiarColaSv(key);
    encolar(PATH + '/sv/' + key, rec);
    pushCloud();
    aplicarFiltroMonitor();
    enfocarSv(factura);
  }

  function borrarSv(factura) {
    if (!puedeCotejar()) return;
    factura = normFactura(factura);
    if (!factura || !valorSv(factura)) return;
    var user = currentUser();
    var key = claveSv(factura);
    var marca = {};
    marca[key] = null;
    if (!state.sv) state.sv = {};
    state.sv[key] = { factura: factura, v: '', deleted: true, u: user ? user.username : '', updatedAt: nowIso() };
    view.svFoco = factura;
    view.monitorSucio = true;
    limpiarColaSv(key);
    encolar(PATH + '/sv', marca, true);
    pushCloud();
    aplicarFiltroMonitor();
    enfocarSv(factura);
  }

  function imprimirMonitorSv(soloMarcadas) {
    var filas = soloMarcadas ? facturasMarcadasVisibles() : (view.visibles || []).slice();
    if (!filas.length) {
      say(soloMarcadas ? 'Selecciona al menos una factura para imprimir.' : 'No hay facturas visibles para imprimir.');
      render();
      return;
    }
    var momento = ahoraLocal();
    var actor = currentUser();
    var cuerpo = filas.map(function (f, i) {
      return '<tr><td>' + (i + 1) + '</td><td>' + esc(f.almacen) + '</td><td>' + esc(f.creadoPor) + '</td><td>' + esc(f.fecha) + '</td><td>' + esc(f.factura) + '</td><td>' + esc(f.ordenVenta) + '</td><td>' +
        (f.despachado ? 'Sí' : 'No') + '</td><td>' + (f.recibido ? 'Sí' : 'No') + '</td><td>' + (f.nc ? 'Sí' : 'No') + '</td><td>' + esc(textoSv(f.sv)) + '</td><td>' + esc(f.estado) + '</td><td>' + esc(f.idc) + '</td></tr>';
    }).join('');
    var base = String(global.location.href || '').replace(/[^/]*$/, '');
    var html = '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Monitor de liquidación</title>' +
      '<link rel="stylesheet" href="' + esc(base) + 'css/liquidacion-print.css?v=4"></head><body>' +
      '<h1>Monitor de liquidación</h1>' +
      '<p>Supervisor de Despacho' + (actor ? ' · ' + esc(actor.name || actor.username) : '') + ' · ' + esc(momento.fecha) + ' ' + esc(momento.hora) + '</p>' +
      '<p>' + filas.length + (filas.length === 1 ? ' factura' : ' facturas') + (soloMarcadas ? ' seleccionadas' : ' del filtro actual') + '</p>' +
      '<table><thead><tr><th>#</th><th>Almacén</th><th>Creado por</th><th>Fecha</th><th>Factura</th><th>Orden de venta</th><th>Despachado</th><th>Recibido</th><th>NC</th><th>SV</th><th>Status</th><th>IDC</th></tr></thead><tbody>' +
      cuerpo + '</tbody></table></body></html>';
    var ventana = global.open('', 'monitor-sv');
    if (!ventana) {
      say('Permite las ventanas emergentes para imprimir el monitor.');
      render();
      return;
    }
    escribirEImprimir(ventana, html);
  }

  function onClick(ev) {
    var btn = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!btn || !app.contains(btn)) return;
    var act = btn.getAttribute('data-act');
    if (act === 'sv') {
      guardarSv(btn.getAttribute('data-factura'), btn.getAttribute('data-valor'));
      return;
    }
    if (act === 'imprimir-monitor' || act === 'imprimir-monitor-sel') {
      if (!puedeCotejar()) return;
      imprimirMonitorSv(act === 'imprimir-monitor-sel');
      return;
    }
    if (act === 'imprimir-constancia') {
      if (esNotas()) imprimirConstanciaNotas();
      else imprimirConstancia();
      return;
    }
    if (act === 'imprimir-registro') {
      imprimirRegistroHistorial();
      return;
    }
    if (act === 'retorno-si') {
      if (!draft.retorno) return;
      draft.retorno.confirmado = true;
      draft.retorno.fecha = draft.retorno.fecha || hoyCampo();
      pintarRetorno();
      var fechaRet = global.document.getElementById('liqRetornoFecha');
      if (fechaRet) fechaRet.focus();
      return;
    }
    if (act === 'retorno-no') {
      draft.retorno = null;
      say('No es retorno. Esta factura no se puede registrar de nuevo.');
      pintarRetorno();
      pintarFacturas();
      var scanNo = global.document.getElementById('liqScan');
      if (scanNo) {
        scanNo.value = '';
        scanNo.focus();
      }
      return;
    }
    if (act === 'retorno-guardar') {
      guardarRetorno();
      return;
    }
    if (act === 'home') {
      view.screen = 'home';
      say('');
      render();
      return;
    }
    if (act === 'historial-completo') {
      view.historialCompleto = true;
      view.rangoFijo = false;
      view.desde = '';
      view.hasta = '';
      var desdeEl = global.document.getElementById('liqDesde');
      var hastaEl = global.document.getElementById('liqHasta');
      if (desdeEl) desdeEl.value = '';
      if (hastaEl) hastaEl.value = '';
      aplicarFiltroMonitor();
      return;
    }
    if (act === 'historial-ambos') {
      view.filtroDespUsuario = '';
      aplicarFiltroMonitor();
      return;
    }
    if (act === 'filtro-desp-usuario') {
      view.filtroDespUsuario = btn.getAttribute('data-usuario') || '';
      aplicarFiltroMonitor();
      return;
    }
    if (act === 'reintentar') {
      cloudReady = false;
      render();
      pullCloud();
      return;
    }
    if (act === 'entrar') {
      view.role = btn.getAttribute('data-role');
      view.screen = 'login';
      say('');
      render();
      return;
    }
    if (act === 'salir') {
      setSession(null);
      view.screen = 'home';
      say('');
      render();
      return;
    }
    if (act === 'elegir-chofer') {
      var cedula = btn.getAttribute('data-cedula');
      var item = choferes.filter(function (c) { return c.cedula === cedula; })[0];
      if (item) aplicarChofer(item, true);
      return;
    }
    if (act === 'quitar-factura') {
      var factura = btn.getAttribute('data-factura');
      draft.facturas = draft.facturas.filter(function (f) { return f !== factura; });
      if (draft.idcFactura) delete draft.idcFactura[factura];
      var cargaFactura = cargaDe(draft.idcActivo);
      if (cargaFactura) cargaFactura.facturas = draft.facturas;
      if (esRecibidor() && !draft.facturas.length) {
        draft.idc = '';
        draft.chofer = '';
        draft.compania = '';
        draft.cedula = '';
      }
      say('');
      pintarFacturas();
      var scanAgain = global.document.getElementById('liqScan');
      if (scanAgain) scanAgain.focus();
      return;
    }
    if (act === 'quitar-idc') {
      var idcQuitar = normIdc(btn.getAttribute('data-idc'));
      draft.cargas = (draft.cargas || []).filter(function (c) { return c.idc !== idcQuitar; });
      if (draft.idcActivo === idcQuitar) {
        var queda = draft.cargas[draft.cargas.length - 1];
        if (queda) activarCarga(queda.idc);
        else {
          draft.idcActivo = '';
          draft.facturas = [];
        }
      }
      say('');
      pintarIdcs();
      pintarFacturas();
      return;
    }
    if (act === 'activar-idc') {
      activarCarga(btn.getAttribute('data-idc'));
      pintarIdcs();
      pintarFacturas();
      var scanIdc = global.document.getElementById('liqScan');
      if (scanIdc) scanIdc.focus();
      return;
    }
    if (act === 'compartido') {
      var formViaje = btn.form || global.document.querySelector('form[data-form="despacho"]');
      if (formViaje && formViaje.chofer2 && !formViaje.chofer2.disabled) draft.chofer2 = formViaje.chofer2.value.trim();
      draft.compartido = !draft.compartido;
      if (!draft.compartido) draft.chofer2 = '';
      sincronizarCompartido();
      var campo2 = global.document.getElementById('liqChofer2');
      if (draft.compartido && campo2) campo2.focus();
      return;
    }
    if (act === 'elegir-chofer2') {
      var cedula2 = btn.getAttribute('data-cedula');
      var nombre2 = btn.getAttribute('data-nombre');
      var item2 = choferes.filter(function (c) { return c.cedula === cedula2 && c.nombre === nombre2; })[0];
      if (item2) aplicarChofer2(item2.nombre);
      return;
    }
    if (act === 'abrir-idc') {
      var abierto = (state.despachos || []).filter(function (d) { return d.id === btn.getAttribute('data-id') && !d.deleted; })[0];
      if (!abierto) return;
      draft.idc = abierto.idc;
      draft.loadedIdc = normIdc(abierto.idc);
      draft.facturas = facturasDe(abierto);
      draft.validador = abierto.validador || '';
      draft.chofer = abierto.chofer || '';
      draft.compartido = !!abierto.compartido;
      draft.chofer2 = abierto.compartido ? (abierto.chofer2 || '') : '';
      draft.compania = abierto.compania || '';
      draft.cedula = abierto.cedula || '';
      draft.conduce = abierto.conduce || '';
      draft.tipoCamion = abierto.tipoCamion || '';
      draft.comentarios = abierto.comentarios || '';
      say('IDC ' + abierto.idc + ' listo para seguir escaneando.', true);
      render();
      return;
    }
    if (act === 'marcar') {
      var marcado = (state.despachos || []).filter(function (d) { return d.id === btn.getAttribute('data-id') && !d.deleted; })[0];
      var nuevoEstado = btn.getAttribute('data-estado');
      if (!marcado || (nuevoEstado !== 'despachado' && nuevoEstado !== 'pendiente')) return;
      if (marcado.estado === nuevoEstado) return;
      marcado.estado = nuevoEstado;
      marcado.updatedAt = nowIso();
      marcado.usuario = (currentUser() || {}).username || '';
      publicarOperacion('despachos', marcado);
      audit('despacho', marcado.idc + ' pasó a ' + nuevoEstado);
      say('IDC ' + marcado.idc + ' quedó ' + nuevoEstado + '.', true);
      commit();
      return;
    }
    if (act === 'confirmar-excel') {
      if (!esJefe()) return;
      if (!view.preview || !view.preview.validas.length) return;
      aplicarFacturacion(view.preview.validas, view.preview.archivo);
      say('Facturación cargada. El historial de despacho y recepción se mantiene.', true);
      commit();
      return;
    }
    if (act === 'descargar-monitor') {
      descargarMonitor();
      return;
    }
    if (act === 'borrar-facturas') {
      if (!esJefe()) return;
      var elegidas = facturasMarcadasVisibles().length;
      if (!elegidas) {
        say('Selecciona al menos una factura de las fechas filtradas.');
        render();
        return;
      }
      if (!global.confirm('¿Quieres eliminar las facturas seleccionadas?')) return;
      var quitadas = view.soloRecibidas ? borrarRecibosSeleccionados() : (view.soloDespachadas ? borrarDespachosSeleccionados() : borrarFacturas(true));
      if (!quitadas) {
        say(view.soloDespachadas ? 'No se encontró el despacho de esas facturas.' : 'No hay facturación cargada para borrar.');
        render();
        return;
      }
      audit('excel', 'Facturas seleccionadas borradas · ' + quitadas);
      say(view.soloRecibidas || view.soloDespachadas
        ? 'Facturas seleccionadas borradas. ' + quitadas + ' factura(s).'
        : 'Facturas seleccionadas borradas. ' + quitadas + ' factura(s). El historial de despacho y recepción sigue guardado.', true);
      commit();
      return;
    }
    if (act === 'clave') {
      var id = btn.getAttribute('data-id');
      var user = (state.users || []).filter(function (u) { return u.id === id; })[0];
      if (!user) return;
      var clave = global.prompt('Nueva contraseña para ' + user.username);
      if (!clave) return;
      if (clave.length < 4) {
        say('La contraseña necesita al menos 4 caracteres.');
        render();
        return;
      }
      user.clave = clave;
      user.passwordHash = hashPass(clave);
      user.updatedAt = nowIso();
      ensuciar('users');
      audit('clave', user.username);
      say('Contraseña actualizada.', true);
      commit();
      return;
    }
    if (act === 'desactivar') {
      var uidUser = btn.getAttribute('data-id');
      var target = (state.users || []).filter(function (u) { return u.id === uidUser; })[0];
      if (!target) return;
      var admins = (state.users || []).filter(function (u) { return u.role === 'administrador' && u.activo !== false; });
      if (target.activo !== false && target.role === 'administrador' && admins.length < 2) {
        say('Debe quedar al menos un administrador activo.');
        render();
        return;
      }
      target.activo = target.activo === false;
      target.updatedAt = nowIso();
      ensuciar('users');
      audit('usuario', (target.activo ? 'Reactivar ' : 'Desactivar ') + target.username);
      say(target.activo ? 'Usuario reactivado.' : 'Usuario desactivado.', true);
      commit();
      return;
    }
    if (act === 'borrar-despacho' || act === 'borrar-nota') {
      var justificacion = global.prompt('Escribe la justificación para eliminar.');
      if (!justificacion || !justificacion.trim()) return;
      var recId = btn.getAttribute('data-id');
      var lista = act === 'borrar-despacho' ? state.despachos : state.notas;
      var rec = (lista || []).filter(function (r) { return r.id === recId; })[0];
      if (!rec) return;
      rec.deleted = true;
      rec.updatedAt = nowIso();
      rec.justificacion = justificacion.trim();
      publicarOperacion(act === 'borrar-despacho' ? 'despachos' : 'notas', rec);
      if (act === 'borrar-nota') view.notSucio = true;
      else view.despSucio = true;
      view.monitorSucio = true;
      audit('eliminar', act + ' ' + recId + ' · ' + rec.justificacion);
      say('Registro retirado. Queda en el historial.', true);
      commit();
    }
  }

  function fold(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function nombrePropio(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase('es')
      .replace(/(^|[^a-záéíóúüñ])([a-záéíóúüñ])/g, function (_, sep, ch) {
        return sep + ch.toLocaleUpperCase('es');
      });
  }

  function completarDesdeGestion(factura, row) {
    if (!row) return;
    var g = gestionPorFactura[factura];
    if (g) {
      if (!row.chofer && g.chofer) row.chofer = g.chofer;
      if (!row.idc && g.idc) row.idc = g.idc;
      if (!row.comentarios && g.comentarios) row.comentarios = g.comentarios;
    }
    if (row.chofer) row.chofer = nombrePropio(row.chofer);
  }

  function cargarGestionFacturas() {
      fetch('data/choferes-por-factura.json?v=2').then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (map) {
      if (!map || typeof map !== 'object') return;
      gestionPorFactura = map;
      view.despSucio = true;
      view.monitorSucio = true;
      if (global.document.getElementById('liqMonitor')) aplicarFiltroMonitor();
    }).catch(function () { /* la tabla queda con lo ya registrado */ });
  }

  var catalogoBase = [];
  var catalogoListo = false;
  var choferesHistoricoHecho = false;

  function cargarChoferes() {
    fetch('data/choferes.json?v=1').then(function (res) {
      if (!res.ok) return [];
      return res.json();
    }).then(function (list) {
      catalogoBase = Array.isArray(list) ? list : [];
      catalogoListo = true;
      reconstruirChoferes();
      absorberChoferesHistoricos();
    }).catch(function () { /* el listado se vuelve a pedir al escribir */ });
  }

  function yaExisteChofer(nombre, cedula) {
    var n = fold(nombre);
    var c = fold(cedula);
    return choferes.some(function (item) {
      if (fold(item.nombre) !== n) return false;
      if (!c || !item.cedula) return true;
      return fold(item.cedula) === c;
    });
  }

  function reconstruirChoferes() {
    if (!catalogoListo) return;
    choferes = catalogoBase.slice();
    (state.choferes || []).forEach(function (c) {
      if (!c || !c.nombre || yaExisteChofer(c.nombre, c.cedula)) return;
      choferes.push(c);
    });
  }

  function recordarChofer(nombre, compania, cedula) {
    nombre = nombrePropio(nombre);
    compania = String(compania || '').replace(/\s+/g, ' ').trim();
    cedula = String(cedula || '').trim();
    if (!nombre || !compania) return false;
    if (yaExisteChofer(nombre, cedula)) return false;
    var item = { nombre: nombre, compania: compania, cedula: cedula, updatedAt: nowIso() };
    choferes.push(item);
    if (!Array.isArray(state.choferes)) state.choferes = [];
    state.choferes.push(item);
    ensuciar('choferes');
    return true;
  }

  function absorberChoferesHistoricos() {
    if (choferesHistoricoHecho || !cloudReady || !catalogoListo) return;
    choferesHistoricoHecho = true;
    var agregados = 0;
    (state.despachos || []).forEach(function (d) {
      if (!d || d.deleted) return;
      if (recordarChofer(d.chofer, d.compania, d.cedula)) agregados += 1;
      (d.facturas || []).forEach(function (item) {
        if (!item || typeof item === 'string') return;
        if (recordarChofer(item.chofer, item.compania || d.compania, item.cedula || d.cedula)) agregados += 1;
      });
    });
    if (agregados) commit();
  }

  function aplicarChofer(item, mover) {
    draft.chofer = item.nombre;
    draft.compania = item.compania;
    draft.cedula = item.cedula;
    var input = global.document.getElementById('liqChofer');
    var comp = global.document.getElementById('liqCompania');
    var ced = global.document.getElementById('liqCedula');
    var box = global.document.getElementById('liqChoferList');
    if (input) input.value = item.nombre;
    if (comp) comp.value = item.compania;
    if (ced) ced.value = item.cedula;
    if (box) box.innerHTML = '';
    if (mover) {
      var sigue = global.document.getElementById('liqConduce');
      if (sigue) sigue.focus();
    }
  }

  function pintarSugerencias(segundo) {
    var box = global.document.getElementById(segundo ? 'liqChofer2List' : 'liqChoferList');
    var input = global.document.getElementById(segundo ? 'liqChofer2' : 'liqChofer');
    if (!box || !input) return;
    var q = fold(input.value);
    if (!q) {
      box.innerHTML = '';
      return;
    }
    var hits = choferes.filter(function (c) { return fold(c.nombre).indexOf(q) >= 0; });
    hits.sort(function (a, b) {
      var pa = fold(a.nombre).indexOf(q) === 0 ? 0 : 1;
      var pb = fold(b.nombre).indexOf(q) === 0 ? 0 : 1;
      return pa - pb;
    });
    hits = hits.slice(0, 8);
    var nombres = {};
    hits.forEach(function (c) { nombres[fold(c.nombre)] = (nombres[fold(c.nombre)] || 0) + 1; });
    box.innerHTML = hits.map(function (c) {
      var extra = esc(c.compania);
      if (nombres[fold(c.nombre)] > 1) extra += ' · ' + esc(c.cedula);
      return '<button type="button" data-act="' + (segundo ? 'elegir-chofer2' : 'elegir-chofer') + '" data-cedula="' + esc(c.cedula) + '" data-nombre="' + esc(c.nombre) + '"><strong>' + esc(c.nombre) + '</strong><small>' + extra + '</small></button>';
    }).join('');
  }

  // Muestra, seleccionadas, las letras que faltan del nombre completo de un chofer ya registrado.
  function completarNombre(el) {
    var texto = el.value;
    if (!texto || el.selectionStart !== texto.length || el.selectionEnd !== texto.length) return;
    var q = fold(texto);
    if (!q) return;
    var hit = choferes.filter(function (c) { return fold(c.nombre).indexOf(q) === 0 && fold(c.nombre) !== q; })[0];
    if (!hit) return;
    // Los espacios al final del texto no cambian el prefijo; se conservan.
    var base = String(hit.nombre);
    var largo = texto.length;
    if (base.length <= largo) return;
    el.value = base;
    try { el.setSelectionRange(largo, base.length); } catch (e) { /* sin selección */ }
  }

  function sincronizarCompartido() {
    var boton = global.document.getElementById('liqCompartido');
    var campo2 = global.document.getElementById('liqChofer2');
    var lista2 = global.document.getElementById('liqChofer2List');
    if (boton) {
      boton.textContent = draft.compartido ? 'Sí' : 'No';
      boton.setAttribute('aria-pressed', draft.compartido ? 'true' : 'false');
      boton.classList.toggle('is-on', !!draft.compartido);
    }
    if (campo2) {
      campo2.disabled = !draft.compartido;
      campo2.required = !!draft.compartido;
      campo2.value = draft.compartido ? (draft.chofer2 || '') : '';
      campo2.placeholder = draft.compartido ? 'Escribe el nombre del segundo conductor' : 'Activa Viaje compartido para habilitarlo';
    }
    if (lista2) lista2.innerHTML = '';
  }

  function aplicarChofer2(nombre) {
    draft.chofer2 = nombre;
    var campo2 = global.document.getElementById('liqChofer2');
    var lista2 = global.document.getElementById('liqChofer2List');
    if (campo2) campo2.value = nombre;
    if (lista2) lista2.innerHTML = '';
    var sigue = global.document.getElementById('liqCompania');
    if (sigue) sigue.focus();
  }

  function tomarRuta(form) {
    if (!form) return;
    if (form.idc) draft.idc = form.idc.value;
    if (form.validador) draft.validador = form.validador.value.trim();
    if (form.chofer) draft.chofer = form.chofer.value.trim();
    if (form.compania) draft.compania = form.compania.value.trim();
    if (form.cedula) draft.cedula = form.cedula.value.trim();
    if (form.conduce) draft.conduce = form.conduce.value.trim();
    if (form.tipoCamion) draft.tipoCamion = form.tipoCamion.value.trim();
    if (form.comentarios) draft.comentarios = form.comentarios.value.trim();
    var elegido = choferes.filter(function (c) { return fold(c.nombre) === fold(draft.chofer); });
    if (elegido.length === 1) draft.chofer = elegido[0].nombre;
    if (form.chofer2) tomarChofer2(form);
  }

  function registrarFacturaEnter(valor, form) {
    var factura = normFactura(valor);
    if (!factura) return;
    if (esRecibidor()) {
      registrarReciboUna(factura);
      return;
    }
    registrarDespachoUna(factura, form);
  }

  function registrarReciboUna(factura) {
    var ruta = rutaDeFactura(factura);
    var desp = ruta.despacho;
    if (!desp) {
      draft.facturaPendiente = factura;
      say('Esa factura no está despachada.');
      render();
      return;
    }
    if (facturaOcupada(factura)) {
      draft.facturaPendiente = factura;
      say('Esta factura ya ha sido registrada.');
      render();
      return;
    }
    view.recSucio = true;
    view.monitorSucio = true;
    var user = currentUser();
    var momento = ahoraLocal();
    var marca = nowIso();
    var reciboUna = {
      id: uid('r'),
      idc: normIdc(ruta.idc || desp.idc),
      factura: factura,
      chofer: ruta.chofer || '',
      compania: ruta.compania || '',
      cedula: ruta.cedula || '',
      fecha: momento.fecha,
      hora: momento.hora,
      usuario: user ? user.username : '',
      at: marca,
      updatedAt: marca
    };
    state.recibos.push(reciboUna);
    publicarOperacion('recibos', reciboUna);
    audit('recibo', normIdc(reciboUna.idc) + ' · ' + (reciboUna.chofer || '') + ' · ' + factura);
    vaciarCaptura();
    say('Factura registrada.', true);
    commit();
  }

  function registrarDespachoUna(factura, form) {
    tomarRuta(form);
    var idc = idcListo(draft.idc);
    if (draft.compartido && !draft.chofer2) {
      draft.facturaPendiente = factura;
      say('Escribe el nombre del 2.º conductor del viaje compartido. Luego presiona Enter en la factura.');
      render();
      return;
    }
    if (!idc || !draft.validador || !draft.chofer || !draft.compania || !draft.cedula || !draft.conduce || !draft.tipoCamion) {
      draft.facturaPendiente = factura;
      say('Completa el IDC, el validador, el chofer, la compañía, la cédula, el conduce y el tipo de camión. Luego presiona Enter en la factura.');
      render();
      return;
    }
    if (facturaOcupada(factura)) {
      draft.facturaPendiente = factura;
      say('Esta factura ya ha sido registrada.');
      render();
      return;
    }
    view.despSucio = true;
    view.monitorSucio = true;
    var prev = (state.despachos || []).filter(function (d) { return !d.deleted && normIdc(d.idc) === idc; })[0];
    var user = currentUser();
    var marca = nowIso();
    var momento = ahoraLocal();
    var rutaActual = {
      chofer: draft.chofer,
      compania: draft.compania,
      cedula: draft.cedula,
      validador: draft.validador,
      conduce: draft.conduce,
      tipoCamion: draft.tipoCamion,
      comentarios: draft.comentarios,
      compartido: !!draft.compartido,
      chofer2: draft.compartido ? draft.chofer2 : ''
    };
    if (prev) {
      fijarRutaEnFacturas(prev);
      var facturas = facturasDe(prev);
      var esNueva = facturas.indexOf(factura) < 0;
      if (esNueva) facturas.push(factura);
      prev.facturas = facturas.map(function (numero) {
        if (numero === factura && esNueva) {
          return facturaGuardada(prev, numero, momento, user ? user.username : '', rutaActual);
        }
        return facturaGuardada(prev, numero, momento, user ? user.username : '');
      });
      prev.validador = draft.validador;
      prev.chofer = draft.chofer;
      prev.compania = draft.compania;
      prev.cedula = draft.cedula;
      prev.conduce = draft.conduce;
      prev.tipoCamion = draft.tipoCamion;
      prev.comentarios = draft.comentarios;
      prev.compartido = !!draft.compartido;
      prev.chofer2 = draft.compartido ? draft.chofer2 : '';
      prev.estado = 'despachado';
      prev.updatedAt = marca;
      if (!prev.usuario) prev.usuario = user ? user.username : '';
      publicarOperacion('despachos', prev);
    } else {
      var nuevoDesp = {
        id: uid('d'),
        idc: idc,
        facturas: [{
          numero: factura,
          fecha: momento.fecha,
          hora: momento.hora,
          usuario: user ? user.username : '',
          chofer: draft.chofer,
          compania: draft.compania,
          cedula: draft.cedula,
          validador: draft.validador,
          conduce: draft.conduce,
          tipoCamion: draft.tipoCamion,
          comentarios: draft.comentarios,
          compartido: !!draft.compartido,
          chofer2: draft.compartido ? draft.chofer2 : ''
        }],
        validador: draft.validador,
        chofer: draft.chofer,
        compartido: !!draft.compartido,
        chofer2: draft.compartido ? draft.chofer2 : '',
        compania: draft.compania,
        cedula: draft.cedula,
        conduce: draft.conduce,
        tipoCamion: draft.tipoCamion,
        comentarios: draft.comentarios,
        estado: 'despachado',
        usuario: user ? user.username : '',
        at: marca,
        updatedAt: marca
      };
      state.despachos.push(nuevoDesp);
      publicarOperacion('despachos', nuevoDesp);
    }
    audit('despacho', idc + ' despachado · ' + draft.validador + ' · ' + factura);
    draft.facturas = draft.facturas.filter(function (f) { return f !== factura; });
    draft.idc = idc;
    draft.facturaPendiente = '';
    say('Factura registrada.', true);
    commit();
  }

  function onKey(ev) {
    var el = ev.target;
    if (puedeCotejar() && (ev.key === 'Delete' || ev.key === 'Del')) {
      var tag = el && el.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        var filaSv = el && el.closest ? el.closest('[data-sv-fila]') : null;
        var facturaSv = filaSv ? filaSv.getAttribute('data-sv-fila') : view.svFoco;
        if (facturaSv && valorSv(facturaSv)) {
          ev.preventDefault();
          borrarSv(facturaSv);
          return;
        }
      }
    }
    if (el && el.id === 'liqIdc' && !el.readOnly && !esRecibidor()) {
      var start = el.selectionStart || 0;
      var end = el.selectionEnd || 0;
      var tocaPrefijo = start < PREFIJO_IDC.length;
      if ((ev.key === 'Backspace' || ev.key === 'Delete') && tocaPrefijo && end <= PREFIJO_IDC.length) {
        ev.preventDefault();
        el.setSelectionRange(PREFIJO_IDC.length, PREFIJO_IDC.length);
        return;
      }
      if (ev.key === 'Home' || (ev.key === 'ArrowLeft' && start <= PREFIJO_IDC.length && start === end)) {
        ev.preventDefault();
        el.setSelectionRange(PREFIJO_IDC.length, PREFIJO_IDC.length);
        return;
      }
      if ((ev.key === 'Enter' || ev.key === 'NumpadEnter' || ev.keyCode === 13) && rolActivo() === 'despachador') {
        ev.preventDefault();
        agruparIdcs(el.value);
        return;
      }
    }
    if (el && el.id === 'liqChofer2' && ev.key === 'Enter') {
      ev.preventDefault();
      var primero2 = global.document.querySelector('#liqChofer2List [data-act="elegir-chofer2"]');
      if (primero2) primero2.click();
      else {
        var sig = global.document.getElementById('liqCompania');
        if (sig) sig.focus();
      }
      return;
    }
    if (el && el.id === 'liqChofer' && ev.key === 'Enter') {
      ev.preventDefault();
      var first = global.document.querySelector('#liqChoferList [data-act="elegir-chofer"]');
      if (first) first.click();
      return;
    }
    if (!el || el.id !== 'liqScan') return;
    var esEnter = ev.key === 'Enter' || ev.key === 'NumpadEnter' || ev.keyCode === 13;
    var esTab = ev.key === 'Tab';
    var agrupaEscaneo = esNotas() || esRecibidor() || rolActivo() === 'despachador';
    if (!esEnter && !(agrupaEscaneo && esTab && normFactura(el.value))) return;
    ev.preventDefault();
    // Enter/Tab must always accept the invoice even if a cloud pull is in flight.
    tomandoNota = false;
    scanPendiente = '';
    if (esRecibidor()) {
      agruparRecibo(el.value);
      return;
    }
    if (rolActivo() === 'despachador') {
      agruparDespacho(el.value);
      return;
    }
    if (esNotas()) {
      agruparNotas(el.value);
      return;
    }
    var form = el.form;
    if (form && form.idc) draft.idc = form.idc.value;
    agregarFacturas(el.value);
    el.value = '';
    pintarFacturas();
    el.focus();
  }

  function tomarEscaneoNota(el) {
    if (!el) return;
    if (tomandoNota) {
      scanPendiente = el.value;
      return;
    }
    var tomado = facturasListas(el.value);
    if (!tomado.facturas.length) return;
    tomandoNota = true;
    scanPendiente = '';
    var capturadas = tomado.facturas.slice();
    asegurarDespachos(capturadas).then(function () {
      sumarNotas(capturadas);
      var vivo = global.document.getElementById('liqScan') || el;
      var ahora = facturasListas(vivo.value || '');
      var extras = ahora.facturas.filter(function (f) { return capturadas.indexOf(f) < 0; });
      if (extras.length) sumarNotas(extras);
      vivo.value = ahora.resto || '';
      draft.facturaPendiente = '';
      focoSinMover(vivo);
    }, function () { /* el lock se libera igual */ }).then(liberarEscaneo);
  }

  function tomarEscaneoRecibo(el) {
    if (!el) return;
    if (tomandoNota) {
      scanPendiente = el.value;
      return;
    }
    var tomado = facturasListas(el.value);
    if (!tomado.facturas.length) return;
    tomandoNota = true;
    scanPendiente = '';
    var capturadas = tomado.facturas.slice();
    Promise.all([asegurarDespachos(capturadas), asegurarRecibos(capturadas)]).then(function () {
      agregarFacturas(capturadas.join('\n'));
      var vivo = global.document.getElementById('liqScan') || el;
      var ahora = facturasListas(vivo.value || '');
      var extras = ahora.facturas.filter(function (f) { return capturadas.indexOf(f) < 0; });
      if (extras.length) agregarFacturas(extras.join('\n'));
      vivo.value = ahora.resto || '';
      draft.facturaPendiente = '';
      pintarFacturas();
      focoSinMover(vivo);
    }, function () { /* el lock se libera igual */ }).then(liberarEscaneo);
  }

  function tomarEscaneoDespacho(el) {
    if (!el) return;
    if (tomandoNota) {
      scanPendiente = el.value;
      return;
    }
    var tomado = facturasListas(el.value);
    if (!tomado.facturas.length) return;
    if (!draft.idcActivo) {
      say('Primero agrega el ID de carga. Las facturas entran en ese IDC.');
      pintarFacturas();
      return;
    }
    tomandoNota = true;
    scanPendiente = '';
    var capturadas = tomado.facturas.slice();
    sumarDespacho(capturadas);
    var vivo = global.document.getElementById('liqScan') || el;
    var ahora = facturasListas(vivo.value || '');
    var extras = ahora.facturas.filter(function (f) { return capturadas.indexOf(f) < 0; });
    if (extras.length) sumarDespacho(extras);
    vivo.value = ahora.resto || '';
    draft.facturaPendiente = '';
    focoSinMover(vivo);
    liberarEscaneo();
  }

  function escribiendoLetra(ev) {
    return !!(ev && ev.type === 'input' && ev.inputType && ev.inputType.indexOf('insert') === 0);
  }

  function onInput(ev) {
    var el = ev.target;
    if (!el) return;
    if (el.id === 'liqScan') {
      fijarGuionFactura(el);
      if (esNotas()) tomarEscaneoNota(el);
      else if (esRecibidor()) tomarEscaneoRecibo(el);
      else if (rolActivo() === 'despachador') tomarEscaneoDespacho(el);
    }
    if (el.id === 'liqRetornoFecha' && draft.retorno) draft.retorno.fecha = el.value;
    if (el.id === 'liqRetornoComentario' && draft.retorno) draft.retorno.comentario = el.value;
    if (el.name === 'idc') {
      if (el.readOnly) {
        draft.idc = el.value;
        return;
      }
      if (tomandoNota) return;
      if (esRecibidor()) {
        draft.idc = el.value;
        var idcEscrito = idcListo(el.value);
        if (idcEscrito) {
          if (!draft.idcFactura) draft.idcFactura = {};
          draft.facturas.forEach(function (f) {
            if (!draft.idcFactura[f]) draft.idcFactura[f] = idcEscrito;
          });
        }
        return;
      }
      fijarPrefijoIdc(el);
      return;
    }
    if (el.name === 'chofer') {
      var antes = draft.chofer;
      var previo = choferes.filter(function (c) { return fold(c.nombre) === fold(antes); });
      draft.chofer = el.value;
      var exact = choferes.filter(function (c) { return fold(c.nombre) === fold(el.value); });
      if (exact.length === 1) aplicarChofer(exact[0], false);
      else {
        if (previo.length === 1 && fold(previo[0].nombre) !== fold(el.value)) {
          draft.compania = '';
          draft.cedula = '';
          var comp = global.document.getElementById('liqCompania');
          var ced = global.document.getElementById('liqCedula');
          if (comp) comp.value = '';
          if (ced) ced.value = '';
        }
        pintarSugerencias();
        if (escribiendoLetra(ev)) completarNombre(el);
      }
      return;
    }
    if (el.name === 'chofer2') {
      draft.chofer2 = el.value;
      if (ev.type === 'input') pintarSugerencias(true);
      if (escribiendoLetra(ev)) completarNombre(el);
      return;
    }
    if (el.name === 'compania') draft.compania = el.value;
    if (el.name === 'cedula') draft.cedula = el.value;
    if (el.name === 'validador') draft.validador = el.value;
    if (el.name === 'conduce') draft.conduce = el.value;
    if (el.name === 'tipoCamion') draft.tipoCamion = el.value;
    if (el.name === 'comentarios') draft.comentarios = el.value;
    if (el.id === 'liqExcelArchivo') {
      var boton = global.document.getElementById('liqCargarExcel');
      if (boton) boton.textContent = el.files && el.files.length ? 'Cargar archivo' : 'Revisar archivo';
      return;
    }
    if (el.id === 'liqSelTodos') {
      marcarVisibles(!!el.checked);
      return;
    }
    if (el.classList && el.classList.contains('liq-marca')) {
      view.marcadas = view.marcadas || {};
      var fac = el.getAttribute('data-factura');
      if (el.checked) view.marcadas[fac] = true;
      else delete view.marcadas[fac];
      syncSelTodos();
      return;
    }
    if (el.id === 'liqMonitorBuscar' || el.id === 'liqDesde' || el.id === 'liqHasta' || el.id === 'liqStatus' || el.id === 'liqFiltroDesp' || el.id === 'liqFiltroRec' || el.id === 'liqFiltroNc' || el.id === 'liqFiltroSv') aplicarFiltroMonitor();
  }

  function onPaste(ev) {
    var el = ev.target;
    if (!el || el.id !== 'liqScan') return;
    var text = ev.clipboardData && ev.clipboardData.getData('text');
    if (!text || !/[\r\n,;]/.test(text)) return;
    ev.preventDefault();
    if (esNotas()) {
      agruparNotas(text);
      return;
    }
    if (esRecibidor()) {
      agruparRecibo(text);
      return;
    }
    if (rolActivo() === 'despachador') {
      agruparDespacho(text);
      return;
    }
    var form = el.form;
    if (form && form.idc) draft.idc = form.idc.value;
    agregarFacturas(text);
    el.value = '';
    pintarFacturas();
    el.focus();
  }

  function init() {
    app = global.document.getElementById('monitorLiquidacionApp');
    if (!app) return;
    loadLocal();
    reanudarOutbox();
    cargarChoferes();
    cargarGestionFacturas();
    app.addEventListener('submit', onSubmit);
    app.addEventListener('click', onClick);
    app.addEventListener('keydown', onKey);
    app.addEventListener('input', onInput);
    app.addEventListener('change', onInput);
    app.addEventListener('paste', onPaste);
    render();
    pullCloud();
    global.setInterval(pullCloud, 4000);
  }

  if (global.document.readyState === 'loading') {
    global.document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
