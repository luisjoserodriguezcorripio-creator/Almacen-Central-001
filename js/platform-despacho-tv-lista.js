/**
 * Presentación pantalla TV — seguimiento validador + resumen gráfico
 */
(function (global) {
  'use strict';

  var esc = global.PanelCore ? global.PanelCore.esc : function (s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };

  var bound = false;
  var mountEl = null;
  var lastSig = '';
  var displayMode = false;
  var pollTimer = null;
  /** null = todas; array YYYY-MM-DD */
  var filterFechas = null;
  /** null = todos; array de ids de estado */
  var filterEstados = null;
  /** null = todas; array de claves de jaula */
  var filterJaulas = null;
  /** null = todos; array de IDC formateados */
  var filterIdcs = null;
  /** null = todas; array de YYYY-MM-DD o "-" sin fecha de entrega */
  var filterEntregas = null;
  /** null = todos; array de claves de cliente (mayúsculas) o "—" sin cliente */
  var filterClientes = null;
  /** null = todos; array de T1, T2, T4 o "-" sin tipo */
  var filterCamiones = null;

  var ETAPA_LABELS = {
    pendiente_carga: 'Pend. por validar',
    en_validacion: 'Validado',
    listo_despacho: 'Cargado'
  };

  var ETAPA_CLS = {
    pendiente_carga: 'pendiente',
    en_validacion: 'validado',
    listo_despacho: 'cargado'
  };

  var KPI_LABELS = {
    pendiente_carga: 'Pendiente',
    en_validacion: 'Validado',
    listo_despacho: 'Camiones cargados'
  };
  var JAULA_CAPACIDAD = 22;

  function DS() {
    return global.PlatformDespachoStore;
  }

  function resolveDisplayMode(opts) {
    if (opts && opts.displayMode != null) return !!opts.displayMode;
    if (global.PlatformDespachoDisplay && global.PlatformDespachoDisplay.isDisplayMode) {
      return global.PlatformDespachoDisplay.isDisplayMode();
    }
    return !!(global.document && global.document.body &&
      global.document.body.classList.contains('desp-display-mode'));
  }

  function shouldShowOnThisPage() {
    return displayMode;
  }

  function estadoHtml(estadoId) {
    var store = DS();
    if (!store) return esc(estadoId || '—');
    var e = store.ESTADOS[estadoId] || { label: estadoId, short: estadoId, color: 'neutral' };
    var icon = store.renderEstadoIconSvg ? store.renderEstadoIconSvg(estadoId) : '';
    return '<span class="desp-lista-present-estado desp-lista-present-estado--' + esc(e.color) + '">' +
      icon + '<span>' + esc(e.short || e.label) + '</span></span>';
  }

  function listaSignature(share, pedidos, counts, resumen, dataUpdatedAt) {
    if (!share || !share.active) return '';
    var rows = (pedidos || []).map(function (p) {
      var store = DS();
      var etapas = store && store.fechasEtapasValidador
        ? store.fechasEtapasValidador(p)
        : {};
      return [p.idc, p.cliente, p.jaula, p.estado, p.validadorAsignado, p.fechaEntrega || '', p.tipoCamion || '',
        (p.cargasEquipo || []).map(function (c) { return c.validador + ':' + c.camiones; }).join(','),
        etapas.pendiente_carga, etapas.en_validacion, etapas.listo_despacho].join(':');
    }).join('|');
    var countSig = counts
      ? [counts.pendiente_carga, counts.en_validacion, counts.listo_despacho,
        counts.cargadoUnidades, counts.totalCamiones, counts.total].join(',')
      : '';
    var valSig = '';
    if (resumen && resumen.filas) {
      valSig = resumen.filas.map(function (r) {
        return r.nombre + ':' + (r.pendiente || 0) + '/' + r.validado + '/' + r.cargado + '/' + (r.camiones || 0) + '@' + (r.ultimaValidacion || '');
      }).join(';');
    }
    return share.updatedAt + '::' + String(dataUpdatedAt || '') + '::' + countSig + '::' + valSig + '::' + rows;
  }

  function fmtDtLista(iso) {
    var store = DS();
    if (store && store.formatFechaDespacho) return store.formatFechaDespacho(iso);
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('es-DO', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Santo_Domingo'
      }).format(new Date(iso));
    } catch (e) {
      return String(iso).slice(0, 16).replace('T', ' ');
    }
  }

  function dayKeyPedido(iso) {
    var store = DS();
    if (!iso) return '';
    if (store && store.dayKeyCalendarioDespacho) return store.dayKeyCalendarioDespacho(iso);
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santo_Domingo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(iso));
    } catch (e) {
      return String(iso).slice(0, 10);
    }
  }

  function registroIso(p) {
    var store = DS();
    var etapas = store && store.fechasEtapasValidador ? store.fechasEtapasValidador(p) : {};
    return etapas.pendiente_carga || p.createdAt || p.updatedAt || '';
  }

  function shortDayLabel(dayKey) {
    if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return dayKey || '';
    var parts = dayKey.split('-');
    return parts[2] + '/' + parts[1];
  }

  var TV_BUILD = 'tv46';
  var filtroAbierto = '';
  var filtroBusqueda = {};
  var filtroScroll = 0;
  var filtroFoco = null;
  var filtroPuntero = false;
  var pdfEnCurso = false;

  /**
   * Primera fecha real de carga (historial → listo_despacho).
   * Nunca usa updatedAt (sync lo pone en "hoy" y metía el histórico del 18/19).
   */
  function cargadoIso(p) {
    if (!p) return '';
    var hist = p.historial || [];
    var earliest = '';
    var i;
    for (i = 0; i < hist.length; i++) {
      var h = hist[i];
      if (!h || !h.at) continue;
      var hacia = h.hacia || h.to || h.estado || '';
      if (hacia !== 'listo_despacho') continue;
      if (!earliest || String(h.at) < String(earliest)) earliest = h.at;
    }
    return earliest;
  }

  /** Día calendario RD (YYYY-MM-DD) — corte estricto para Cargado. */
  function dayKeyCargado(iso) {
    if (!iso) return '';
    var store = DS();
    if (store && store.dayKeyCalendarioDespacho) return store.dayKeyCalendarioDespacho(iso);
    return dayKeyPedido(iso);
  }

  function collectAvailableDays(pedidos) {
    var map = {};
    (pedidos || []).forEach(function (p) {
      var k;
      if (p && p.estado === 'listo_despacho') {
        k = dayKeyCargado(cargadoIso(p));
      } else {
        k = dayKeyPedido(registroIso(p));
      }
      if (k) map[k] = true;
    });
    return Object.keys(map).sort().reverse();
  }

  function todayKeyDespacho() {
    var store = DS();
    if (store && store.hoyCalendarioDespacho) return store.hoyCalendarioDespacho();
    if (store && store.dayKeyCalendarioDespacho) {
      return store.dayKeyCalendarioDespacho(new Date().toISOString());
    }
    return dayKeyPedido(new Date().toISOString());
  }

  function esCargadoDeHoy(p) {
    if (!p || p.estado !== 'listo_despacho') return false;
    var iso = cargadoIso(p);
    if (!iso) return false;
    return dayKeyCargado(iso) === todayKeyDespacho();
  }

  /**
   * Alcance TV diario (calendario America/Santo_Domingo):
   * - Cargado: SOLO marcados listo_despacho con historial del día de hoy → amanece en 0.
   * - Pendiente / Validado: histórico completo.
   * Histórico permanece en BD; no se borra.
   */
  function applyTvDailyScope(pedidos) {
    return (pedidos || []).filter(function (p) {
      if (!p) return false;
      if (p.estado === 'pendiente_carga' || p.estado === 'en_validacion') return true;
      if (p.estado !== 'listo_despacho') return false;
      return esCargadoDeHoy(p);
    });
  }

  function applyTvFilters(pedidos) {
    return (pedidos || []).filter(function (p) {
      if (filterFechas) {
        // La fecha solo afecta Cargado. Pendiente/Validado siempre quedan visibles.
        if (p.estado === 'listo_despacho') {
          var dia = dayKeyCargado(cargadoIso(p));
          if (filterFechas.indexOf(dia) < 0) return false;
        }
      }
      if (filterEstados && filterEstados.indexOf(p.estado) < 0) return false;
      if (filterJaulas) {
        var jaula = jaulaClave(p.jaula) || '—';
        if (filterJaulas.indexOf(jaula) < 0) return false;
      }
      if (filterIdcs) {
        var idc = idcClave(p);
        if (filterIdcs.indexOf(idc) < 0) return false;
      }
      if (filterEntregas) {
        if (filterEntregas.indexOf(entregaClave(p)) < 0) return false;
      }
      if (filterClientes && filterClientes.indexOf(clienteClave(p)) < 0) return false;
      if (filterCamiones && filterCamiones.indexOf(camionClave(p)) < 0) return false;
      return true;
    });
  }

  function filterSummaryLabel(selected, allLabel) {
    if (!selected || !selected.length) return allLabel;
    if (selected.length === 1) return selected[0].label;
    return 'Seleccionado';
  }

  function labelFechaTv(dayKey) {
    if (!dayKey) return '';
    var base = shortDayLabel(dayKey) + '/' + String(dayKey).slice(0, 4);
    return dayKey === todayKeyDespacho() ? ('Hoy · ' + base) : base;
  }

  /** Resumen del botón Fechas: Todos (abierto) o Seleccionado al filtrar. */
  function fechaFilterSummaryLabel(selectedKeys) {
    if (!selectedKeys || !selectedKeys.length) return 'Todos';
    return 'Seleccionado';
  }

  function renderFilterDropdown(opts) {
    var id = opts.id;
    var title = opts.title;
    var summary = opts.summary;
    var items = opts.items || [];
    var search = opts.search
      ? '<input type="search" class="desp-lista-filter-search" data-filter-search="' + esc(id) + '" placeholder="' + esc(opts.searchPlaceholder || 'Buscar…') + '" autocomplete="off">'
      : '';
    return '<div class="desp-lista-filter" data-filter-id="' + esc(id) + '">' +
      '<div class="desp-lista-filter-label">' + esc(title) + '</div>' +
      '<button type="button" class="desp-lista-filter-btn" data-filter-toggle="' + esc(id) + '" aria-expanded="false">' +
      '<span class="desp-lista-filter-summary">' + esc(summary) + '</span><span aria-hidden="true">▾</span></button>' +
      '<div class="desp-lista-filter-menu" hidden data-filter-menu="' + esc(id) + '">' +
      search +
      items.map(function (it) {
        return '<label class="desp-lista-filter-option" data-filter-text="' + esc(it.label) + '">' +
          '<input type="checkbox" data-filter-check="' + esc(id) + '" value="' + esc(it.value) + '"' +
          (it.checked ? ' checked' : '') + '> ' + esc(it.label) + '</label>';
      }).join('') +
      '</div></div>';
  }

  function renderTvFilters(availableDays, pedidosAlcance) {
    var hoy = todayKeyDespacho();
    var fechaItems = [{
      value: 'all',
      label: 'Todos',
      checked: !filterFechas
    }];
    availableDays.forEach(function (d) {
      fechaItems.push({
        value: d,
        label: labelFechaTv(d),
        checked: !filterFechas || filterFechas.indexOf(d) >= 0
      });
    });
    var fechaSummary = !filterFechas ? 'Todos' : (filterFechas.length ? 'Seleccionado' : 'Ninguno');

    var store = DS();
    var estadoItems = [{ value: 'all', label: 'Todos', checked: !filterEstados }];
    (store && store.VALIDADOR_ESTADOS ? store.VALIDADOR_ESTADOS : []).forEach(function (id) {
      var e = store.ESTADOS[id];
      estadoItems.push({
        value: id,
        label: (e && (e.short || e.label)) || id,
        checked: !filterEstados || filterEstados.indexOf(id) >= 0
      });
    });
    var estadoSummaryItems = (filterEstados || []).map(function (id) {
      var e = store && store.ESTADOS[id];
      return { value: id, label: (e && (e.short || e.label)) || id };
    });
    var estadoSummary = !filterEstados
      ? 'Todos'
      : (filterEstados.length ? filterSummaryLabel(estadoSummaryItems, 'Todos') : 'Ninguno');

    var jaulas = collectJaulas(pedidosAlcance);
    var jaulaItems = [{ value: 'all', label: 'Todas', checked: !filterJaulas }];
    jaulas.forEach(function (jaula) {
      jaulaItems.push({
        value: jaula,
        label: jaula === '—' ? 'Sin jaula' : jaula,
        checked: !filterJaulas || filterJaulas.indexOf(jaula) >= 0
      });
    });
    var jaulaSummary = !filterJaulas
      ? 'Todas'
      : (filterJaulas.length === 1
        ? (filterJaulas[0] === '—' ? 'Sin jaula' : filterJaulas[0])
        : (filterJaulas.length ? 'Seleccionado' : 'Ninguna'));

    var idcs = collectIdcs(pedidosAlcance);
    var idcItems = [{ value: 'all', label: 'Todos', checked: !filterIdcs }];
    idcs.forEach(function (idc) {
      idcItems.push({
        value: idc,
        label: idc,
        checked: !filterIdcs || filterIdcs.indexOf(idc) >= 0
      });
    });
    var idcSummary = !filterIdcs
      ? 'Todos'
      : (filterIdcs.length === 1
        ? filterIdcs[0]
        : (filterIdcs.length ? 'Seleccionado' : 'Ninguno'));

    var entregas = collectEntregas(pedidosAlcance);
    var entregaItems = [{
      value: 'all',
      label: 'Seleccionar todos',
      checked: !filterEntregas
    }];
    entregas.forEach(function (d) {
      entregaItems.push({
        value: d,
        label: d === '-' ? '-' : labelFechaTv(d),
        checked: !filterEntregas || filterEntregas.indexOf(d) >= 0
      });
    });
    var entregaSummary = !filterEntregas
      ? 'Seleccionar todos'
      : (filterEntregas.length === 1
        ? (filterEntregas[0] === '-' ? '-' : labelFechaTv(filterEntregas[0]))
        : (filterEntregas.length ? 'Seleccionado' : 'Ninguno'));

    var clienteItems = [{ value: 'all', label: 'Todos', checked: !filterClientes }];
    collectClientes(pedidosAlcance).forEach(function (c) {
      clienteItems.push({
        value: c,
        label: c === '—' ? 'Sin cliente' : c,
        checked: !filterClientes || filterClientes.indexOf(c) >= 0
      });
    });
    var clienteSummary = !filterClientes
      ? 'Todos'
      : (filterClientes.length === 1
        ? (filterClientes[0] === '—' ? 'Sin cliente' : filterClientes[0])
        : (filterClientes.length ? 'Seleccionado' : 'Ninguno'));

    var camionItems = [{ value: 'all', label: 'Todos', checked: !filterCamiones }];
    ((store && store.TIPOS_CAMION) || []).concat('-').forEach(function (t) {
      camionItems.push({
        value: t,
        label: t === '-' ? 'Sin tipo' : t,
        checked: !filterCamiones || filterCamiones.indexOf(t) >= 0
      });
    });
    var camionSummary = !filterCamiones
      ? 'Todos'
      : (filterCamiones.length
        ? filterCamiones.map(function (t) { return t === '-' ? 'Sin tipo' : t; }).join(', ')
        : 'Ninguno');

    return {
      fecha: renderFilterDropdown({
        id: 'fecha',
        title: 'Fechas',
        summary: fechaSummary,
        items: fechaItems
      }),
      estado: renderFilterDropdown({
        id: 'estado',
        title: 'Estado',
        summary: estadoSummary,
        items: estadoItems
      }),
      jaula: renderFilterDropdown({
        id: 'jaula',
        title: 'Jaula',
        summary: jaulaSummary,
        items: jaulaItems
      }),
      idc: renderFilterDropdown({
        id: 'idc',
        title: 'IDC',
        summary: idcSummary,
        items: idcItems,
        search: true,
        searchPlaceholder: 'Buscar IDC…'
      }),
      entrega: renderFilterDropdown({
        id: 'entrega',
        title: 'Entrega',
        summary: entregaSummary,
        items: entregaItems
      }),
      cliente: renderFilterDropdown({
        id: 'cliente',
        title: 'Cliente',
        summary: clienteSummary,
        items: clienteItems,
        search: true,
        searchPlaceholder: 'Buscar cliente…'
      }),
      camion: renderFilterDropdown({
        id: 'camion',
        title: 'Tipo de camión',
        summary: camionSummary,
        items: camionItems
      })
    };
  }

  function entregaClave(p) {
    var store = DS();
    var raw = store && store.formatFechaEntrega
      ? store.formatFechaEntrega(p && p.fechaEntrega)
      : String((p && p.fechaEntrega) || '').trim();
    var m = /^(\d{2})-([A-Za-z]{3})-(\d{2})$/.exec(raw);
    if (!m) return '-';
    var meses = { Ene: '01', Feb: '02', Mar: '03', Abr: '04', May: '05', Jun: '06', Jul: '07', Ago: '08', Sep: '09', Oct: '10', Nov: '11', Dic: '12' };
    var mes = meses[m[2]];
    if (!mes) return '-';
    return '20' + m[3] + '-' + mes + '-' + m[1];
  }

  function collectEntregas(pedidos) {
    var map = {};
    var sinFecha = false;
    (pedidos || []).forEach(function (p) {
      var k = entregaClave(p);
      if (k === '-') sinFecha = true;
      else map[k] = true;
    });
    var dias = Object.keys(map).sort().reverse();
    if (sinFecha) dias.push('-');
    return dias;
  }

  /** "gramoS", "Gramos" y "GRAMOS" son el mismo cliente en el filtro. */
  function clienteClave(p) {
    return String((p && p.cliente) || '').trim().toUpperCase().replace(/\s+/g, ' ') || '—';
  }

  function collectClientes(pedidos) {
    var map = {};
    (pedidos || []).forEach(function (p) { map[clienteClave(p)] = true; });
    return Object.keys(map).sort(function (a, b) {
      if (a === '—') return 1;
      if (b === '—') return -1;
      return a.localeCompare(b, 'es', { numeric: true });
    });
  }

  function camionClave(p) {
    var store = DS();
    return (store && store.normalizeTipoCamion ? store.normalizeTipoCamion(p && p.tipoCamion) : '') || '-';
  }

  function idcClave(p) {
    var store = DS();
    var raw = p && p.idc ? p.idc : '';
    return store && store.formatIdc ? store.formatIdc(raw) : String(raw || '').trim();
  }

  function collectIdcs(pedidos) {
    var map = {};
    (pedidos || []).forEach(function (p) {
      var key = idcClave(p);
      if (key) map[key] = true;
    });
    return Object.keys(map).sort(function (a, b) {
      return a.localeCompare(b, 'es', { numeric: true });
    });
  }

  function collectJaulas(pedidos) {
    var map = {};
    (pedidos || []).forEach(function (p) {
      var key = jaulaClave(p && p.jaula) || '—';
      map[key] = true;
    });
    return Object.keys(map).sort(function (a, b) {
      if (a === '—') return 1;
      if (b === '—') return -1;
      return a.localeCompare(b, 'es', { numeric: true });
    });
  }

  function filtroCss(valor) {
    return String(valor || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function fijarEncabezadoTabla() {
    if (!mountEl) return;
    var wrap = mountEl.querySelector('.desp-lista-present-table-wrap');
    var table = wrap && wrap.querySelector('.desp-lista-present-table');
    var thead = table && table.querySelector('thead');
    if (!wrap || !table || !thead || !wrap.parentNode) return;
    var head = document.createElement('table');
    head.className = table.className + ' desp-lista-present-table-head';
    head.setAttribute('aria-hidden', 'true');
    var cols = table.querySelector('colgroup');
    if (cols) head.appendChild(cols.cloneNode(true));
    head.appendChild(thead.cloneNode(true));
    wrap.parentNode.insertBefore(head, wrap);
    wrap.classList.add('desp-lista-present-table-wrap--sin-head');
    head.style.width = wrap.clientWidth + 'px';
  }

  function capturarFiltroUi() {
    filtroFoco = null;
    if (!mountEl) return;
    var abierto = mountEl.querySelector('[data-filter-menu]:not([hidden])');
    filtroAbierto = abierto ? (abierto.getAttribute('data-filter-menu') || '') : '';
    filtroScroll = abierto ? abierto.scrollTop : 0;
    mountEl.querySelectorAll('[data-filter-search]').forEach(function (input) {
      filtroBusqueda[input.getAttribute('data-filter-search')] = input.value;
    });
    var active = global.document.activeElement;
    if (!active || !mountEl.contains(active)) return;
    if (active.getAttribute('data-filter-search')) {
      filtroFoco = {
        tipo: 'search',
        id: active.getAttribute('data-filter-search'),
        start: active.selectionStart,
        end: active.selectionEnd
      };
    } else if (active.getAttribute('data-filter-check')) {
      filtroFoco = {
        tipo: 'check',
        id: active.getAttribute('data-filter-check'),
        value: active.value
      };
    } else if (active.getAttribute('data-filter-toggle')) {
      filtroFoco = { tipo: 'btn', id: active.getAttribute('data-filter-toggle') };
    }
  }

  function aplicarBusquedaFiltro(input) {
    var q = String(input.value || '').trim().toLowerCase();
    var menu = input.closest('[data-filter-menu]');
    if (!menu) return;
    menu.querySelectorAll('.desp-lista-filter-option').forEach(function (opt) {
      var text = String(opt.getAttribute('data-filter-text') || opt.textContent || '').toLowerCase();
      var isAll = !!(opt.querySelector('input') && opt.querySelector('input').value === 'all');
      opt.hidden = !!(q && !isAll && text.indexOf(q) < 0);
    });
  }

  function restaurarFiltroUi() {
    if (!mountEl || !filtroAbierto) return;
    var menu = mountEl.querySelector('[data-filter-menu="' + filtroCss(filtroAbierto) + '"]');
    var btn = mountEl.querySelector('[data-filter-toggle="' + filtroCss(filtroAbierto) + '"]');
    if (!menu) return;
    menu.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    var search = mountEl.querySelector('[data-filter-search="' + filtroCss(filtroAbierto) + '"]');
    if (search && filtroBusqueda[filtroAbierto]) {
      search.value = filtroBusqueda[filtroAbierto];
      aplicarBusquedaFiltro(search);
    }
    menu.scrollTop = filtroScroll || 0;
    var foco = null;
    if (filtroFoco && filtroFoco.tipo === 'search') {
      foco = mountEl.querySelector('[data-filter-search="' + filtroCss(filtroFoco.id) + '"]');
    } else if (filtroFoco && filtroFoco.tipo === 'check') {
      foco = mountEl.querySelector('[data-filter-check="' + filtroCss(filtroFoco.id) + '"][value="' + filtroCss(filtroFoco.value) + '"]');
    } else if (filtroFoco && filtroFoco.tipo === 'btn') {
      foco = mountEl.querySelector('[data-filter-toggle="' + filtroCss(filtroFoco.id) + '"]');
    }
    if (foco && foco.focus) {
      try { foco.focus({ preventScroll: true }); } catch (e) { foco.focus(); }
      if (filtroFoco.tipo === 'search' && foco.setSelectionRange) {
        var start = filtroFoco.start == null ? foco.value.length : filtroFoco.start;
        var end = filtroFoco.end == null ? start : filtroFoco.end;
        foco.setSelectionRange(start, end);
      }
    }
    reservarEspacioMenu();
  }

  function filtroEscribiendo() {
    if (filtroPuntero || pdfEnCurso) return true;
    var active = global.document && global.document.activeElement;
    return !!(active && mountEl && mountEl.contains(active) && active.getAttribute('data-filter-search'));
  }

  function asignarFiltro(id, next) {
    if (id === 'fecha') filterFechas = next;
    if (id === 'estado') filterEstados = next;
    if (id === 'jaula') filterJaulas = next;
    if (id === 'idc') filterIdcs = next;
    if (id === 'entrega') filterEntregas = next;
    if (id === 'cliente') filterClientes = next;
    if (id === 'camion') filterCamiones = next;
  }

  /** Enter en el buscador: filtra por lo que quedó visible. Vacío = todos; sin coincidencias no cambia nada. */
  function aplicarBusquedaConEnter(input, share, data) {
    var id = input.getAttribute('data-filter-search');
    var menu = input.closest('[data-filter-menu]');
    if (!menu) return;
    aplicarBusquedaFiltro(input);
    var next = null;
    if (String(input.value || '').trim()) {
      next = Array.prototype.slice.call(menu.querySelectorAll('.desp-lista-filter-option:not([hidden]) [data-filter-check]'))
        .map(function (b) { return b.value; })
        .filter(function (v) { return v !== 'all'; });
      if (!next.length) return;
    }
    asignarFiltro(id, next);
    input.value = '';
    filtroBusqueda[id] = '';
    menu.hidden = true;
    filtroAbierto = '';
    lastSig = '';
    renderMount(share, data);
  }

  function nombrePdfEstatus() {
    var d = new Date();
    function z(n) { return (n < 10 ? '0' : '') + n; }
    return 'Estatus de Jaula ' + z(d.getDate()) + '-' + z(d.getMonth() + 1) + '-' + d.getFullYear() + '.pdf';
  }

  function cargarScriptPdf(src) {
    return new Promise(function (resolve, reject) {
      var existente = document.querySelector('script[src="' + src + '"]');
      if (existente) {
        if (existente.getAttribute('data-listo') === '1') resolve();
        else existente.addEventListener('load', function () { resolve(); });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () {
        s.setAttribute('data-listo', '1');
        resolve();
      };
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function asegurarLibreriasPdf() {
    var htmlListo = typeof global.html2canvas === 'function'
      ? Promise.resolve()
      : cargarScriptPdf('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
    return htmlListo.then(function () {
      if (global.jspdf && global.jspdf.jsPDF) return;
      return cargarScriptPdf('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');
    });
  }

  function capturarFranjasPdf() {
    var main = mountEl && mountEl.querySelector('.desp-lista-main-col');
    var inner = mountEl && mountEl.querySelector('.desp-lista-present-inner');
    if (!main || !inner) return Promise.reject(new Error('sin tablero'));
    var estilo = global.getComputedStyle(inner);
    var copia = main.cloneNode(true);
    copia.setAttribute('data-pdf-copia', '1');
    ['--desp-table-fs', '--desp-badge-h', '--desp-etapa-h', '--desp-row-gap', '--desp-side-w', '--desp-fecha-w'].forEach(function (nombre) {
      copia.style.setProperty(nombre, estilo.getPropertyValue(nombre));
    });
    copia.style.position = 'fixed';
    copia.style.left = '0';
    copia.style.top = '0';
    copia.style.width = Math.ceil(main.getBoundingClientRect().width) + 'px';
    copia.style.height = 'auto';
    copia.style.maxHeight = 'none';
    copia.style.overflow = 'visible';
    copia.style.zIndex = '40';
    copia.style.background = '#06101f';
    var wrapCopia = copia.querySelector('.desp-lista-present-table-wrap');
    if (wrapCopia) {
      wrapCopia.style.overflow = 'visible';
      wrapCopia.style.height = 'auto';
      wrapCopia.style.maxHeight = 'none';
      wrapCopia.style.flex = 'none';
    }
    var footCopia = copia.querySelector('tfoot');
    if (footCopia) footCopia.style.display = 'none';
    document.body.appendChild(copia);
    function quitarCopia() {
      if (copia && copia.parentNode) copia.parentNode.removeChild(copia);
    }
    var anchoCopia = Math.ceil(copia.scrollWidth);
    var altoCopia = Math.ceil(copia.scrollHeight);
    return global.html2canvas(copia, {
      backgroundColor: '#06101f',
      scale: 2,
      useCORS: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      width: anchoCopia,
      height: altoCopia,
      windowWidth: anchoCopia,
      windowHeight: altoCopia
    }).then(function (canvas) {
      quitarCopia();
      return canvas;
    }, function (err) {
      quitarCopia();
      throw err;
    });
  }

  function bindDescargaPdf() {
    if (!mountEl) return;
    var btn = mountEl.querySelector('[data-descargar-pdf]');
    if (!btn) return;
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (btn.disabled || pdfEnCurso) return;
      pdfEnCurso = true;
      btn.disabled = true;
      btn.textContent = 'Preparando…';
      asegurarLibreriasPdf().then(function () {
        if (!global.html2canvas || !global.jspdf || !global.jspdf.jsPDF) {
          throw new Error('librerias');
        }
        return capturarFranjasPdf();
      }).then(function (canvas) {
        var img = canvas.toDataURL('image/jpeg', 0.92);
        var doc = new global.jspdf.jsPDF({
          orientation: canvas.width >= canvas.height ? 'landscape' : 'portrait',
          unit: 'px',
          format: [canvas.width, canvas.height],
          hotfixes: ['px_scaling']
        });
        doc.addImage(img, 'JPEG', 0, 0, canvas.width, canvas.height);
        doc.save(nombrePdfEstatus());
      }).catch(function () {
        btn.textContent = 'No se pudo';
        global.setTimeout(function () {
          if (btn.isConnected) btn.textContent = 'Descargar PDF';
        }, 1800);
      }).then(function () {
        pdfEnCurso = false;
        var actual = mountEl && mountEl.querySelector('[data-descargar-pdf]');
        if (actual) {
          actual.disabled = false;
          if (actual.textContent === 'Preparando…' || actual.textContent === 'No se pudo') {
            if (actual.textContent === 'Preparando…') actual.textContent = 'Descargar PDF';
          }
        }
        refreshFromStore();
      });
    });
  }

  function bindTvFilters(share, data) {
    if (!mountEl) return;
    mountEl.querySelectorAll('[data-filter-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var id = btn.getAttribute('data-filter-toggle');
        var menu = mountEl.querySelector('[data-filter-menu="' + id + '"]');
        var open = menu && !menu.hidden;
        mountEl.querySelectorAll('[data-filter-menu]').forEach(function (m) { m.hidden = true; });
        mountEl.querySelectorAll('[data-filter-toggle]').forEach(function (b) {
          b.setAttribute('aria-expanded', 'false');
        });
        if (menu && !open) {
          menu.hidden = false;
          btn.setAttribute('aria-expanded', 'true');
          filtroAbierto = id;
        } else {
          filtroAbierto = '';
          refreshFromStore();
        }
        reservarEspacioMenu();
      });
    });
    mountEl.querySelectorAll('[data-filter-check]').forEach(function (input) {
      input.addEventListener('change', function () {
        var id = input.getAttribute('data-filter-check');
        var boxes = Array.prototype.slice.call(
          mountEl.querySelectorAll('[data-filter-check="' + id + '"]')
        );
        var items = boxes.filter(function (b) { return b.value !== 'all'; });
        var allBox = boxes.filter(function (b) { return b.value === 'all'; })[0];
        if (input.value === 'all') {
          items.forEach(function (b) { b.checked = input.checked; });
        } else if (allBox) {
          allBox.checked = items.length > 0 && items.every(function (b) { return b.checked; });
        }
        var selected = items.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
        var next = (allBox && allBox.checked) ? null : selected;
        asignarFiltro(id, next);
        lastSig = '';
        renderMount(share, data);
      });
    });
    mountEl.querySelectorAll('[data-filter-search]').forEach(function (input) {
      input.addEventListener('input', function () {
        filtroBusqueda[input.getAttribute('data-filter-search')] = input.value;
        aplicarBusquedaFiltro(input);
      });
      input.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter' || ev.isComposing) return;
        ev.preventDefault();
        aplicarBusquedaConEnter(input, share, data);
      });
      input.addEventListener('click', function (ev) { ev.stopPropagation(); });
      input.addEventListener('blur', function () {
        global.setTimeout(function () { refreshFromStore(); }, 0);
      });
    });
    reservarEspacioMenu();
  }

  function ajustarMenuFiltro() {
    if (!mountEl) return;
    var menu = mountEl.querySelector('[data-filter-menu]:not([hidden])');
    if (!menu) return;
    var filtro = menu.closest('.desp-lista-filter');
    var anchoFiltro = filtro ? Math.ceil(filtro.getBoundingClientRect().width) : 0;
    menu.style.right = 'auto';
    menu.style.left = '0px';
    menu.style.transform = 'none';
    menu.style.width = 'max-content';
    menu.style.minWidth = anchoFiltro ? anchoFiltro + 'px' : '100%';
    menu.style.maxWidth = Math.max(160, global.innerWidth - 16) + 'px';
    var rect = menu.getBoundingClientRect();
    var margen = 8;
    var desplazamiento = 0;
    if (rect.right > global.innerWidth - margen) desplazamiento = (global.innerWidth - margen) - rect.right;
    if (rect.left + desplazamiento < margen) desplazamiento = margen - rect.left;
    if (desplazamiento) menu.style.left = Math.round(desplazamiento) + 'px';
  }

  function reservarEspacioMenu() {
    if (!mountEl) return;
    ajustarMenuFiltro();
    var prod = mountEl.querySelector('.desp-lista-prod-side');
    var abierto = mountEl.querySelector('[data-filter-menu]:not([hidden])');
    if (!prod) return;
    if (!abierto) {
      prod.style.marginTop = '';
      return;
    }
    prod.style.marginTop = Math.ceil(abierto.getBoundingClientRect().height + 8) + 'px';
  }

  function horasEnJaula(iso) {
    if (!iso) return null;
    var ms = Date.now() - new Date(iso).getTime();
    if (isNaN(ms) || ms < 0) ms = 0;
    return Math.floor(ms / 3600000);
  }

  function renderTableFoot(counts, updatedAt) {
    if (!counts) return '';
    var syncLbl = updatedAt ? fmtDtLista(updatedAt) : '—';
    return '<tfoot><tr class="desp-lista-present-foot">' +
      '<td colspan="9">' +
      '<span class="desp-lista-present-foot-item">IDC visibles: <strong>' + esc(String(counts.total || 0)) + '</strong></span>' +
      '<span class="desp-lista-present-foot-item">Pendiente: <strong>' + esc(String(counts.pendiente_carga || 0)) + '</strong></span>' +
      '<span class="desp-lista-present-foot-item">Validado: <strong>' + esc(String(counts.en_validacion || 0)) + '</strong></span>' +
      '<span class="desp-lista-present-foot-item">Cargado: <strong>' + esc(String(counts.listo_despacho || 0)) + ' IDC</strong></span>' +
      '<span class="desp-lista-present-foot-item desp-lista-present-foot-sync" title="Última actualización de datos">Actualizado: ' + esc(syncLbl) + '</span>' +
      '</td></tr></tfoot>';
  }

  function renderTableRows(pedidos) {
    if (!pedidos.length) {
      var vacio = (filterFechas || filterEstados || filterJaulas || filterIdcs || filterEntregas ||
        filterClientes || filterCamiones)
        ? 'Sin IDC con ese filtro.'
        : 'Sin IDC registrados todavía.';
      return '<tr><td colspan="9" class="desp-lista-present-empty">' + vacio + '</td></tr>';
    }
    return pedidos.map(function (p) {
      var store = DS();
      var idc = store ? store.formatIdc(p.idc) : p.idc;
      var cliente = p.cliente ? String(p.cliente).trim() : '—';
      var validador = p.validadorAsignado ? String(p.validadorAsignado).trim() : '—';
      if (!validador) validador = '—';
      var fechaEntrega = store && store.formatFechaEntrega
        ? store.formatFechaEntrega(p.fechaEntrega)
        : String(p.fechaEntrega || '').trim();
      if (!fechaEntrega) fechaEntrega = '-';
      var regIso = p.estado === 'listo_despacho' ? (cargadoIso(p) || registroIso(p)) : registroIso(p);
      var horas = horasEnJaula(regIso);
      var agingCls = 'desp-lista-present-aging' + (horas != null && horas >= 24 ? ' is-old' : '');
      return '<tr>' +
        '<td class="desp-lista-present-registro">' + esc(regIso ? fmtDtLista(regIso) : '—') + '</td>' +
        '<td class="' + agingCls + '">' + (horas == null ? '—' : esc(String(Math.floor(horas / 24))) + ' d') + '</td>' +
        '<td class="desp-lista-present-idc">' + esc(idc) + '</td>' +
        '<td class="desp-lista-present-cliente">' + esc(cliente) + '</td>' +
        '<td class="desp-lista-present-jaula">' + esc(p.jaula || '—') + '</td>' +
        '<td class="desp-lista-present-validador">' +
        '<span class="desp-lista-present-validador-pill">' + esc(validador) + '</span></td>' +
        '<td class="desp-lista-present-camion">' + esc(camionClave(p)) + '</td>' +
        '<td class="desp-lista-present-carga">' + esc(fechaEntrega) + '</td>' +
        '<td class="desp-lista-present-estado-cell-only">' + estadoHtml(p.estado) + '</td>' +
        '</tr>';
    }).join('');
  }

  function jaulaClave(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  }

  /** Jaulas cuyo nombre empieza por VALOR 0 (VALOR 0, VALOR 0 1FT, etc.). */
  function jaulaIniciaValor0(raw) {
    return jaulaClave(raw).indexOf('VALOR 0') === 0;
  }

  /** Camiones cargados de la TV: no suma los IDC cargados en jaulas VALOR 0. */
  function sinCargadosValor0(pedidos) {
    return (pedidos || []).filter(function (p) {
      return !(p && p.estado === 'listo_despacho' && jaulaIniciaValor0(p.jaula));
    });
  }

  /** Jaulas distintas en pendiente y validado. Cargado libera la jaula. */
  function ocupacionJaulas(pedidos) {
    var seen = {};
    var ocupadas = 0;
    (pedidos || []).forEach(function (p) {
      if (!p || (p.estado !== 'pendiente_carga' && p.estado !== 'en_validacion')) return;
      var key = jaulaClave(p.jaula);
      if (!key || seen[key]) return;
      seen[key] = true;
      ocupadas += 1;
    });
    var cap = JAULA_CAPACIDAD;
    var pct = cap ? Math.round((ocupadas / cap) * 100) : 0;
    var libres = cap - ocupadas;
    if (libres < 0) libres = 0;
    return { ocupadas: ocupadas, libres: libres, capacidad: cap, pct: pct, full: pct >= 100 };
  }

  function renderJaulaPie(occ) {
    var used = occ.full ? 100 : Math.max(0, Math.min(100, (occ.ocupadas / occ.capacidad) * 100));
    var free = occ.full ? 0 : (100 - used);
    var usedDash = used.toFixed(1) + ' ' + (100 - used).toFixed(1);
    var freeDash = free.toFixed(1) + ' ' + (100 - free).toFixed(1);
    var freeOffset = (25 - used).toFixed(1);
    var stroke = occ.full ? '#f87171' : '#38bdf8';
    return '<article class="desp-lista-jaula-card' + (occ.full ? ' is-full' : '') + '" aria-label="Capacidad de ' + esc(String(occ.capacidad)) + ' Jaulas">' +
      '<h2 class="desp-lista-jaula-title">Capacidad de ' + esc(String(occ.capacidad)) + ' Jaulas</h2>' +
      '<div class="desp-lista-jaula-body">' +
      '<svg class="desp-lista-jaula-donut" viewBox="0 0 42 42" aria-hidden="true">' +
      '<circle cx="21" cy="21" r="15.915" fill="none" stroke="#334155" stroke-width="6.2"></circle>' +
      '<circle class="occ" cx="21" cy="21" r="15.915" fill="none" stroke="' + stroke + '" stroke-width="6.2" ' +
      'stroke-dasharray="' + usedDash + '" stroke-dashoffset="25"></circle>' +
      (free > 0.4
        ? '<circle cx="21" cy="21" r="15.915" fill="none" stroke="#94a3b8" stroke-width="6.2" stroke-dasharray="' +
          freeDash + '" stroke-dashoffset="' + freeOffset + '"></circle>'
        : '') +
      '<text x="21" y="23" text-anchor="middle" fill="#f8fafc" font-size="7.4" font-weight="800" font-family="DM Sans, sans-serif">' +
      esc(String(occ.pct)) + '%</text></svg>' +
      '<div class="desp-lista-jaula-copy">' +
      '<p class="desp-lista-jaula-free">' + esc(String(occ.libres)) + ' Jaulas libres</p>' +
      '<p class="desp-lista-jaula-used">' + esc(String(occ.ocupadas)) + ' Jaulas ocupadas</p>' +
      '</div></div></article>';
  }

  function renderKpiCards(pedidos, jaulaPedidos) {
    if (!displayMode) return '';
    var store = DS();
    if (!store) return '';
    var counts = store.countResumenValidador
      ? store.countResumenValidador(sinCargadosValor0(pedidos || []))
      : { total: 0 };
    return '<div class="desp-lista-present-kpis" role="group" aria-label="Totales por estado">' +
      store.VALIDADOR_ESTADOS.map(function (id) {
        var e = store.ESTADOS[id];
        var icon = store.renderEstadoIconSvg ? store.renderEstadoIconSvg(id, { compact: true }) : '';
        var lbl = KPI_LABELS[id] || e.kpiLabel || e.short || e.label;
        var kpiCls = id === 'pendiente_carga' ? 'pendiente' : (id === 'en_validacion' ? 'validado' : 'cargado');
        var num = counts[id] || 0;
        var title = id === 'listo_despacho'
          ? 'Camiones cargados del día actual (histórico queda en BD)'
          : (id === 'en_validacion' ? 'IDC validados (histórico)' : 'IDC pendientes por validar (histórico)');
        if (id === 'listo_despacho') {
          num = counts.listo_despacho || 0;
          title = num + ' IDC cargados (solo hoy)';
        }
        return '<div class="desp-lista-present-kpi desp-lista-present-kpi--' + esc(kpiCls) + '">' +
          '<div class="desp-lista-present-kpi-tot">' +
          (icon ? '<span class="desp-lista-present-kpi-iconbox" aria-hidden="true">' + icon + '</span>' : '') +
          '<span class="desp-lista-present-kpi-num" title="' + esc(title) + '">' + esc(String(num)) + '</span>' +
          '<span class="desp-lista-present-kpi-lbl" title="' + esc(title) + '">' + esc(lbl) + '</span></div>' +
          listaCamionKpi(pedidos, id) +
          '</div>';
      }).join('') +
      renderJaulaPie(ocupacionJaulas(jaulaPedidos || pedidos)) +
      '</div>';
  }

  /** T1, T2, T4 y - dentro del indicador. Cuenta los IDC de ese estado que se están viendo. */
  function listaCamionKpi(pedidos, estado) {
    var cuenta = { T1: 0, T2: 0, T4: 0, '-': 0 };
    (pedidos || []).forEach(function (p) {
      if (!p || p.estado !== estado) return;
      if (estado === 'listo_despacho' && jaulaIniciaValor0(p.jaula)) return;
      cuenta[camionClave(p)] += 1;
    });
    return '<span class="desp-lista-kpi-camiones">' + ['T1', 'T2', 'T4', '-'].map(function (t) {
      return '<span class="desp-lista-kpi-camion desp-lista-kpi-camion--' + (t === '-' ? 'sin' : t.toLowerCase()) + '">' +
        '<i>' + t + '</i><b>' + esc(String(cuenta[t])) + '</b></span>';
    }).join('') + '</span>';
  }

  /** Menos de 3 rojo, de 3 a 6 amarillo, 7 o más verde. El ancho de la barra es 10 IDC. */
  function tonoProd(n) {
    if (n < 3) return 'bajo';
    if (n < 7) return 'medio';
    return 'alto';
  }

  function renderProdCamionBar(r) {
    var c = r.cargado != null ? r.cargado : 0;
    if (c <= 0) return '';
    var width = Math.min(100, Math.round((c / 10) * 100));
    return '<div class="desp-lista-prod-stack" role="img" aria-label="' +
      esc(r.nombre) + ': ' + c + ' IDC cargados">' +
      '<span class="desp-lista-prod-seg desp-lista-prod-seg--' + tonoProd(c) + '" data-prod-w="' + width + '"></span></div>';
  }

  function nombreAsignadoTv(p) {
    var store = DS();
    var raw = p && p.validadorAsignado ? String(p.validadorAsignado).trim() : '';
    var sin = store && store.VALIDADOR_SIN_ASIGNAR ? store.VALIDADOR_SIN_ASIGNAR : 'No asignado';
    if (!raw || raw === sin || raw === '—' || /^no asignado$/i.test(raw)) return sin;
    return raw;
  }

  function buildProdFilasCompletas(pedidos) {
    var byName = {};
    (pedidos || []).forEach(function (p) {
      if (!p || p.estado !== 'listo_despacho') return;
      var nombre = nombreAsignadoTv(p);
      if (!byName[nombre]) byName[nombre] = { nombre: nombre, pendiente: 0, validado: 0, cargado: 0 };
      byName[nombre].cargado += 1;
    });
    return Object.keys(byName).map(function (n) { return byName[n]; });
  }

  function renderProdSide(pedidos) {
    var store = DS();
    if (!store || !store.resumenPorValidador) {
      return '<aside class="desp-lista-prod-side" aria-label="Productividad Validadores">' +
        '<h2 class="desp-lista-prod-title">Productividad Validadores</h2>' +
        '<p class="desp-lista-prod-empty">Sin datos</p></aside>';
    }
    var filas = buildProdFilasCompletas(pedidos).filter(function (r) {
      return (r.cargado || 0) > 0;
    });
    filas.sort(function (a, b) {
      var diff = (b.cargado || 0) - (a.cargado || 0);
      if (diff) return diff;
      return String(a.nombre).localeCompare(String(b.nombre), 'es');
    });
    var cards = filas.map(function (r) {
      var n = r.cargado || 0;
      return '<div class="desp-lista-prod-person desp-lista-prod-person--' + tonoProd(n) + '">' +
        '<div class="desp-lista-prod-head">' +
        '<div class="desp-lista-prod-name">' + esc(r.nombre) + '</div>' +
        '<div class="desp-lista-prod-num">' + esc(String(n)) + '</div></div>' +
        renderProdCamionBar(r) +
        '</div>';
    }).join('');
    if (!cards) {
      cards = '<p class="desp-lista-prod-empty">Sin IDC cargados.</p>';
    }
    return '<aside class="desp-lista-prod-side" aria-label="Productividad Validadores">' +
      '<h2 class="desp-lista-prod-title">Productividad Validadores</h2>' +
      '<div class="desp-lista-prod-list">' + cards + '</div>' +
      '</aside>';
  }

  function renderMount(share, data) {
    if (!mountEl) return;
    if (!shouldShowOnThisPage() || !share || !share.active) {
      mountEl.hidden = true;
      mountEl.setAttribute('aria-hidden', 'true');
      mountEl.innerHTML = '';
      if (global.document && global.document.body) {
        global.document.body.classList.remove('desp-live-lista-on');
      }
      lastSig = '';
      return;
    }

    capturarFiltroUi();
    var wrapPrev = mountEl.querySelector('.desp-lista-present-table-wrap');
    var scrollTabla = wrapPrev ? wrapPrev.scrollTop : 0;
    data = data || (DS() ? DS().load() : { pedidos: [] });
    var allPedidos = DS() ? DS().getPedidosVisiblesValidador(data.pedidos) : [];
    var scopedPedidos = applyTvDailyScope(allPedidos);
    var availableDays = collectAvailableDays(scopedPedidos);
    var pedidos = applyTvFilters(scopedPedidos);
    var pedidosCargados = sinCargadosValor0(pedidos);
    var counts = DS() && DS().countResumenValidador ? DS().countResumenValidador(pedidos) : null;
    if (counts && DS().countResumenValidador) {
      counts.listo_despacho = DS().countResumenValidador(pedidosCargados).listo_despacho || 0;
    }
    var resumen = DS() && DS().resumenPorValidador ? DS().resumenPorValidador(pedidos) : null;
    var filters = renderTvFilters(availableDays, scopedPedidos);

    mountEl.hidden = false;
    mountEl.setAttribute('aria-hidden', 'false');
    document.body.classList.add('desp-live-lista-on');

    mountEl.innerHTML =
      '<div class="desp-lista-present-shell" data-tv-build="' + esc(TV_BUILD) + '">' +
      '<div class="desp-lista-present-inner desp-lista-present-layout-v2">' +
      '<div class="desp-lista-main-col">' +
      renderKpiCards(pedidos, scopedPedidos) +
      '<div class="desp-lista-present-table-wrap">' +
      '<table class="desp-lista-present-table" aria-label="Lista IDC en seguimiento validador">' +
      '<colgroup><col class="desp-lista-present-col-reg"><col class="desp-lista-present-col-aging">' +
      '<col class="desp-lista-present-col-idc">' +
      '<col class="desp-lista-present-col-cliente"><col class="desp-lista-present-col-jaula">' +
      '<col class="desp-lista-present-col-validador"><col class="desp-lista-present-col-camion"><col class="desp-lista-present-col-carga">' +
      '<col class="desp-lista-present-col-estado"></colgroup>' +
      '<thead><tr>' +
      '<th>Registro IDC</th><th class="desp-lista-present-th-aging">Aging</th>' +
      '<th>IDC</th><th>Cliente</th><th>Jaula</th><th>Validador</th><th class="desp-lista-present-th-camion" title="Tipo de camión">Camión</th>' +
      '<th class="desp-lista-present-th-entrega">Entrega</th><th class="desp-lista-present-th-estado">Estado</th>' +
      '</tr></thead>' +
      '<tbody>' + renderTableRows(pedidos) + '</tbody>' +
      renderTableFoot(counts, data.updatedAt) +
      '</table></div></div>' +
      '<div class="desp-lista-side-col">' +
      '<div class="desp-lista-filters-stack">' +
      '<div class="desp-lista-filter-pair desp-lista-filter-pair-fechas">' +
      '<div class="desp-lista-filter-fecha">' + filters.fecha + '</div>' +
      '<div class="desp-lista-filter-entrega">' + filters.entrega + '</div>' +
      '</div>' +
      '<div class="desp-lista-filter-pair desp-lista-filter-trio">' +
      '<div class="desp-lista-filter-estado">' + filters.estado + '</div>' +
      '<div class="desp-lista-filter-cliente">' + filters.cliente + '</div>' +
      '<div class="desp-lista-filter-camion">' + filters.camion + '</div>' +
      '</div>' +
      '<div class="desp-lista-filter-pair desp-lista-filter-pair-idc">' +
      '<div class="desp-lista-filter-jaula">' + filters.jaula + '</div>' +
      '<div class="desp-lista-filter-idc">' + filters.idc + '</div>' +
      '<div class="desp-lista-filter-pdf">' +
      '<div class="desp-lista-filter">' +
      '<div class="desp-lista-filter-label">IDC</div>' +
      '<button type="button" class="btn-descargar-pdf" data-descargar-pdf>Descargar PDF</button>' +
      '</div></div>' +
      '</div>' +
      '</div>' +
      renderProdSide(pedidosCargados) +
      '</div></div></div>';

    /* La pantalla bloquea style="" en el HTML; el ancho se aplica desde el script. */
    mountEl.querySelectorAll('[data-prod-w]').forEach(function (el) {
      el.style.width = el.getAttribute('data-prod-w') + '%';
    });

    bindTvFilters(share, data);
    bindDescargaPdf();
    restaurarFiltroUi();
    fijarEncabezadoTabla();
    var wrapNow = mountEl.querySelector('.desp-lista-present-table-wrap');
    if (wrapNow) wrapNow.scrollTop = scrollTabla;
    lastSig = listaSignature(share, scopedPedidos, counts, resumen, data.updatedAt) +
      '::f=' + (filterFechas ? filterFechas.join(',') : 'all') +
      '::e=' + (filterEstados ? filterEstados.join(',') : 'all') +
      '::j=' + (filterJaulas ? filterJaulas.join(',') : 'all') +
      '::i=' + (filterIdcs ? filterIdcs.join(',') : 'all') +
      '::n=' + (filterEntregas ? filterEntregas.join(',') : 'all') +
      '::c=' + (filterClientes ? filterClientes.join(',') : 'all') +
      '::t=' + (filterCamiones ? filterCamiones.join(',') : 'all') +
      '::hoy=' + todayKeyDespacho() +
      '::age=' + String(Math.floor(Date.now() / 3600000));
  }

  function refreshFromStore() {
    var store = DS();
    if (!store) return;
    if (!shouldShowOnThisPage()) {
      renderMount(null);
      return;
    }
    if (filtroEscribiendo()) return;
    var data = store.load();
    var share = store.getLiveShareLista ? store.getLiveShareLista(data) : null;
    if (!share || !share.active) {
      renderMount(null);
      return;
    }
    var allPedidos = store.getPedidosVisiblesValidador(data.pedidos);
    var scopedPedidos = applyTvDailyScope(allPedidos);
    var pedidos = applyTvFilters(scopedPedidos);
    var pedidosCargados = sinCargadosValor0(pedidos);
    var counts = store.countResumenValidador ? store.countResumenValidador(pedidos) : null;
    if (counts && store.countResumenValidador) {
      counts.listo_despacho = store.countResumenValidador(pedidosCargados).listo_despacho || 0;
    }
    var resumen = store.resumenPorValidador ? store.resumenPorValidador(pedidos) : null;
    var sig = listaSignature(share, scopedPedidos, counts, resumen, data.updatedAt) +
      '::f=' + (filterFechas ? filterFechas.join(',') : 'all') +
      '::e=' + (filterEstados ? filterEstados.join(',') : 'all') +
      '::j=' + (filterJaulas ? filterJaulas.join(',') : 'all') +
      '::i=' + (filterIdcs ? filterIdcs.join(',') : 'all') +
      '::n=' + (filterEntregas ? filterEntregas.join(',') : 'all') +
      '::c=' + (filterClientes ? filterClientes.join(',') : 'all') +
      '::t=' + (filterCamiones ? filterCamiones.join(',') : 'all') +
      '::hoy=' + todayKeyDespacho() +
      '::age=' + String(Math.floor(Date.now() / 3600000));
    if (sig === lastSig) return;
    renderMount(share, data);
  }

  var LISTA_POLL_MS = 800;
  var LISTA_POLL_DISPLAY_MS = 500;

  function startListaPoll() {
    if (pollTimer) return;
    var interval = displayMode ? LISTA_POLL_DISPLAY_MS : LISTA_POLL_MS;
    pollTimer = global.setInterval(function () {
      if (!shouldShowOnThisPage()) return;
      refreshFromStore();
    }, interval);
  }

  function stopListaPoll() {
    if (!pollTimer) return;
    global.clearInterval(pollTimer);
    pollTimer = null;
  }

  function ensureMount() {
    if (mountEl && mountEl.isConnected) return mountEl;
    mountEl = document.getElementById('despGlobalLiveLista');
    if (!mountEl) {
      mountEl = document.createElement('div');
      mountEl.id = 'despGlobalLiveLista';
      mountEl.className = 'desp-live-present-lista';
      mountEl.hidden = true;
      mountEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(mountEl);
    }
    return mountEl;
  }

  function bind(opts) {
    if (bound) return;
    bound = true;
    displayMode = resolveDisplayMode(opts || {});
    ensureMount();

    function onUpdate() {
      refreshFromStore();
    }

    global.document.addEventListener('pointerdown', function (ev) {
      filtroPuntero = !!(mountEl && ev.target && mountEl.contains(ev.target) && ev.target.closest && ev.target.closest('.desp-lista-filter'));
    });
    global.document.addEventListener('pointerup', function () {
      if (!filtroPuntero) return;
      filtroPuntero = false;
      global.setTimeout(function () { refreshFromStore(); }, 0);
    });
    global.document.addEventListener('pointercancel', function () { filtroPuntero = false; });

    global.addEventListener('despacho-updated', onUpdate);
    global.addEventListener('despacho-live-lista', onUpdate);
    global.addEventListener('storage', function (ev) {
      if (ev.key === (DS() && DS().STORAGE_KEY)) onUpdate();
    });

    if (typeof global.BroadcastChannel !== 'undefined') {
      var bc = new global.BroadcastChannel('despacho-live-lista');
      bc.onmessage = function () { onUpdate(); };
    }

    refreshFromStore();
    if (shouldShowOnThisPage()) startListaPoll();
  }

  function unbind() {
    bound = false;
    stopListaPoll();
    if (mountEl) renderMount(null);
  }

  global.PlatformDespachoPresentLista = {
    bind: bind,
    unbind: unbind,
    refresh: refreshFromStore,
    render: renderMount,
    renderTableRows: renderTableRows
  };
})(typeof window !== 'undefined' ? window : this);
