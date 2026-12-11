/**
 * cheatsheet.js — ściągawka sterowania wyświetlana w trakcie lotu.
 *
 * Moduł jest w pełni samodzielny: buduje własny DOM (`document.createElement`)
 * i wstrzykuje własny arkusz stylów z prefiksem `cs-`. Nie dotyka
 * `index.html`, `style.css` ani `input.js` — nasłuch klawiatury ma własny.
 *
 * API (patrz docs/integracja-cheatsheet.md):
 *   const cs = createCheatsheet();  // sam się nie pokazuje
 *   cs.show() / cs.hide() / cs.toggle() / cs.setVisible(bool)
 *   cs.isVisible                    // getter
 *   cs.setAircraft(spec)            // spec z AIRCRAFT[] (aircraft.js) albo null
 *   cs.open() / cs.close() / cs.toggleOpen()   // rozwinięcie panelu
 *   cs.isOpen / cs.isCompact        // gettery
 *   cs.dispose()
 *
 * DWA NIEZALEŻNE STANY — to najważniejsza rzecz w tym module:
 *   `visible` — czy ściągawka W OGÓLE może być na ekranie. Ustawia to
 *               integrator: true na starcie lotu, false w menu, pauzie
 *               i na ekranie wyniku.
 *   `open`    — czy panel jest rozwinięty, czy zwinięty do uchwytu
 *               „? STEROWANIE". Przestawia to gracz (klawisz H, klik
 *               w uchwyt, krzyżyk) i TO zapamiętujemy w localStorage.
 * Dzięki rozdzieleniu `setVisible(false)` w menu nie kasuje preferencji gracza.
 *
 * TELEFON (wymóg gracza: „na telefonie nie powinno być widoczne")
 *   Na urządzeniu dotykowym albo na wąskim/niskim oknie moduł przechodzi w
 *   tryb KOMPAKTOWY: nie rysuje ani panelu, ani uchwytu — zero zajętego
 *   miejsca. Gracz może go wywołać ręcznie (klawisz H z klawiatury
 *   zewnętrznej albo `cs.toggleOpen()` podpięte pod przycisk „?"); wtedy
 *   otwiera się wyśrodkowany, przewijalny arkusz z krzyżykiem.
 *
 * WARSTWA (z-index 9)
 *   Ściągawka leży POD `#hud` (z-index 10), pod przyrządami i pod wskaźnikiem
 *   ILS (oba z-index 11). Nawet gdyby jakiś element HUD-u urósł, to on
 *   zasłoni ściągawkę, a nie odwrotnie. `#hud` ma `pointer-events:none`,
 *   więc kliknięcia i tak docierają do naszego panelu. Arkusz kompaktowy
 *   jest wyjątkiem — to świadome wywołanie gracza, więc idzie nad HUD.
 */

import { AIRCRAFT } from './aircraft.js';

/* ================================================================== */
/*  Stałe                                                             */
/* ================================================================== */

const STYLE_ID = 'cs-cheatsheet-style';
const STORAGE_KEY = 'skyroutes.cheatsheet';

/** Po tylu sekundach od pokazania panel sam zwija się do uchwytu. */
const AUTO_COLLAPSE_S = 12;

/** Progi trybu kompaktowego (telefon / mały ekran). */
const MIN_WIDTH = 900;
const MIN_HEIGHT = 560;

/** m/s → węzły. */
const MS_TO_KT = 1.94384;

/* --- paleta zgodna ze style.css (nie importujemy CSS, powielamy wartości) --- */
const C_PANEL = 'rgba(10,22,38,.92)';
const C_BOX = 'rgba(6,16,28,.78)';
const C_LINE = 'rgba(120,190,255,.28)';
const C_ACCENT = '#4cc2ff';
const C_ACCENT2 = '#ffd24c';
const C_TEXT = '#dceaf7';
const MONO = 'ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace';

/* ================================================================== */
/*  Treść ściągawki                                                   */
/* ================================================================== */

/**
 * Grupy klawiszy. Każdy wpis spisany z KODU, nie z dokumentacji:
 *   input.js  — W/S/A/D, strzałki, Q/E, Shift/Ctrl, cyfry, „=", spacja,
 *               G, F, C, T, X, Z, R, Esc/P
 *   main.js   — M (dźwięk), B (bramki), I (wskaźnik ILS)
 *   ui.js     — Enter w menu (nie wypisujemy: ściągawki nie ma w menu)
 *   ten plik  — H (ściągawka)
 */
