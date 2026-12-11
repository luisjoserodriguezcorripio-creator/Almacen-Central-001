/**
 * Tablón informativo — UI pública y panel admin
 */
(function (global) {
  'use strict';

  var esc = global.PanelCore ? global.PanelCore.esc : function (s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };

  var CTA_BY_THEME = {
    despacho: 'Entrar a despacho',
    ops: 'Entrar a operaciones',
    mando: 'Entrar al mando',
    inventario: 'Entrar a inventario',
    turnos: 'Entrar a turnos',
    agenda: 'Vista previa',
    recepcion: 'Vista previa'
  };

  var TAG_BY_THEME = {
    despacho: 'Portal de Despacho',
    ops: 'Operaciones de Piso',
    mando: 'Control de Mando',
    inventario: 'Inventario RF',
    turnos: 'Control de Turnos',
    agenda: 'Agenda Operativa',
    recepcion: 'Gestión de Recepción y Ubicación'
  };

  var ROTATE_MS = 20000;
  var carouselTimer = null;
  var carouselIndex = 0;
  var carouselPaused = false;
  var carouselFeed = null;
  var carouselTotal = 0;

  function formatDate(iso) {
    if (!iso) return '';
    try {
      return global.PanelCore.formatDateTime(new Date(iso));
    } catch (e) {
      return String(iso);
    }
  }

  function renderBodyHtml(body) {
    var lines = String(body || '').split('\n');
    var html = '';
    var inList = false;
    var hasIntro = false;

    lines.forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed) {
        if (inList) { html += '</ul>'; inList = false; }
        return;
      }
      if (trimmed.indexOf('•') === 0) {
        if (!inList) { html += '<ul class="hub-board-card__list">'; inList = true; }
        html += '<li>' + esc(trimmed.replace(/^•\s*/, '')) + '</li>';
        return;
      }
      if (inList) { html += '</ul>'; inList = false; }
      if (/^qué puedes hacer:/i.test(trimmed) || /^en qué nos puede ayudar:/i.test(trimmed)) {
        html += '<p class="hub-board-card__lead">' + esc(trimmed) + '</p>';
      } else if (!hasIntro) {
        html += '<p class="hub-board-card__intro">' + esc(trimmed) + '</p>';
        hasIntro = true;
      }
    });
    if (inList) html += '</ul>';
    return html;
  }

  var AGENDA_BOARD_IMAGE = 'assets/img/agenda-hub-poster.jpg?v=4';
  var RECEPCION_BOARD_IMAGE = 'assets/img/recepcion-hub-poster.jpg?v=1';

  function mediaSrc(url) {
    var src = String(url || '').trim();
    if (!src) return '';
    if (/^https?:\/\//i.test(src) || src.charAt(0) === '/') return src;
    return src;
  }

  function resolveItemImage(item) {
    var url = mediaSrc(item && item.imageUrl);
    if (url) return url;
    if (item && item.theme === 'agenda') return AGENDA_BOARD_IMAGE;
    if (item && item.theme === 'recepcion') return RECEPCION_BOARD_IMAGE;
    return '';
  }

  function isImageOnlyCard(item) {
    return !!(item && (item.imageOnly || item.theme === 'agenda'));
  }

  function renderItemHtml(item, isActive) {
    var theme = item.theme || '';
    var imageSrc = resolveItemImage(item);
    var imageOnly = isImageOnlyCard(item);
    var classes = 'hub-board-slide hub-board-card';
    if (isActive) classes += ' is-active';
    if (theme) classes += ' hub-board-card--' + theme;
    if (imageSrc) classes += ' hub-board-card--has-media';
    if (imageOnly) classes += ' hub-board-card--image-only';

    var html = '<article class="' + classes + '" aria-hidden="' + (isActive ? 'false' : 'true') + '" aria-label="' + esc(item.title) + '">';

    if (imageSrc) {
      html += '<div class="hub-board-card__media">';
      html += '<img src="' + esc(imageSrc) + '" alt="' + esc(item.title) + '" loading="eager" decoding="async">';
      html += '</div>';
    }

    if (imageOnly) {
      html += '</article>';
      return html;
    }

    html += '<div class="hub-board-card__body">';
    if (theme && TAG_BY_THEME[theme]) {
      html += '<span class="hub-board-card__badge">' + esc(TAG_BY_THEME[theme]) + '</span>';
    }
    if (item.comingSoon) {
      html += '<span class="hub-board-card__soon">Próximamente</span>';
    }
    html += '<h3 class="hub-board-card__title">' + esc(item.title) + '</h3>';
    if (item.body) html += '<div class="hub-board-card__text">' + renderBodyHtml(item.body) + '</div>';

    html += '<div class="hub-board-card__footer">';
    if (item.comingSoon) {
      html += '<div class="hub-board-card__actions">';
      html += '<span class="hub-board-card__btn hub-board-card__btn--soon">Próximamente</span>';
      if (item.linkUrl) {
        html += '<a class="hub-board-card__btn hub-board-card__btn--ghost" href="' + esc(item.linkUrl) + '">' + esc(CTA_BY_THEME[theme] || 'Vista previa') + ' →</a>';
      }
      html += '</div>';
    } else if (item.linkUrl) {
      var cta = CTA_BY_THEME[theme] || 'Ver más';
      html += '<div class="hub-board-card__actions">';
      html += '<a class="hub-board-card__btn" href="' + esc(item.linkUrl) + '">' + esc(cta) + ' →</a>';
      html += '</div>';
    }
    html += '<div class="hub-board-card__meta">';
    if (item.publishedAt) {
      html += '<time datetime="' + esc(item.publishedAt) + '">' + esc(formatDate(item.publishedAt)) + '</time>';
    }
    if (item.publishedBy) {
      html += '<span> · ' + esc(item.publishedBy) + '</span>';
    }
    html += '</div></div></div></article>';
    return html;
  }

  function stopCarousel() {
    if (carouselTimer) {
      clearInterval(carouselTimer);
      carouselTimer = null;
    }
  }

  var DASHBOARDS = [
    { id: 'validador', title: 'Validador de IDC', src: 'despacho-pantalla.html?v=lista' },
    { id: 'incidencias', title: 'Reporte de incidencias', src: 'reporte-incidencias.html?tv=1&v=12' },
    { id: 'descarga', title: 'Descarga de contenedores', src: 'recepcion-pantalla.html' }
  ];

  function esPortalRetirado(item) {
    if (!item) return true;
    var theme = item.theme || '';
    var id = item.id || '';
    if (theme === 'despacho' || theme === 'agenda' || theme === 'recepcion') return true;
    if (id === 'seed_portal_despacho' || id === 'seed_portal_agenda' || id === 'seed_portal_recepcion') return true;
    return false;
  }

  function marcarModo(slide) {
    var mode = document.getElementById('hubBoardMode');
    if (!mode) return;
    mode.textContent = slide && slide.classList.contains('hub-dash') ? 'Dashboards' : 'Comunicado';
  }

  var DASH_W = 1366;
  var DASH_H = 768;

  function cargarDashboard(slide) {
    if (!slide || !slide.classList.contains('hub-dash')) return;
    var frame = slide.querySelector('iframe');
    if (!frame) return;
    var src = frame.getAttribute('data-src');
    if (src && frame.getAttribute('src') !== src) frame.setAttribute('src', src);
    ajustarMarco(slide);
  }

  function ajustarMarco(slide) {
    if (!slide) return;
    var frame = slide.querySelector('.hub-dash__frame');
    if (!frame) return;
    var w = slide.clientWidth;
    var h = slide.clientHeight;
    if (!w || !h || w >= 900) {
      frame.style.width = '100%';
      frame.style.height = '100%';
      frame.style.transform = 'none';
      return;
    }
    frame.style.width = DASH_W + 'px';
    frame.style.height = DASH_H + 'px';
    var scale = Math.min(w / DASH_W, h / DASH_H);
    var x = Math.max(0, (w - DASH_W * scale) / 2);
    var y = Math.max(0, (h - DASH_H * scale) / 2);
    frame.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
  }

  function ajustarMarcos(feed) {
    if (!feed) return;
    feed.querySelectorAll('.hub-dash').forEach(ajustarMarco);
  }

  function setActiveSlide(feed, index, total) {
    var slides = feed.querySelectorAll('.hub-board-slide');
    var counter = feed.querySelector('.hub-board-carousel__counter');
    carouselIndex = ((index % total) + total) % total;

    slides.forEach(function (slide, i) {
      var active = i === carouselIndex;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (active) {
        marcarModo(slide);
        cargarDashboard(slide);
      }
    });

    if (counter) counter.textContent = (carouselIndex + 1) + ' / ' + total;
  }

  function advanceSlide() {
    if (!carouselFeed || carouselTotal <= 1 || carouselPaused) return;
    setActiveSlide(carouselFeed, carouselIndex + 1, carouselTotal);
  }

  function startCarousel(feed, total) {
    stopCarousel();
    carouselFeed = feed;
    carouselTotal = total;
    if (total <= 1) return;
    if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    carouselTimer = setInterval(advanceSlide, ROTATE_MS);
  }

  function resetCarouselTimer() {
    if (!carouselFeed || carouselTotal <= 1) return;
    startCarousel(carouselFeed, carouselTotal);
  }

  function stepCarousel(delta) {
    if (!carouselFeed || carouselTotal <= 1) return;
    setActiveSlide(carouselFeed, carouselIndex + delta, carouselTotal);
    resetCarouselTimer();
  }

  function bindCarousel(feed, total) {
    if (total <= 1) return;
    feed.addEventListener('mouseenter', function () { carouselPaused = true; });
    feed.addEventListener('mouseleave', function () { carouselPaused = false; });
    var prev = feed.querySelector('.hub-board-carousel__nav--prev');
    var next = feed.querySelector('.hub-board-carousel__nav--next');
    if (prev) prev.addEventListener('click', function () { stepCarousel(-1); });
    if (next) next.addEventListener('click', function () { stepCarousel(1); });
  }

  var MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var cumplePromise = null;

  function loadCumple() {
    if (!cumplePromise) {
      cumplePromise = fetch('data/cumpleaneros.json?v=1', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return cumplePromise;
  }

  function mesActual() {
    try {
      return Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Santo_Domingo',
        month: 'numeric'
      }).format(new Date()));
    } catch (e) {
      return new Date().getMonth() + 1;
    }
  }

  function iniciales(nombre) {
    var partes = String(nombre || '').split(' ').filter(Boolean);
    if (!partes.length) return '?';
    if (partes.length === 1) return partes[0].charAt(0).toUpperCase();
    return (partes[0].charAt(0) + partes[partes.length - 1].charAt(0)).toUpperCase();
  }

  function cumpleDelMes(data) {
    var mes = mesActual();
    var people = (data && data.people) || [];
    return people.filter(function (p) { return Number(p.month) === mes && Number(p.day) > 0; })
      .sort(function (a, b) { return Number(a.day) - Number(b.day); });
  }

  function renderCumpleHtml(people, isActive) {
    if (!people.length) return '';
    var mes = MESES[mesActual()] || '';
    var html = '<article class="hub-board-slide hub-bday' + (isActive ? ' is-active' : '') + '" aria-hidden="' + (isActive ? 'false' : 'true') + '" aria-label="Cumpleañeros de ' + esc(mes) + '">';
    html += '<div class="hub-bday__head">';
    html += '<h3>Feliz cumpleaños</h3>';
    html += '<p class="hub-bday__month">' + esc(mes.charAt(0).toUpperCase() + mes.slice(1)) + '</p>';
    html += '</div>';
    html += '<div class="hub-bday__grid">';
    people.forEach(function (p) {
      html += '<div class="hub-bday__person">';
      html += '<div class="hub-bday__photo">';
      html += '<span class="hub-bday__initials">' + esc(iniciales(p.name)) + '</span>';
      if (p.photo) html += '<img src="' + esc(p.photo) + '" alt="">';
      html += '</div>';
      html += '<p class="hub-bday__name">' + esc(p.name) + '</p>';
      html += '<p class="hub-bday__day">' + esc(String(p.day)) + ' de ' + esc(mes) + '</p>';
      html += '</div>';
    });
    html += '</div>';
    html += '<svg class="hub-bday__cake" viewBox="0 0 120 110" aria-hidden="true">';
    html += '<ellipse cx="60" cy="98" rx="42" ry="8" fill="#fecdd3"/>';
    html += '<rect x="26" y="58" width="68" height="38" rx="8" fill="#e10600"/>';
    html += '<rect x="36" y="38" width="48" height="26" rx="8" fill="#fb7185"/>';
    html += '<rect x="56" y="16" width="6" height="24" fill="#fde68a"/>';
    html += '<circle cx="59" cy="14" r="5" fill="#f97316"/>';
    html += '</svg></article>';
    return html;
  }

  function renderDashboardsHtml(firstActive) {
    return DASHBOARDS.map(function (d, i) {
      var active = firstActive && i === 0;
      return '<article class="hub-board-slide hub-dash' + (active ? ' is-active' : '') + '" data-dash="' + esc(d.id) + '" aria-hidden="' + (active ? 'false' : 'true') + '" aria-label="' + esc(d.title) + '">' +
        '<p class="hub-dash__tag">Dashboards · ' + esc(d.title) + ' · 20 s</p>' +
        '<iframe class="hub-dash__frame" title="' + esc(d.title) + '" data-src="' + esc(d.src) + '"></iframe>' +
        '</article>';
    }).join('');
  }

  function bindCumplePhotos(feed) {
    feed.querySelectorAll('.hub-bday__photo img').forEach(function (img) {
      function hide() { img.hidden = true; }
      if (img.complete && img.naturalWidth === 0) hide();
      img.addEventListener('error', hide);
    });
  }

  function renderBoard(items) {
    loadCumple().then(function (data) { paintBoard(items, cumpleDelMes(data)); });
  }

  function paintBoard(items, cumple) {
    var feed = document.getElementById('hubNewsFeed');
    var empty = document.getElementById('hubNewsEmpty');
    var zone = document.getElementById('hubNewsRotator');
    if (!feed) return;

    stopCarousel();
    carouselFeed = null;
    carouselTotal = 0;
    var list = (items || []).filter(function (item) { return !esPortalRetirado(item); });

    function showEmpty(show) {
      if (empty) {
        empty.hidden = !show;
        empty.setAttribute('aria-hidden', show ? 'false' : 'true');
      }
      if (feed) {
        feed.hidden = show;
        feed.setAttribute('aria-hidden', show ? 'true' : 'false');
      }
      if (zone) zone.classList.toggle('hub-board__carousel-zone--empty', show);
    }

    var cumpleHtml = renderCumpleHtml(cumple || [], true);
    var dashHtml = renderDashboardsHtml(!cumpleHtml);
    if (!list.length && !cumpleHtml && !dashHtml) {
      feed.innerHTML = '';
      showEmpty(true);
      return;
    }

    showEmpty(false);

    var total = list.length + (cumpleHtml ? 1 : 0) + DASHBOARDS.length;
    var multi = total > 1;
    var html = '<div class="hub-board-carousel" role="region" aria-label="Noticias del almacén" aria-roledescription="carrusel" aria-live="polite">';
    html += '<div class="hub-board-carousel__main">';
    html += '<div class="hub-board-carousel__viewport"><div class="hub-board-carousel__track">';

    if (cumpleHtml) html += cumpleHtml;
    html += dashHtml;
    list.forEach(function (item, i) {
      html += renderItemHtml(item, !cumpleHtml && !DASHBOARDS.length && i === 0);
    });

    html += '</div></div></div>';
    if (multi) {
      html += '<div class="hub-board-carousel__bar">';
      html += '<button type="button" class="hub-board-carousel__nav hub-board-carousel__nav--prev" aria-label="Novedad anterior">';
      html += '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      html += '</button>';
      html += '<p class="hub-board-carousel__counter" aria-live="polite">1 / ' + total + '</p>';
      html += '<button type="button" class="hub-board-carousel__nav hub-board-carousel__nav--next" aria-label="Novedad siguiente">';
      html += '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      html += '</button>';
      html += '</div>';
    }

    html += '</div>';
    feed.innerHTML = html;

    carouselPaused = false;
    bindCumplePhotos(feed);
    bindCarousel(feed, total);
    setActiveSlide(feed, 0, total);
    ajustarMarcos(feed);
    startCarousel(feed, total);
  }

  function renderAdminPanel(host, options) {
    if (!host) return;
    var items = (options && options.items) || [];
    var actor = (options && options.actor) || 'Administrador';
    var onSave = options && options.onSave;
    var onDelete = options && options.onDelete;
    var setupRequired = options && options.setupRequired;

    var html = '<div class="hub-news-admin">';
    html += '<p class="admin-hint">Publica avisos visibles en la <strong>web principal</strong> (tablón antes de elegir portal). Solo usuarios con rol <strong>Administrador</strong>.</p>';
    if (setupRequired) {
      html += '<div class="admin-alert admin-alert-warn"><strong>Supabase Free</strong><p>Las noticias se sincronizan por <code>web_snapshots</code> (plan gratuito). Si prefiere tabla dedicada, ejecute <code>SETUP-HUB-NEWS-SUPABASE.bat</code>.</p></div>';
    }
    html += '<form id="hubNewsForm" class="admin-form hub-news-form">';
    html += '<input type="hidden" id="hubNewsEditId" value="">';
    html += '<label for="hubNewsTitle">Título del aviso</label>';
    html += '<input id="hubNewsTitle" maxlength="120" placeholder="Ej.: Portal de Despacho" required>';
    html += '<label for="hubNewsBody">Detalle</label>';
    html += '<textarea id="hubNewsBody" rows="6" maxlength="2000" placeholder="Descripción corta y lista con • para cada punto…"></textarea>';
    html += '<div class="admin-form-row">';
    html += '<div><label for="hubNewsImage">Imagen (ruta)</label>';
    html += '<input id="hubNewsImage" maxlength="240" placeholder="assets/img/login-dispatch-poster.jpg"></div>';
    html += '<div><label for="hubNewsLink">Enlace portal</label>';
    html += '<input id="hubNewsLink" maxlength="240" placeholder="despacho.html"></div></div>';
    html += '<label for="hubNewsTheme">Estilo / portal</label>';
    html += '<select id="hubNewsTheme"><option value="">General</option>';
    html += '<option value="despacho">Despacho (naranja)</option>';
    html += '<option value="ops">Operaciones (verde)</option>';
    html += '<option value="mando">Mando (azul)</option>';
    html += '<option value="inventario">Inventario (dorado)</option>';
    html += '<option value="turnos">Turnos (azul)</option>';
    html += '<option value="agenda">Agenda (turquesa)</option>';
    html += '<option value="recepcion">Recepción patio (rojo)</option></select>';
    html += '<label class="hub-news-check"><input type="checkbox" id="hubNewsPinned"> Fijar arriba del tablón</label>';
    html += '<div class="admin-btn-row">';
    html += '<button type="submit" class="btn btn-primary" id="hubNewsSubmit">Publicar aviso</button>';
    html += '<button type="button" class="btn" id="hubNewsCancelEdit" hidden>Cancelar edición</button>';
    html += '</div></form>';
    html += '<div class="status-msg" id="hubNewsAdminStatus"></div>';
    html += '<h4 class="admin-subtitle">Avisos publicados</h4>';

    if (!items.length) {
      html += '<p class="admin-empty">No hay noticias activas.</p>';
    } else {
      html += '<div class="admin-table-wrap"><table class="data-table hub-news-admin-table"><thead><tr>';
      html += '<th>Título</th><th>Portal</th><th>Fecha</th><th></th></tr></thead><tbody>';
      items.forEach(function (item) {
        html += '<tr><td>' + (item.pinned ? '📌 ' : '') + esc(item.title) + '</td>';
        html += '<td>' + esc(TAG_BY_THEME[item.theme] || 'General') + '</td>';
        html += '<td>' + esc(formatDate(item.publishedAt)) + '</td>';
        html += '<td class="admin-actions">';
        html += '<button type="button" class="btn btn-sm" data-edit-news="' + esc(item.id) + '">Editar</button> ';
        html += '<button type="button" class="btn btn-sm" data-del-news="' + esc(item.id) + '">Quitar</button>';
        html += '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';
    host.innerHTML = html;

    var form = host.querySelector('#hubNewsForm');
    var statusEl = host.querySelector('#hubNewsAdminStatus');
    var editId = host.querySelector('#hubNewsEditId');
    var titleEl = host.querySelector('#hubNewsTitle');
    var bodyEl = host.querySelector('#hubNewsBody');
    var imageEl = host.querySelector('#hubNewsImage');
    var linkEl = host.querySelector('#hubNewsLink');
    var themeEl = host.querySelector('#hubNewsTheme');
    var pinnedEl = host.querySelector('#hubNewsPinned');
    var submitBtn = host.querySelector('#hubNewsSubmit');
    var cancelBtn = host.querySelector('#hubNewsCancelEdit');

    function setStatus(msg, isErr) {
      if (!statusEl) return;
      statusEl.textContent = msg || '';
      statusEl.className = 'status-msg show ' + (isErr ? 'err' : 'ok');
    }

    function resetForm() {
      if (editId) editId.value = '';
      if (titleEl) titleEl.value = '';
      if (bodyEl) bodyEl.value = '';
      if (imageEl) imageEl.value = '';
      if (linkEl) linkEl.value = '';
      if (themeEl) themeEl.value = '';
      if (pinnedEl) pinnedEl.checked = false;
      if (submitBtn) submitBtn.textContent = 'Publicar aviso';
      if (cancelBtn) cancelBtn.hidden = true;
    }

    if (form && onSave) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        onSave({
          id: editId ? editId.value : '',
          title: titleEl ? titleEl.value : '',
          body: bodyEl ? bodyEl.value : '',
          imageUrl: imageEl ? imageEl.value : '',
          linkUrl: linkEl ? linkEl.value : '',
          theme: themeEl ? themeEl.value : '',
          pinned: pinnedEl ? pinnedEl.checked : false
        }).then(function (res) {
          if (!res.ok) {
            setStatus(res.message || 'No se pudo guardar.', true);
            return;
          }
          setStatus(res.message || 'Aviso publicado.', false);
          resetForm();
        });
      });
    }

    if (cancelBtn) cancelBtn.addEventListener('click', resetForm);

    host.querySelectorAll('[data-edit-news]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-edit-news');
        var item = items.find(function (n) { return n.id === id; });
        if (!item) return;
        if (editId) editId.value = item.id;
        if (titleEl) titleEl.value = item.title;
        if (bodyEl) bodyEl.value = item.body || '';
        if (imageEl) imageEl.value = item.imageUrl || '';
        if (linkEl) linkEl.value = item.linkUrl || '';
        if (themeEl) themeEl.value = item.theme || '';
        if (pinnedEl) pinnedEl.checked = !!item.pinned;
        if (submitBtn) submitBtn.textContent = 'Guardar cambios';
        if (cancelBtn) cancelBtn.hidden = false;
        if (titleEl) titleEl.focus();
      });
    });

    host.querySelectorAll('[data-del-news]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-del-news');
        if (!id || !confirm('¿Quitar este aviso del tablón?')) return;
        if (onDelete) {
          onDelete(id).then(function (res) {
            if (!res.ok) setStatus(res.message || 'No se pudo quitar.', true);
            else setStatus('Aviso retirado del tablón.', false);
          });
        }
      });
    });
  }

  global.addEventListener('resize', function () {
    ajustarMarcos(document.getElementById('hubNewsFeed'));
  });

  global.PlatformHubNewsUI = {
    renderBoard: renderBoard,
    renderAdminPanel: renderAdminPanel,
    stopCarousel: stopCarousel
  };
})(typeof window !== 'undefined' ? window : this);
