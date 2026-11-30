/**
 * Portal Conversión UDM — escaneo / búsqueda de SKU
 */
(function (global) {
  'use strict';

  var bySku = Object.create(null);
  var items = [];
  var matches = [];
  var active = -1;
  var stream = null;
  var detector = null;
  var detectTimer = null;

  function catalog() {
    return global.UDM_CATALOG || { items: [], totals: {}, sampleSkus: [] };
  }

  function indexCatalog() {
    bySku = Object.create(null);
    items = catalog().items || [];
    items.forEach(function (item) {
      bySku[String(item.sku || '').trim().toUpperCase()] = item;
    });
  }

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function cleanSku(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function findMatches(q) {
    if (q.length < 4) return [];
    var exact = bySku[q] ? [bySku[q]] : [];
    var ends = [];
    var rest = [];
    items.forEach(function (item) {
      var sku = String(item.sku).toUpperCase();
      if (sku === q) return;
      if (sku.slice(-q.length) === q) ends.push(item);
      else if (sku.indexOf(q) >= 0) rest.push(item);
    });
    return exact.concat(ends, rest).slice(0, 8);
  }

  function hideSuggest() {
    var suggest = $('udmSuggest');
    var preview = $('udmPreview');
    if (suggest) {
      suggest.classList.remove('is-on');
      suggest.innerHTML = '';
    }
    matches = [];
    active = -1;
    if (preview) {
      preview.hidden = true;
      preview.textContent = '';
    }
  }

  function paintSuggest(opts) {
    var suggest = $('udmSuggest');
    var preview = $('udmPreview');
    if (!suggest) return;
    suggest.innerHTML = matches.map(function (item, i) {
      return '<button type="button" role="option" data-i="' + i + '" class="' + (i === active ? 'is-active' : '') + '">' +
        '<span class="udm-sug-sku">' + esc(item.sku) + '</span>' +
        '<span class="udm-sug-name">' + esc(item.name) + '</span></button>';
    }).join('');
    suggest.classList.toggle('is-on', matches.length > 0);
    if (!preview) return;
    if (!matches.length) {
      preview.hidden = true;
      return;
    }
    if (opts && opts.catalog) {
      preview.hidden = false;
      preview.textContent = matches.length + ' SKUs';
      return;
    }
    var top = matches[Math.max(active, 0)];
    preview.hidden = false;
    preview.innerHTML = esc(top.sku) + ' <span>· ' + esc(top.name) + '</span>';
  }

  function $(id) { return document.getElementById(id); }

  function fmt(n) {
    return n == null ? '—' : String(n);
  }

  function riskClass(r) {
    r = String(r || '').toUpperCase();
    if (r === 'ALTO') return 'udm-badge-alto';
    if (r === 'MEDIO') return 'udm-badge-medio';
    if (r === 'BAJO') return 'udm-badge-bajo';
    return 'udm-badge-na';
  }

  function setConv(boxId, valId, val) {
    var box = $(boxId);
    var el = $(valId);
    if (!box || !el) return;
    el.textContent = fmt(val);
    box.classList.toggle('is-empty', val == null);
  }

  function showEmpty(on) {
    var empty = $('udmEmpty');
    var result = $('udmResult');
    if (empty) empty.classList.toggle('is-on', !!on);
    if (result && on) result.classList.remove('is-on');
  }

  function showItem(item) {
    hideSuggest();
    var input = $('udmSkuInput');
    if (input) input.value = item.sku;
    var result = $('udmResult');
    var empty = $('udmEmpty');
    if (empty) empty.classList.remove('is-on');
    if (!result) return;

    $('udmResSku').textContent = item.sku;
    $('udmResName').textContent = item.name;
    $('udmResBrand').textContent = [item.marca, item.unidad].filter(Boolean).join(' · ') || 'Sin marca';
    var risk = $('udmResRisk');
    risk.textContent = item.riesgo || 'N/D';
    risk.className = 'udm-badge ' + riskClass(item.riesgo);

    setConv('udmC1', 'udmV1', item.unidadXCaja);
    setConv('udmC2', 'udmV2', item.cajasXCama);
    setConv('udmC3', 'udmV3', item.camasXPallet);
    setConv('udmC4', 'udmV4', item.cajasXPallet);

    var parts = [];
    if (item.unidadXCaja) parts.push('<strong>1 caja</strong> = ' + item.unidadXCaja + ' und');
    if (item.cajasXCama) parts.push('<strong>1 cama</strong> = ' + item.cajasXCama + ' cajas');
    if (item.camasXPallet) parts.push('<strong>1 pallet</strong> = ' + item.camasXPallet + ' camas');
    if (item.cajasXPallet) parts.push('<strong>1 pallet</strong> = ' + item.cajasXPallet + ' cajas');
    if (item.unidadXCaja && item.cajasXPallet) {
      parts.push('<strong>1 pallet</strong> ≈ ' + (item.unidadXCaja * item.cajasXPallet) + ' und');
    }
    $('udmLadder').innerHTML = parts.length
      ? parts.join(' · ')
      : 'Aún sin factores de conversión completos para este SKU.';

    result.classList.add('is-on');
  }

  function lookup(raw) {
    var key = cleanSku(raw);
    var result = $('udmResult');
    var empty = $('udmEmpty');
    if (result) result.classList.remove('is-on');
    if (empty) empty.classList.remove('is-on');
    if (!key) return;
    if (bySku[key]) {
      showItem(bySku[key]);
      return;
    }
    var list = findMatches(key);
    if (list.length === 1) {
      showItem(list[0]);
      return;
    }
    if (list.length > 1) {
      matches = list;
      active = 0;
      paintSuggest();
      return;
    }
    hideSuggest();
    showEmpty(true);
  }

  function stopCamera() {
    if (detectTimer) {
      clearInterval(detectTimer);
      detectTimer = null;
    }
    if (stream) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      stream = null;
    }
    var frame = $('udmScanFrame');
    var video = $('udmVideo');
    if (frame) frame.classList.remove('is-live');
    if (video) video.srcObject = null;
    var btn = $('udmBtnCamera');
    if (btn) btn.textContent = 'Abrir cámara';
  }

  function startDetectLoop(video) {
    if (!detector || !video) return;
    detectTimer = setInterval(function () {
      detector.detect(video).then(function (codes) {
        if (!codes || !codes.length) return;
        var raw = codes[0].rawValue || codes[0].rawData || '';
        if (!raw) return;
        var input = $('udmSkuInput');
        if (input) input.value = raw;
        lookup(raw);
      }).catch(function () { /* noop */ });
    }, 700);
  }

  function toggleCamera() {
    if (stream) {
      stopCamera();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    }).then(function (media) {
      stream = media;
      var video = $('udmVideo');
      var frame = $('udmScanFrame');
      if (!video || !frame) return;
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.play().catch(function () { /* noop */ });
      frame.classList.add('is-live');
      var btn = $('udmBtnCamera');
      if (btn) btn.textContent = 'Cerrar cámara';
      if (global.BarcodeDetector) {
        try {
          detector = new global.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code']
          });
          startDetectLoop(video);
        } catch (e) {
          detector = null;
        }
      }
    }).catch(function () { /* sin cámara */ });
  }

  function onType() {
    var input = $('udmSkuInput');
    if (!input) return;
    var q = cleanSku(input.value);
    if (input.value !== q) input.value = q;
    matches = findMatches(q);
    active = matches.length ? 0 : -1;
    if (q.length < 4) hideSuggest();
    else paintSuggest();
  }

  function bind() {
    indexCatalog();
    var meta = $('udmMeta');
    if (meta) meta.textContent = (catalog().totals.skus || items.length) + ' SKUs Disponible';

    var input = $('udmSkuInput');
    var suggest = $('udmSuggest');
    $('udmBtnLookup') && $('udmBtnLookup').addEventListener('click', function () {
      lookup(input && input.value);
    });
    $('udmBtnCamera') && $('udmBtnCamera').addEventListener('click', toggleCamera);
    $('udmBtnClear') && $('udmBtnClear').addEventListener('click', function () {
      if (input) input.value = '';
      hideSuggest();
      showEmpty(false);
      var result = $('udmResult');
      if (result) result.classList.remove('is-on');
      if (input) input.focus();
    });
    input && input.addEventListener('input', onType);
    input && input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' && matches.length) {
        ev.preventDefault();
        active = Math.min(matches.length - 1, active + 1);
        paintSuggest();
      } else if (ev.key === 'ArrowUp' && matches.length) {
        ev.preventDefault();
        active = Math.max(0, active - 1);
        paintSuggest();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (matches.length && active >= 0) showItem(matches[active]);
        else lookup(input.value);
      } else if (ev.key === 'Escape') {
        hideSuggest();
      }
    });
    suggest && suggest.addEventListener('click', function (ev) {
      var btn = ev.target.closest('button');
      if (!btn) return;
      var i = parseInt(btn.getAttribute('data-i'), 10);
      if (matches[i]) showItem(matches[i]);
    });
    $('udmDockScan') && $('udmDockScan').addEventListener('click', function () {
      if (input) input.focus();
      toggleCamera();
    });
    $('udmDockHome') && $('udmDockHome').addEventListener('click', function () {
      global.location.href = 'index.html';
    });
    $('udmDockList') && $('udmDockList').addEventListener('click', function () {
      if (input) input.value = '';
      matches = items.slice().sort(function (a, b) {
        return String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base' });
      });
      active = 0;
      paintSuggest({ catalog: true });
      if (suggest) suggest.scrollTop = 0;
      if (input) input.focus();
    });

    global.addEventListener('pagehide', stopCamera);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})(typeof window !== 'undefined' ? window : this);
