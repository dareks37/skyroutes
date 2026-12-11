/**
 * UI — ekrany nakładkowe: menu wyboru, wynik lotu, pauza.
 * Moduł czysto DOM-owy, bez three.js i bez zależności zewnętrznych.
 */

import { AIRCRAFT } from './aircraft.js';
import { AIRPORTS, runwayLabel } from './airports.js';

const MS_TO_KTS = 1.94384; // m/s -> węzły
const M_PER_NM = 1852; // metry w jednej mili morskiej

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                         */
/* ------------------------------------------------------------------ */

function el(id) {
  return document.getElementById(id);
}

/** Ucieczka znaków specjalnych — dane są lokalne, ale lepiej nie ryzykować. */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Dystans w metrach między dwoma punktami świata (płaszczyzna XZ). */
function distanceM(a, b) {
  if (!a || !b) return 0;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.hypot(dx, dz);
}

/** Wiersz statystyki w kafelku: etykieta + wyróżniona wartość. */
function stat(label, value) {
  return `${esc(label)} <i>${esc(value)}</i>`;
}

/* ------------------------------------------------------------------ */
/*  Treść kafelków                                                     */
/* ------------------------------------------------------------------ */

function aircraftCardHTML(ac) {
  const spanM = Math.round(ac.wing?.span ?? 0);
  const massT = Math.round((ac.perf?.mass ?? 0) / 1000);
  const vs = Math.round((ac.perf?.stallSpeed ?? 0) * MS_TO_KTS);
  const vmax = Math.round((ac.perf?.maxSpeed ?? 0) * MS_TO_KTS);

  return (
    `<b>${esc(ac.name)}</b>` +
    `<em>${esc(ac.role)}</em>` +
    `<div class="stats">` +
    `${stat('Rozpiętość', `${spanM} m`)}<br>` +
    `${stat('Masa', `${massT} t`)}<br>` +
    `${stat('Przeciągnięcie', `${vs} kts`)}<br>` +
    `${stat('Prędkość maks.', `${vmax} kts`)}` +
    `</div>` +
    `<div class="stats" style="opacity:.55;margin-top:6px">${esc(ac.desc)}</div>`
  );
}

function airportCardHTML(ap, fromAp) {
  const rwy = `${runwayLabel(ap.heading)}/${runwayLabel(ap.heading + 180)}`;
  let extra = '';

  // W kafelkach docelowych dopisujemy dystans z wybranego lotniska startowego.
  if (fromAp && fromAp.id !== ap.id) {
    const meters = distanceM(fromAp, ap);
    const km = (meters / 1000).toFixed(0);
    const nm = (meters / M_PER_NM).toFixed(0);
    extra = `<br>${stat('Dystans', `${km} km • ${nm} NM`)}`;
  }

  return (
    `<b>${esc(ap.name)}</b>` +
    `<em>${esc(ap.city)}</em>` +
    `<div class="stats">` +
    `${stat('Pas', rwy)}<br>` +
    `${stat('Długość', `${Math.round(ap.runwayLength)} m`)}<br>` +
    `${stat('Wysokość', `${Math.round(ap.elevation)} m n.p.m.`)}` +
    extra +
    `</div>`
  );
}

/* ------------------------------------------------------------------ */
/*  Fabryka UI                                                         */
/* ------------------------------------------------------------------ */

