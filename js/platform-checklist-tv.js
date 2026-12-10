/**
 * Pantalla TV — puntuación del checklist Reglas de Oro por supervisor.
 */
(function (global) {
  'use strict';

  var LIST_KEY = 'ac001-checklist-reglas-oro';
  var NUBE = 'platform/checklist-reglas-oro';
  var catalog = null;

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

  function clock() {
    try {
      return new Intl.DateTimeFormat('es-DO', {
        timeZone: 'America/Santo_Domingo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(new Date());
    } catch (e) {
      return '';
    }
  }

  function fechaCorta(iso) {
    if (!iso) return '';
    var p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return iso;
    var meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return p[2] + ' ' + (meses[Number(p[1]) - 1] || p[1]);
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(LIST_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function pullCloud() {
    var B = global.PlatformFirebaseBridge;
    if (!B || !B.pull) return Promise.resolve(null);
    var ready = B.ensureReady ? B.ensureReady() : Promise.resolve();
    return ready.then(function () { return B.pull(NUBE); }).catch(function () { return null; });
  }

  function mergeLists(local, remote) {
    var map = {};
    function take(item) {
      if (!item || !item.id) return;
      var prev = map[item.id];
      if (!prev || String(item.at || '') > String(prev.at || '')) map[item.id] = item;
    }
    (local || []).forEach(take);
    var cloudItems = remote && remote.items ? remote.items : (Array.isArray(remote) ? remote : []);
    cloudItems.forEach(take);
    return Object.keys(map).map(function (id) { return map[id]; });
  }

  function scoreOf(resp, area) {
    var si = 0;
    var no = 0;
    var na = 0;
    Object.keys(resp || {}).forEach(function (key) {
      if (key.indexOf(area + '-') !== 0) return;
      var cumple = resp[key] && resp[key].cumple;
      if (cumple === 'Sí') si += 1;
      else if (cumple === 'No') no += 1;
      else if (cumple === 'N/A') na += 1;
    });
    var aplicable = si + no;
    return {
      si: si,
      no: no,
      na: na,
      pct: aplicable ? Math.round((si / aplicable) * 100) : null
    };
  }

  function slices(record) {
    var out = [];
    ['recepcion', 'despacho'].forEach(function (area) {
      var name = record.supervisores && record.supervisores[area];
      var score = scoreOf(record.respuestas, area);
      if (!name && score.si + score.no + score.na === 0) return;
      if (!name) return;
      out.push({
        area: area,
        name: name,
        si: score.si,
        no: score.no,
        na: score.na,
        pct: score.pct,
        fecha: record.fecha || '',
        turno: record.turno || '',
        at: record.at || ''
      });
    });
    return out;
  }

  function latestBySupervisor(rows, day) {
    var best = {};
    rows.forEach(function (row) {
      if (day && row.fecha !== day) return;
      var key = row.area + '|' + row.name;
      var prev = best[key];
      if (!prev || String(row.at) > String(prev.at)) best[key] = row;
    });
    return best;
  }

  function tone(pct) {
    if (pct == null) return 'empty';
    if (pct >= 90) return 'good';
    if (pct >= 70) return 'mid';
    return 'low';
  }

  function cardHtml(name, row) {
    var pct = row && row.pct != null ? row.pct : null;
    var kind = tone(pct);
    var score = pct == null ? 'Sin datos' : String(pct) + '<small>%</small>';
    var width = pct == null ? 0 : pct;
    var counts = row
      ? (row.si + ' sí · ' + row.no + ' no · ' + row.na + ' N/A')
      : 'Aún no guarda el checklist';
    var when = row ? (esc(row.turno || '') + (row.fecha ? ' · ' + esc(fechaCorta(row.fecha)) : '')) : '';
    return '<article class="oro-card oro-card--' + kind + '">' +
      '<h3 class="oro-card__name">' + esc(name) + '</h3>' +
      '<p class="oro-card__score">' + score + '</p>' +
      '<div class="oro-bar"><span style="width:' + width + '%"></span></div>' +
      '<p class="oro-card__counts">' + esc(counts) + '</p>' +
      '<p class="oro-card__when">' + when + '</p>' +
    '</article>';
  }

  function average(rows) {
    var nums = rows.filter(function (row) { return row && row.pct != null; }).map(function (row) { return row.pct; });
    if (!nums.length) return null;
    var sum = nums.reduce(function (a, b) { return a + b; }, 0);
    return Math.round(sum / nums.length);
  }

  function boardHtml(area, title, names, best) {
    var rows = names.map(function (name) { return best[area + '|' + name] || null; });
    var avg = average(rows);
    var cards = names.map(function (name, i) { return cardHtml(name, rows[i]); }).join('');
    return '<section class="oro-board oro-board--' + area + '">' +
      '<div class="oro-board__top"><h2>' + esc(title) + '</h2>' +
      '<div class="oro-board__avg">' + (avg == null ? '—' : avg + '%') + '</div></div>' +
      '<div class="oro-cards">' + cards + '</div></section>';
  }

  function render(list) {
    var root = document.getElementById('oroTv');
    if (!root || !catalog) return;
    var rows = [];
    (list || []).forEach(function (item) {
      slices(item).forEach(function (row) { rows.push(row); });
    });
    var today = todayKey();
    var dayRows = rows.filter(function (row) { return row.fecha === today; });
    var day = today;
    var label = 'Hoy · ' + fechaCorta(today);
    if (!dayRows.length && rows.length) {
      day = rows.slice().sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); })[0].fecha;
      dayRows = rows.filter(function (row) { return row.fecha === day; });
      label = 'Último registro · ' + fechaCorta(day);
    }
    var best = latestBySupervisor(dayRows, day);
    var rec = (catalog.areas || []).filter(function (a) { return a.id === 'recepcion'; })[0] || { supervisores: [] };
    var des = (catalog.areas || []).filter(function (a) { return a.id === 'despacho'; })[0] || { supervisores: [] };
    root.innerHTML =
      '<header class="oro-tv__head">' +
        '<div><p class="oro-tv__kicker">Almacén Central</p><h1>Resultados Reglas de Oro</h1></div>' +
        '<div class="oro-tv__meta"><div class="oro-tv__clock" id="oroClock">' + esc(clock()) + '</div>' +
        '<div class="oro-tv__day">' + esc(label) + '</div><div class="oro-tv__live">En vivo</div></div>' +
      '</header>' +
      '<div class="oro-tv__boards">' +
        boardHtml('recepcion', 'Recepción', rec.supervisores || [], best) +
        boardHtml('despacho', 'Despacho', des.supervisores || [], best) +
      '</div>';
  }

  function refresh() {
    return pullCloud().then(function (remote) {
      render(mergeLists(readLocal(), remote));
    });
  }

  function boot() {
    fetch('data/checklist-reglas-oro.json?v=2', { cache: 'no-store' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        catalog = data;
        refresh();
        setInterval(refresh, 8000);
        setInterval(function () {
          var el = document.getElementById('oroClock');
          if (el) el.textContent = clock();
        }, 1000);
      })
      .catch(function () {
        var root = document.getElementById('oroTv');
        if (root) root.innerHTML = '<p>No se pudo cargar el tablero.</p>';
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : this);