const GROUPS = [
  {
    title: 'LOT',
    rows: [
      ['W / ↑', 'dziób w dół — nurkujesz i nabierasz prędkości'],
      ['S / ↓', 'dziób w górę — wznosisz się i tracisz prędkość'],
      ['A / ←', 'przechył w lewo (skrzydło w dół = zakręt w lewo)'],
      ['D / →', 'przechył w prawo'],
      ['Q / E', 'ster kierunku: nos w lewo / w prawo, na ziemi kierowanie'],
    ],
  },
  {
    title: 'MOC',
    rows: [
      ['Shift', 'więcej ciągu — trzymaj'],
      ['Ctrl', 'mniej ciągu — trzymaj'],
      ['0 … 9 , =', 'ciąg od razu: 0 = jałowy, 5 = 50 %, „=" = pełny'],
      ['X', 'spoilery o stopień dalej (0→1→2→3→0) — hamują w locie'],
      ['Z', 'spoilery schowane natychmiast'],
      ['R', 'odwracacze ciągu — trzymaj po przyziemieniu'],
    ],
  },
  {
    title: 'SAMOLOT',
    rows: [
      ['G', 'podwozie w górę / w dół (na ziemi zablokowane)'],
      ['F', 'klapy 0 → 1 → 2 → 0 — unoszą przy małej prędkości'],
      ['spacja', 'hamulce; pierwsze naciśnięcie zwalnia postojowy'],
    ],
  },
  {
    title: 'WIDOK I GRA',
    rows: [
      ['C', 'kamera: za samolotem / kokpit / z boku / wieża'],
      ['T', 'przyspieszenie czasu ×1 → ×2 → ×4 (wysoko i daleko od lotniska)'],
      ['I', 'wskaźnik ILS — ścieżka prosto na pas'],
      ['B', 'bramki ścieżki podejścia w powietrzu'],
      ['M', 'dźwięk włączony / wyciszony'],
      ['Esc / P', 'pauza'],
      ['H', 'ta ściągawka — zwiń albo rozwiń'],
    ],
  },
];

/* ================================================================== */
/*  Pomocnicze                                                        */
/* ================================================================== */

const hasDocument = () => typeof document !== 'undefined' && !!document.createElement;