export function createUI(handlers = {}) {
  const nodes = {
    menu: el('menu'),
    planePicker: el('planePicker'),
    fromPicker: el('fromPicker'),
    toPicker: el('toPicker'),
    startBtn: el('startBtn'),
    result: el('result'),
    resTitle: el('resTitle'),
    resGrade: el('resGrade'),
    resList: el('resList'),
    againBtn: el('againBtn'),
    nextBtn: el('nextBtn'),
    pause: el('pause'),
    menuBtn: el('menuBtn'),
    resumeBtn: el('resumeBtn'),
  };

  // Aktualny wybór gracza.
  const state = {
    aircraftId: AIRCRAFT[0]?.id ?? null,
    fromId: AIRPORTS[0]?.id ?? null,
    toId: AIRPORTS[1]?.id ?? AIRPORTS[0]?.id ?? null,
  };

  const airportById = (id) => AIRPORTS.find((a) => a.id === id) || null;

  /* ---------- renderowanie kafelków ---------- */

  function renderPlanes() {
    if (!nodes.planePicker) return;
    nodes.planePicker.innerHTML = AIRCRAFT.map(
      (ac) =>
        `<button type="button" class="card${ac.id === state.aircraftId ? ' sel' : ''}" ` +
        `data-id="${esc(ac.id)}">${aircraftCardHTML(ac)}</button>`
    ).join('');
  }

  function renderAirports() {
    const fromAp = airportById(state.fromId);

    if (nodes.fromPicker) {
      nodes.fromPicker.innerHTML = AIRPORTS.map((ap) => {
        const sel = ap.id === state.fromId ? ' sel' : '';
        // Lotnisko wybrane jako docelowe nie może być jednocześnie startowym.
        const disabled = ap.id === state.toId ? ' disabled' : '';
        return (
          `<button type="button" class="card${sel}${disabled}" data-id="${esc(ap.id)}">` +
          `${airportCardHTML(ap, null)}</button>`
        );
      }).join('');
    }

    if (nodes.toPicker) {
      nodes.toPicker.innerHTML = AIRPORTS.map((ap) => {
        const sel = ap.id === state.toId ? ' sel' : '';
        const disabled = ap.id === state.fromId ? ' disabled' : '';
        return (
          `<button type="button" class="card${sel}${disabled}" data-id="${esc(ap.id)}">` +
          `${airportCardHTML(ap, fromAp)}</button>`
        );
      }).join('');
    }
  }

  /** Pilnuje, by start i cel nigdy nie były tym samym lotniskiem. */
  function fixSelection() {
    if (!airportById(state.fromId)) state.fromId = AIRPORTS[0]?.id ?? null;
    if (state.toId === state.fromId || !airportById(state.toId)) {
      const firstFree = AIRPORTS.find((a) => a.id !== state.fromId);
      state.toId = firstFree ? firstFree.id : null;
    }
  }

  function renderAll() {
    fixSelection();
    renderPlanes();
    renderAirports();
  }

  /* ---------- nasłuchy (dodawane RAZ, delegacja na kontenerach) ---------- */

  /** Zwraca id kafelka, w który kliknięto — albo null. */
  function cardId(event, container) {
    const card = event.target.closest?.('.card');
    if (!card || !container.contains(card)) return null;
    if (card.classList.contains('disabled')) return null;
    return card.dataset.id || null;
  }

  if (nodes.planePicker) {
    nodes.planePicker.addEventListener('click', (e) => {
      const id = cardId(e, nodes.planePicker);
      if (!id || id === state.aircraftId) return;
      state.aircraftId = id;
      renderPlanes();
    });
  }

  if (nodes.fromPicker) {
    nodes.fromPicker.addEventListener('click', (e) => {
      const id = cardId(e, nodes.fromPicker);
      if (!id || id === state.fromId) return;
      state.fromId = id;
      // Jeśli dotychczasowy cel stał się nielegalny — przestawiamy go automatycznie.
      renderAll();
    });
  }

  if (nodes.toPicker) {
    nodes.toPicker.addEventListener('click', (e) => {
      const id = cardId(e, nodes.toPicker);
      if (!id || id === state.toId) return;
      state.toId = id;
      renderAll();
    });
  }

  function start() {
    fixSelection();
    hideMenu();
    handlers.onStart?.({
      aircraftId: state.aircraftId,
      fromId: state.fromId,
      toId: state.toId,
    });
  }

  nodes.startBtn?.addEventListener('click', start);

  nodes.againBtn?.addEventListener('click', () => {
    hideResult();
    handlers.onRetry?.();
  });

  nodes.nextBtn?.addEventListener('click', () => {
    hideResult();
    handlers.onNext?.();
  });

  nodes.resumeBtn?.addEventListener('click', () => {
    showPause(false);
    handlers.onResume?.();
  });

  nodes.menuBtn?.addEventListener('click', () => {
    showPause(false);
    handlers.onMenu?.();
  });

  // Enter na ekranie menu = "rozpocznij lot".
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.repeat) return;
    if (!isVisible(nodes.menu)) return;
    // Jeśli fokus jest na przycisku, przeglądarka sama wywoła klik — nie dublujemy.
    if (e.target instanceof HTMLElement && e.target.closest('button')) return;
    e.preventDefault();
    start();
  });

  /* ---------- widoczność ---------- */

  function isVisible(node) {
    return !!node && !node.classList.contains('hidden');
  }

  function showMenu(preset) {
    if (preset) {
      if (preset.aircraftId) state.aircraftId = preset.aircraftId;
      if (preset.fromId) state.fromId = preset.fromId;
      if (preset.toId) state.toId = preset.toId;
    }
    renderAll();
    hideResult();
    showPause(false);
    nodes.menu?.classList.remove('hidden');
  }

  function hideMenu() {
    nodes.menu?.classList.add('hidden');
  }

  /**
   * Ekran podsumowania lotu.
   * @param {{success:boolean, title:string, grade:string,
   *          rows:Array<{label:string, value:string, bad?:boolean}>}} data
   */
  function showResult(data = {}) {
    if (nodes.resTitle) nodes.resTitle.textContent = String(data.title ?? '');
    if (nodes.resGrade) nodes.resGrade.textContent = String(data.grade ?? '');

    if (nodes.resList) {
      const rows = Array.isArray(data.rows) ? data.rows : [];
      nodes.resList.innerHTML = rows
        .map(
          (r) =>
            `<li${r && r.bad ? ' class="bad"' : ''}>` +
            `<span>${esc(r?.label)}</span><span>${esc(r?.value)}</span></li>`
        )
        .join('');
    }

    // Bez udanego lądowania nie ma dokąd lecieć dalej.
    nodes.nextBtn?.classList.toggle('hidden', data.success === false);
    nodes.againBtn?.classList.remove('hidden');

    nodes.result?.classList.remove('hidden');
  }

  function hideResult() {
    nodes.result?.classList.add('hidden');
  }

  function showPause(visible) {
    nodes.pause?.classList.toggle('hidden', !visible);
  }

  // Start: kafelki gotowe od razu (menu jest widoczne na wejściu).
  renderAll();

  return {
    showMenu,
    hideMenu,
    showResult,
    hideResult,
    showPause,
    /** Czy jakikolwiek ekran nakładkowy jest widoczny. */
    get isMenuOpen() {
      return isVisible(nodes.menu) || isVisible(nodes.result) || isVisible(nodes.pause);
    },
  };
}