function clampNum(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Prędkość obrotu [m/s] → tekst w węzłach. */
function rotateKt(ms) {
  const v = Number(ms);
  if (!isFinite(v) || v <= 0) return null;
  return Math.round(v * MS_TO_KT);
}

/** Zakres prędkości obrotu całej floty — używany, dopóki nie znamy samolotu. */
function fleetRotateText() {
  const all = [];
  if (Array.isArray(AIRCRAFT)) {
    for (const a of AIRCRAFT) {
      const kt = a && a.perf ? rotateKt(a.perf.rotateSpeed) : null;
      if (kt) all.push(kt);
    }
  }
  if (!all.length) return 'prędkości obrotu';
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  return lo === hi ? `${lo} kt` : `${lo}–${hi} kt`;
}

/** Czy fokus siedzi w polu tekstowym (wtedy klawisz H należy do gracza, nie do nas). */
function isTypingTarget(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/* ================================================================== */
/*  Arkusz stylów                                                     */
/* ================================================================== */

/*
 * UMIEJSCOWIENIE — dolny pas, wyśrodkowany w poziomie.
 *
 * Zajęte obszary HUD-u (policzone w docs/integracja-cheatsheet.md):
 *   góra 0–96 px          — prędkość, busola, wysokość, mnożnik czasu
 *   lewa krawędź w pionie — ciąg, V/S, wiatr, flagi (środek ±150 px)
 *   prawa krawędź         — minimapa i nawigacja (środek ±150 px)
 *   55–75 % wysokości     — przyrządy pokładowe (instruments.js, 660 px szer.)
 *   środek-dół            — wskaźnik ILS (approach.js, top 53 %, ~205 px wys.)
 *   dolne rogi            — drążek i suwak ciągu (sterowanie dotykowe)
 *
 * Jedyny duży wolny prostokąt to pas MIĘDZY dolną krawędzią przyrządów
 * a dolnymi rogami. Stąd:
 *   - `bottom:12px` i `max-height:min(252px,17vh)` trzymają górną krawędź
 *     poniżej przyrządów i wskaźnika ILS nawet na 1024×768,
 *   - `width:min(1040px,calc(100vw - 480px))` zostawia po 240 px marginesu
 *     na drążek (lewo) i suwak ciągu z przyciskami (prawo).
 */
const CSS = `
.cs-root{
  position:fixed; left:50%; bottom:calc(env(safe-area-inset-bottom) + 12px);
  transform:translateX(-50%);
  z-index:9;
  display:none;
  font-family:${MONO};
  color:${C_TEXT};
  text-shadow:0 1px 4px rgba(0,0,0,.8);
  pointer-events:none;
}
.cs-root.cs-on{ display:block; }

/* ---------- uchwyt „? STEROWANIE" ---------- */
.cs-handle{
  display:none;
  margin:0 auto;
  padding:5px 12px;
  font-family:${MONO};
  font-size:10px; line-height:1.2; letter-spacing:2px;
  color:${C_TEXT};
  background:${C_BOX};
  border:1px solid ${C_LINE};
  border-radius:9px;
  opacity:.62;
  cursor:pointer;
  pointer-events:auto;
  transition:opacity .18s ease, border-color .18s ease;
}
.cs-handle:hover{ opacity:1; border-color:${C_ACCENT}; }
.cs-handle b{ color:${C_ACCENT}; font-weight:700; margin-right:6px; }
.cs-root.cs-shut .cs-handle{ display:block; }

/* ---------- panel ---------- */
.cs-panel{
  display:none;
  width:min(1040px, calc(100vw - 480px));
  max-height:min(252px, 17vh);
  overflow-y:auto;
  overscroll-behavior:contain;
  touch-action:pan-y;
  padding:8px 12px 10px;
  background:${C_PANEL};
  border:1px solid ${C_LINE};
  border-radius:12px;
  box-shadow:0 12px 36px rgba(0,0,0,.45);
  pointer-events:auto;
  opacity:.9;
  transition:opacity .18s ease;
}
.cs-panel:hover{ opacity:1; }
.cs-root.cs-open .cs-panel{ display:block; }

.cs-head{
  display:flex; align-items:center; gap:10px;
  padding-bottom:6px; margin-bottom:6px;
  border-bottom:1px solid ${C_LINE};
}
.cs-name{ font-size:10px; letter-spacing:2.5px; color:${C_ACCENT}; font-weight:700; }
.cs-sub{ font-size:9px; letter-spacing:1.2px; opacity:.5; }
.cs-plane{ margin-left:auto; font-size:9px; letter-spacing:1.2px; color:${C_ACCENT2}; opacity:.9; }
.cs-x{
  flex:0 0 auto;
  width:22px; height:22px; padding:0;
  font-family:${MONO}; font-size:13px; line-height:1;
  color:${C_TEXT};
  background:${C_BOX};
  border:1px solid ${C_LINE};
  border-radius:7px;
  cursor:pointer;
  opacity:.65;
}
.cs-x:hover{ opacity:1; border-color:${C_ACCENT}; }

.cs-cols{ display:flex; flex-wrap:wrap; gap:4px 18px; align-items:flex-start; }
.cs-col{ flex:1 1 180px; min-width:170px; }
.cs-col h4{
  margin:0 0 3px; font-size:8.5px; letter-spacing:2px;
  font-weight:600; opacity:.52;
}
.cs-row{ display:flex; gap:7px; align-items:baseline; line-height:1.45; }
.cs-row kbd{
  flex:0 0 auto; min-width:52px;
  font-family:${MONO}; font-size:9.5px; letter-spacing:.5px;
  color:${C_ACCENT}; background:none; border:0; padding:0;
}
.cs-row span{ font-size:9.5px; opacity:.72; }

/* ---------- „PIERWSZY LOT" ---------- */
.cs-first{ flex:1 1 230px; min-width:210px; }
.cs-first h4{ color:${C_ACCENT2}; opacity:.8; }
.cs-first ol{ margin:0; padding-left:15px; }
.cs-first li{ font-size:9.5px; line-height:1.45; opacity:.78; }
.cs-first li i{ font-style:normal; color:${C_ACCENT}; }
.cs-first li b{ color:${C_ACCENT2}; font-weight:700; }

/* ================= tryb kompaktowy (telefon / małe okno) =================
   Uchwyt znika całkowicie — gracz prosił, żeby na telefonie nic nie zajmowało
   miejsca. Panel wywołany ręcznie staje się wyśrodkowanym, przewijalnym
   arkuszem; tylko on wychodzi nad HUD, bo to świadome wywołanie. */
.cs-root.cs-compact{
  left:50%; top:50%; bottom:auto;
  transform:translate(-50%,-50%);
  z-index:30;
}
.cs-root.cs-compact.cs-shut{ display:none; }
.cs-root.cs-compact .cs-handle{ display:none; }
.cs-root.cs-compact .cs-panel{
  width:min(92vw, 430px);
  max-height:min(74vh, 560px);
  opacity:1;
  padding:10px 12px 12px;
}
.cs-root.cs-compact .cs-cols{ display:block; }
.cs-root.cs-compact .cs-col,
.cs-root.cs-compact .cs-first{ margin-bottom:8px; }
.cs-root.cs-compact .cs-row kbd{ min-width:56px; }

@media (prefers-reduced-motion: reduce){
  .cs-handle, .cs-panel{ transition:none; }
}
`;

/** Jeden arkusz na całą stronę — kolejne instancje go nie powielają. */
function injectStyle() {
  if (!hasDocument()) return;
  if (document.getElementById && document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  const host = document.head || document.body || document.documentElement;
  if (host && host.appendChild) host.appendChild(style);
}

/* ================================================================== */
/*  Trwałość stanu                                                    */
/* ================================================================== */

function readPrefs() {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return saved && typeof saved === 'object' ? saved : null;
  } catch (e) {
    // tryb prywatny albo zepsuty JSON — lecimy z domyślnymi
    return null;
  }
}

function writePrefs(data) {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    /* brak miejsca albo zablokowany storage — ignorujemy */
  }
}

/* ================================================================== */
/*  Fabryka                                                           */
/* ================================================================== */

/**
 * @param {object} [opts]
 * @param {HTMLElement} [opts.mount]        rodzic (domyślnie document.body)
 * @param {number} [opts.autoCollapseS]     ile sekund panel wisi po `show()`
 * @param {boolean} [opts.forceCompact]     wymuszenie trybu kompaktowego (testy)
 * @returns {object} API ściągawki
 */
export function createCheatsheet(opts = {}) {
  const autoCollapseS = Number.isFinite(opts.autoCollapseS)
    ? clampNum(opts.autoCollapseS, 0, 600)
    : AUTO_COLLAPSE_S;

  /* ------------------------- stan ------------------------- */

  const prefs = readPrefs();
  // Gracz, który ZWINĄŁ ściągawkę, nie chce jej oglądać w kolejnych lotach.
  let open = !(prefs && prefs.collapsed === true);
  let visible = false;
  let compact = false;
  let disposed = false;
  let autoTimer = null;
  /** Czy bieżące rozwinięcie pochodzi z automatu (a nie z decyzji gracza). */
  let autoPhase = false;
  let aircraft = null;

  /* ---------------------- brak DOM ------------------------ */
  // Moduł musi dać się zaimportować w node (testy, SSR) bez wyjątku.
  if (!hasDocument()) {
    return makeHeadlessApi();
  }

  injectStyle();

  const doc = document;
  const win = typeof window !== 'undefined' ? window : null;
  const mount =
    (opts.mount && opts.mount.appendChild ? opts.mount : null) ||
    doc.body ||
    doc.documentElement;

  /* ------------------------- DOM -------------------------- */

  const root = doc.createElement('div');
  root.className = 'cs-root cs-shut';

  // Uchwyt „? STEROWANIE"
  const handle = doc.createElement('button');
  handle.type = 'button';
  handle.className = 'cs-handle';
  handle.title = 'Ściągawka sterowania (H)';
  const handleMark = doc.createElement('b');
  handleMark.textContent = '?';
  handle.appendChild(handleMark);
  handle.appendChild(doc.createTextNode('STEROWANIE'));
  root.appendChild(handle);

  // Panel
  const panel = doc.createElement('section');
  panel.className = 'cs-panel';
  panel.setAttribute('aria-label', 'Ściągawka sterowania');

  const head = doc.createElement('div');
  head.className = 'cs-head';

  const nameEl = doc.createElement('div');
  nameEl.className = 'cs-name';
  nameEl.textContent = 'STEROWANIE';
  head.appendChild(nameEl);

  const subEl = doc.createElement('div');
  subEl.className = 'cs-sub';
  subEl.textContent = 'H — zwiń / rozwiń';
  head.appendChild(subEl);

  const planeEl = doc.createElement('div');
  planeEl.className = 'cs-plane';
  head.appendChild(planeEl);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cs-x';
  closeBtn.title = 'Zwiń ściągawkę (H)';
  closeBtn.setAttribute('aria-label', 'Zwiń ściągawkę');
  closeBtn.textContent = '×';
  head.appendChild(closeBtn);

  panel.appendChild(head);

  const cols = doc.createElement('div');
  cols.className = 'cs-cols';

  for (const group of GROUPS) {
    const col = doc.createElement('div');
    col.className = 'cs-col';

    const h = doc.createElement('h4');
    h.textContent = group.title;
    col.appendChild(h);

    for (const [key, desc] of group.rows) {
      const row = doc.createElement('div');
      row.className = 'cs-row';
      const kbd = doc.createElement('kbd');
      kbd.textContent = key;
      const span = doc.createElement('span');
      span.textContent = desc;
      row.appendChild(kbd);
      row.appendChild(span);
      col.appendChild(row);
    }
    cols.appendChild(col);
  }

  /* --- kolumna „PIERWSZY LOT" (prędkość obrotu zależy od samolotu) --- */

  const first = doc.createElement('div');
  first.className = 'cs-first';
  const firstH = doc.createElement('h4');
  firstH.textContent = 'PIERWSZY LOT';
  first.appendChild(firstH);

  const firstList = doc.createElement('ol');
  const liBrake = doc.createElement('li');
  const liPower = doc.createElement('li');
  const liRotate = doc.createElement('li');
  const liGear = doc.createElement('li');

  liBrake.appendChild(doc.createTextNode('Zwolnij hamulec postojowy — naciśnij '));
  liBrake.appendChild(kbdText(doc, 'SPACJĘ'));
  liBrake.appendChild(doc.createTextNode('; żółta flaga HAMULEC POSTOJOWY zgaśnie.'));

  liPower.appendChild(doc.createTextNode('Ciąg na maksimum: przytrzymaj '));
  liPower.appendChild(kbdText(doc, 'Shift'));
  liPower.appendChild(doc.createTextNode(' albo naciśnij '));
  liPower.appendChild(kbdText(doc, '='));
  liPower.appendChild(doc.createTextNode('. Kierunek na pasie trzymaj '));
  liPower.appendChild(kbdText(doc, 'Q'));
  liPower.appendChild(doc.createTextNode(' / '));
  liPower.appendChild(kbdText(doc, 'E'));
  liPower.appendChild(doc.createTextNode('.'));

  // Treść punktu 3 jest przepisywana przy każdej zmianie samolotu.
  const rotateBefore = doc.createTextNode('Przy prędkości obrotu (');
  const rotateValue = doc.createElement('b');
  const rotateAfter = doc.createTextNode(
    ') ściągnij wolant do siebie — klawisz S — i trzymaj, aż koła oderwą się od pasa.'
  );
  liRotate.appendChild(rotateBefore);
  liRotate.appendChild(rotateValue);
  liRotate.appendChild(rotateAfter);

  liGear.appendChild(doc.createTextNode('Po oderwaniu schowaj podwozie — '));
  liGear.appendChild(kbdText(doc, 'G'));
  liGear.appendChild(doc.createTextNode(' — i wznoś się spokojnie, z lekko zadartym dziobem.'));

  firstList.appendChild(liBrake);
  firstList.appendChild(liPower);
  firstList.appendChild(liRotate);
  firstList.appendChild(liGear);
  first.appendChild(firstList);
  cols.appendChild(first);

  panel.appendChild(cols);
  root.appendChild(panel);

  if (mount && mount.appendChild) mount.appendChild(root);

  /** Mały pomocnik: `<i>` w roli etykiety klawisza w zdaniu. */
  function kbdText(d, text) {
    const i = d.createElement('i');
    i.textContent = text;
    return i;
  }

  /* --------------------- tryb kompaktowy ------------------ */

  const mqList = win && typeof win.matchMedia === 'function'
    ? win.matchMedia(`(max-width:${MIN_WIDTH - 1}px),(max-height:${MIN_HEIGHT - 1}px)`)
    : null;

  function detectTouch() {
    if (!win) return false;
    if ('ontouchstart' in win) return true;
    const nav = win.navigator;
    return !!(nav && typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 0);
  }

  function detectSmall() {
    if (mqList && typeof mqList.matches === 'boolean') return mqList.matches;
    if (!win) return false;
    const w = win.innerWidth || 0;
    const h = win.innerHeight || 0;
    if (!w || !h) return false;
    return w < MIN_WIDTH || h < MIN_HEIGHT;
  }

  function refreshCompact() {
    const next = opts.forceCompact === true || detectTouch() || detectSmall();
    if (next === compact) return;
    compact = next;
    root.classList.toggle('cs-compact', compact);
    // Przejście na mały ekran nie może zostawić otwartego arkusza na pół ekranu
    // (chyba że gracz otworzył go sam — wtedy to jego decyzja).
    if (compact && autoPhase) {
      autoPhase = false;
      clearAuto();
      applyOpen(false);
    }
    paint();
  }

  compact = opts.forceCompact === true || detectTouch() || detectSmall();
  root.classList.toggle('cs-compact', compact);

  /* ----------------------- rysowanie ---------------------- */

  function paint() {
    root.classList.toggle('cs-on', visible);
    root.classList.toggle('cs-open', open);
    root.classList.toggle('cs-shut', !open);
    handle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function paintAircraft() {
    const perf = aircraft && aircraft.perf ? aircraft.perf : null;
    const kt = perf ? rotateKt(perf.rotateSpeed) : null;
    if (kt) {
      rotateValue.textContent = `ok. ${kt} kt`;
      planeEl.textContent = `${aircraft.short || aircraft.name || ''} · obrót ${kt} kt`;
    } else {
      rotateValue.textContent = fleetRotateText();
      planeEl.textContent = '';
    }
  }

  paintAircraft();
  paint();

  /* ------------------- automat zwijania ------------------- */

  function clearAuto() {
    if (autoTimer !== null) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function armAuto() {
    clearAuto();
    if (!autoPhase || !visible || compact || autoCollapseS <= 0) return;
    autoTimer = setTimeout(() => {
      autoTimer = null;
      if (!autoPhase) return;
      // Automat NIE zapisuje preferencji — zwinięcie z automatu nie jest
      // decyzją gracza i w kolejnym locie panel znów ma się pokazać.
      autoPhase = false;
      open = false;
      paint();
    }, autoCollapseS * 1000);
  }

  /* ------------------- przełączanie stanu ----------------- */

  /** Zmiana `open` bez zapisu (automat, zmiana trybu). */
  function applyOpen(next) {
    open = !!next;
    paint();
  }

  /** Zmiana `open` z zapisem — to decyzja gracza. */
  function setOpen(next) {
    autoPhase = false;
    clearAuto();
    applyOpen(next);
    writePrefs({ collapsed: !open });
  }

  /* --------------------- nasłuchy ------------------------- */

  function onHandleClick(e) {
    if (e && e.preventDefault) e.preventDefault();
    setOpen(true);
  }

  function onCloseClick(e) {
    if (e && e.preventDefault) e.preventDefault();
    setOpen(false);
  }

  /** Najechanie myszą wstrzymuje automat — gracz właśnie czyta. */
  function onPanelEnter() {
    clearAuto();
  }

  function onPanelLeave() {
    armAuto();
  }

  function onKeyDown(e) {
    if (!e || e.repeat) return;
    // Skróty systemowe (Cmd+H, Ctrl+H, Alt+H) zostawiamy przeglądarce.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;

    const code = e.code || '';
    const key = typeof e.key === 'string' ? e.key : '';
    const hit =
      code === 'KeyH' ||
      code === 'Slash' ||
      code === 'NumpadDivide' ||
      key === 'h' ||
      key === 'H' ||
      key === '?' ||
      key === '/';
    if (!hit) return;
    if (!visible) return; // w menu / pauzie / na wyniku ściągawki nie ma

    if (e.preventDefault) e.preventDefault();
    setOpen(!open);
  }

  function onMediaChange() {
    refreshCompact();
  }

  let bound = false;

  function bind() {
    if (bound) return;
    bound = true;
    handle.addEventListener('click', onHandleClick);
    closeBtn.addEventListener('click', onCloseClick);
    panel.addEventListener('pointerenter', onPanelEnter);
    panel.addEventListener('pointerleave', onPanelLeave);
    if (win) {
      win.addEventListener('keydown', onKeyDown);
      win.addEventListener('resize', onMediaChange);
      win.addEventListener('orientationchange', onMediaChange);
    }
    if (mqList) {
      if (typeof mqList.addEventListener === 'function') {
        mqList.addEventListener('change', onMediaChange);
      } else if (typeof mqList.addListener === 'function') {
        mqList.addListener(onMediaChange); // Safari < 14
      }
    }
  }

  function unbind() {
    if (!bound) return;
    bound = false;
    handle.removeEventListener('click', onHandleClick);
    closeBtn.removeEventListener('click', onCloseClick);
    panel.removeEventListener('pointerenter', onPanelEnter);
    panel.removeEventListener('pointerleave', onPanelLeave);
    if (win) {
      win.removeEventListener('keydown', onKeyDown);
      win.removeEventListener('resize', onMediaChange);
      win.removeEventListener('orientationchange', onMediaChange);
    }
    if (mqList) {
      if (typeof mqList.removeEventListener === 'function') {
        mqList.removeEventListener('change', onMediaChange);
      } else if (typeof mqList.removeListener === 'function') {
        mqList.removeListener(onMediaChange);
      }
    }
  }

  bind();

  /* ------------------------- API -------------------------- */

  function setVisible(v) {
    if (disposed) return;
    const next = !!v;
    if (next === visible) return;
    visible = next;

    if (visible) {
      refreshCompact();
      // Start lotu: jeśli gracz nie zwinął ściągawki na stałe, pokazujemy ją
      // na AUTO_COLLAPSE_S sekund, a potem sama zjeżdża do uchwytu.
      const prefCollapsed = (readPrefs() || {}).collapsed === true;
      if (compact) {
        applyOpen(false); // telefon: zero zajętego miejsca
      } else if (prefCollapsed) {
        applyOpen(false);
      } else {
        autoPhase = true;
        applyOpen(true);
        armAuto();
      }
    } else {
      autoPhase = false;
      clearAuto();
    }
    paint();
  }

  const api = {
    show() {
      setVisible(true);
    },
    hide() {
      setVisible(false);
    },
    toggle() {
      setVisible(!visible);
    },
    setVisible,

    /** Rozwinięcie panelu — zapisywane w localStorage. */
    open() {
      if (disposed || !visible) return;
      setOpen(true);
    },
    close() {
      if (disposed) return;
      setOpen(false);
    },
    /** To wołaj z przycisku „?" w interfejsie dotykowym i spod klawisza H. */
    toggleOpen() {
      if (disposed || !visible) return;
      setOpen(!open);
    },

    /**
     * @param {object|null} spec element AIRCRAFT[] z aircraft.js
     */
    setAircraft(spec) {
      if (disposed) return;
      aircraft = spec && spec.perf ? spec : null;
      paintAircraft();
    },

    /** Ręczne przeliczenie trybu kompaktowego (np. po zmianie układu). */
    refresh() {
      if (!disposed) refreshCompact();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearAuto();
      unbind();
      if (root.parentNode) root.parentNode.removeChild(root);
    },

    get isVisible() {
      return visible;
    },
    get isOpen() {
      return visible && open;
    },
    get isCompact() {
      return compact;
    },
    get element() {
      return root;
    },
    /** Klawisz wywołania — do podpowiedzi w interfejsie. */
    hotkey: 'H',
  };

  return api;

  /* --------- wariant bez DOM (node, testy jednostkowe) ------ */
  function makeHeadlessApi() {
    return {
      show() {
        visible = true;
      },
      hide() {
        visible = false;
      },
      toggle() {
        visible = !visible;
      },
      setVisible(v) {
        visible = !!v;
      },
      open() {
        open = true;
      },
      close() {
        open = false;
      },
      toggleOpen() {
        open = !open;
      },
      setAircraft(spec) {
        aircraft = spec || null;
      },
      refresh() {},
      dispose() {
        disposed = true;
      },
      get isVisible() {
        return visible;
      },
      get isOpen() {
        return visible && open;
      },
      get isCompact() {
        return true;
      },
      get element() {
        return null;
      },
      hotkey: 'H',
    };
  }
}

export default createCheatsheet;
