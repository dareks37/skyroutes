/**
 * instruments.js — brakujące przyrządy pokładowe: żyroskop PIONOWY
 * (sztuczny horyzont) i żyroskop POZIOMY (busola / HSI z kursem podejścia).
 *
 * Moduł jest samowystarczalny i NIE dotyka żadnego istniejącego pliku:
 * cały interfejs buduje dynamicznie (document.createElement + wstrzyknięty
 * <style> z prefiksem klas `inst-`), a same tarcze rysuje na dwóch
 * elementach <canvas> (płynniej i taniej niż dziesiątki węzłów DOM).
 *
 * Czego tu NIE MA — świadomie, żeby nie dublować innych modułów:
 *   • radiowysokościomierza (wysokość nad terenem) — robi to hud.js,
 *   • belek ILS / ścieżki schodzenia — robi to approach.js.
 * Ten moduł odpowiada na dwa pozostałe pytania gracza: „jak jestem
 * ustawiony w powietrzu" i „jakim kursem podchodzić do lotniska".
 *
 * Układ świata (za airports.js): +X = wschód, -Z = północ, +Y = w górę,
 * kurs w stopniach: 0 = północ, 90 = wschód.
 *
 * KONWENCJA ZNAKÓW (zgodna z physics.js):
 *   flight.pitch  [rad] — dodatni = dziób w GÓRĘ,
 *   flight.bank   [rad] — dodatni = przechył w PRAWO (prawe skrzydło w dół).
 *   Sztuczny horyzont obraca linię horyzontu o `-bank`, więc przy przechyle
 *   w prawo ziemia „wychodzi" po prawej stronie tarczy — dokładnie tak, jak
 *   widzi to pilot przez szybę.
 *
 * Użycie:
 *   import { createInstruments } from './instruments.js';
 *   const inst = createInstruments();
 *   inst.setTarget(airport, approachHeadingDeg);
 *   inst.update(dt, flight, info);
 *   inst.setVisible(true); inst.setScale(0.8); inst.dispose();
 *
 * Szczegóły integracji: docs/integracja-instruments.md
 */

import { getAirport, runwayLabel, vectorToHeading } from './airports.js';

/* ================================================================== */
/*  Stałe                                                             */
/* ================================================================== */

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const TAU = Math.PI * 2;

const MS_TO_KT = 1.94384;
const M_PER_NM = 1852;

/** Maksymalnie 30 przerysowań na sekundę — gra ma działać też na telefonie. */
const DRAW_FPS = 30;
const DRAW_INTERVAL = 1 / DRAW_FPS;

/**
 * Stałe wygładzania wykładniczego: a = 1 - exp(-k*dt).
 *
 * k = 12 dla pochylenia i przechyłu to stała czasowa τ = 1/k ≈ 83 ms.
 * Dobór: przy 30 Hz (dt = 33 ms) współczynnik wynosi 0,33, więc drgania
 * pojedynczej klatki fizyki są tłumione ~3-krotnie, a opóźnienie (83 ms)
 * jest wyraźnie krótsze od czasu reakcji człowieka (~250 ms) — przyrząd
 * nadal „mówi prawdę". Przy maksymalnej prędkości przechylania ciężkiej
 * maszyny (~1 rad/s) ustalony błąd nadążania to rate·τ ≈ 0,083 rad ≈ 4,8°,
 * czyli mniej niż grubość kreski na skali przechyłu.
 *
 * Kurs wygładzamy nieco wolniej (k = 9), bo róża kompasowa z drgającą
 * podziałką jest męcząca dla oka, a kurs zmienia się z natury wolniej.
 * Namiar na lotnisko i wiatr to dane „nawigacyjne" — tam zwłoka nie szkodzi
 * (k = 5 i k = 2), a chroni przed nerwowym drganiem igły tuż nad lotniskiem.
 */
const K_ATTITUDE = 12;
const K_HEADING = 9;
const K_BEARING = 5;
const K_WIND = 2;

/** Dopuszczalne odchylenie od kursu podejścia uznawane za „na kursie". */
const ON_COURSE_DEG = 5;

/** Progi ostrzeżeń na sztucznym horyzoncie. */
const WARN_BANK_DEG = 60;
const WARN_PITCH_DEG = 30;

/** Powyżej tylu węzłów wiatr boczny jest podświetlany na żółto. */
const WARN_CROSSWIND_KT = 12;

/** Histereza przy automatycznym wyborze kierunku pasa [°]. */
const COURSE_SWITCH_MARGIN = 20;

/* ---- kolory (spójne ze style.css) ---- */
const C_TEXT = '#dceaf7';
const C_ACCENT = '#4cc2ff';
const C_ACCENT2 = '#ffd24c';
const C_OK = '#58e08a';
const C_BAD = '#ff5c5c';
const C_LINE = 'rgba(120,190,255,0.28)';
const C_LINE_SOFT = 'rgba(120,190,255,0.18)';
const C_BG = 'rgba(6,16,28,0.55)';
const C_HORIZON = '#eaf4ff';

/* ---- czcionki (prealokowane napisy — zero sklejania w pętli) ---- */
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const F_LADDER = `8px ${MONO}`;
const F_ROSE = `9px ${MONO}`;
const F_ROSE_CARD = `bold 10px ${MONO}`;
const F_HDG = `bold 13px ${MONO}`;
const F_WARN = `bold 8px ${MONO}`;

/* ---- geometria sztucznego horyzontu ---- */
const ADI_SIZE = 136;
const ADI_CX = 68;
const ADI_CY = 68;
const ADI_R = 58; // promień kuli
const ADI_PPD = 1.6; // pikseli na stopień pochylenia (±30° mieści się w tarczy)

/** Znaczniki skali przechyłu: [stopnie, długość kreski]. */
const BANK_TICKS = [
  [10, 5],
  [20, 5],
  [30, 7],
  [45, 9],
  [60, 9],
];

/* ---- geometria HSI ---- */
const HSI_W = 150;
const HSI_H = 160;
const HSI_CX = 75;
const HSI_CY = 90;
const HSI_R = 62;

/** Podpisy róży kompasowej co 30°. */
const ROSE_LABELS = ['N', '03', '06', 'E', '12', '15', 'S', '21', '24', 'W', '30', '33'];

/* ================================================================== */
/*  Pomocnicze                                                        */
/* ================================================================== */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function num(v, fallback = 0) {
  return typeof v === 'number' && isFinite(v) ? v : fallback;
}

/** Normalizacja kąta do [0, 360). */
function norm360(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * Różnica kątów w stopniach sprowadzona do (-180, 180].
 * Dodatnia = `a` leży w PRAWO od `b`.
 *
 * To tutaj siedzi klasyczny błąd przy przejściu przez 0/360:
 * angleDiff(10, 350) = +20 (w prawo), a nie -340.
 *
 * Dokładnie 180° jest dwuznaczne (nawrót w lewo i w prawo kosztuje tyle
 * samo) — zwracamy +180, żeby podpowiedź nie migała między „w lewo"
 * i „w prawo" przy kursie odwrotnym do pasa.
 */
function angleDiff(a, b) {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  return d === -180 ? 180 : d;
}

/** Wygładzanie wykładnicze liczb. */
function smooth(prev, target, k, dt) {
  if (!(dt > 0)) return prev;
  return prev + (target - prev) * (1 - Math.exp(-k * dt));
}

/** Wygładzanie kątów (po najkrótszej drodze — bez skoku na 0/360). */
function smoothAngle(prev, target, k, dt) {
  if (!(dt > 0)) return prev;
  return norm360(prev + angleDiff(target, prev) * (1 - Math.exp(-k * dt)));
}

const hasDocument = () => typeof document !== 'undefined' && !!document.createElement;

/**
 * Wybór kierunku pasa, którym wypada podchodzić.
 *
 * Pas ma dwa kierunki: `ap.heading` oraz `ap.heading + 180`. Wybieramy ten,
 * do którego samolot ma mniejszą zmianę kursu. Jako kurs odniesienia bierzemy
 * NAMIAR NA LOTNISKO (gdy jesteśmy dalej niż kilometr), a nie chwilowy kurs
 * maszyny — inaczej każdy zakręt w strefie oczekiwania przerzucałby
 * podpowiedź z pasa 09 na 27 i z powrotem. Blisko lotniska, gdzie namiar
 * potrafi obrócić się o 180° w kilka sekund, liczy się już własny kurs.
 *
 * @param {object} ap        lotnisko z AIRPORTS
 * @param {number} x         pozycja samolotu X [m]
 * @param {number} z         pozycja samolotu Z [m]
 * @param {number} headingDeg kurs samolotu [°]
 * @param {number} [currentCourse] poprzednio wybrany kurs (histereza)
 * @returns {number} kurs podejścia [°]
 */
export function pickApproachCourse(ap, x, z, headingDeg, currentCourse) {
  if (!ap) return NaN;
  const a = norm360(num(ap.heading));
  const b = norm360(a + 180);

  const dx = num(ap.x) - num(x);
  const dz = num(ap.z) - num(z);
  const dist = Math.hypot(dx, dz);

  // Kurs odniesienia: „z której strony nadlatuję".
  const ref = dist > 1000 ? vectorToHeading(dx, dz) : norm360(num(headingDeg));

  const ea = Math.abs(angleDiff(a, ref));
  const eb = Math.abs(angleDiff(b, ref));
  const best = ea <= eb ? a : b;

  // Histereza — nie przerzucamy podpowiedzi przy minimalnej przewadze.
  if (typeof currentCourse === 'number' && isFinite(currentCourse)) {
    const cur = norm360(currentCourse);
    if (cur === a || cur === b) {
      const eCur = cur === a ? ea : eb;
      const eOther = cur === a ? eb : ea;
      if (eCur - eOther < COURSE_SWITCH_MARGIN) return cur;
    }
  }
  return best;
}

/* ================================================================== */
/*  Styl (wstrzykiwany raz na stronę)                                 */
/* ================================================================== */

const STYLE_ID = 'inst-style';

const CSS = `
.inst-wrap{
  position:fixed; left:50%; top:60%;
  z-index:11; pointer-events:none;
  display:flex; align-items:center; justify-content:center;
  /* Szczelina między przyrządami = korytarz dla wskaźnika ILS z approach.js
     (ten ma 140 px szerokości, na niskich oknach skalowany do ~115 px).
     Skala kontenera zmniejsza także tę szczelinę, więc proporcja zostaje. */
  gap:280px;
  transform:translate(-50%,-50%) scale(1);
  transform-origin:50% 50%;
  font-family:${MONO};
  color:${C_TEXT}; text-shadow:0 1px 4px rgba(0,0,0,.8);
  opacity:0; visibility:hidden;
  transition:opacity .25s ease;
}
.inst-wrap.inst-on{ opacity:1; visibility:visible; }
.inst-wrap.inst-gone{ display:none; }

.inst-panel{
  background:${C_BG};
  border:1px solid ${C_LINE};
  border-radius:12px;
  padding:5px 7px 7px;
  text-align:center;
}
.inst-panel canvas{ display:block; margin:0 auto; }
/* Oba panele MUSZĄ mieć tę samą szerokość: kontener jest wyśrodkowany,
   więc przy różnych szerokościach szczelina przestałaby leżeć na osi
   ekranu i jeden z przyrządów wchodziłby na wskaźnik ILS. */
.inst-adi, .inst-hsi{ width:190px; }

.inst-title{
  font-size:7.5px; letter-spacing:2px; opacity:.5;
  margin-bottom:4px; white-space:nowrap;
}
.inst-cap{
  font-size:9px; letter-spacing:.8px; opacity:.62;
  margin-top:3px; white-space:nowrap;
}
.inst-cap i{ font-style:normal; color:${C_ACCENT}; opacity:.95; }

.inst-rw{
  font-size:9px; letter-spacing:.7px; margin-top:6px;
  color:${C_OK}; white-space:nowrap;
}
.inst-rw.inst-dim{ color:rgba(220,234,247,.42); }
.inst-turn{
  font-size:12px; font-weight:700; letter-spacing:.8px;
  margin-top:3px; color:${C_ACCENT2}; white-space:nowrap;
}
.inst-turn.inst-ok{ color:${C_OK}; }
.inst-nav, .inst-wind{
  font-size:8.5px; letter-spacing:.5px; opacity:.6;
  margin-top:2px; white-space:nowrap;
}
.inst-wind.inst-warn{ color:${C_ACCENT2}; opacity:.95; }
.inst-off{ display:none; }

/* Niskie okno (telefon w poziomie): przyrządy wędrują wyżej, żeby zmieścić
   się nad komunikatem (#message, bottom 18%) i nad przyciskami dotykowymi. */
@media (max-height:560px){ .inst-wrap{ top:55%; } }
@media (max-height:440px){ .inst-wrap{ top:48%; } }
`;

let styleEl = null;

function injectStyle() {
  if (!hasDocument()) return null;
  if (styleEl && styleEl.parentNode) return styleEl;
  const existing = document.getElementById ? document.getElementById(STYLE_ID) : null;
  if (existing) {
    styleEl = existing;
    return styleEl;
  }
  const node = document.createElement('style');
  node.id = STYLE_ID;
  node.textContent = CSS;
  (document.head || document.body || document.documentElement).appendChild(node);
  styleEl = node;
  return node;
}

/* ================================================================== */
/*  Fabryka                                                           */
/* ================================================================== */

/**
 * @param {object} [opts]
 * @param {HTMLElement} [opts.parent] gdzie wstawić kontener (domyślnie body)
 * @param {boolean} [opts.autoScale=true] automatyczna skala wg rozmiaru okna
 */
export function createInstruments(opts) {
  const options = opts || {};

  /* ---------------- stan ---------------- */

  let disposed = false;
  let visible = false;
  let firstFrame = true;

  let airport = null;
  let fixedCourse = NaN; // kurs podany przez integratora (setTarget)
  let course = NaN; // faktycznie pokazywany kurs podejścia
  let autoCourse = true;

  let scale = 1;
  let manualScale = false;
  let dpr = 1;

  let drawAcc = DRAW_INTERVAL; // pierwszy update ma od razu narysować
  let drawCount = 0; // licznik przerysowań (diagnostyka / testy)
  let clock = 0; // czas modułu [s] — miganie chorągiewek

  /** Wartości wygładzone — to one trafiają na tarcze. */
  const sm = {
    pitch: 0, // [°]
    bank: 0, // [°]
    heading: 0, // [°]
    bearing: 0, // [°]
    windDir: 0, // [°] skąd wieje
    windSpd: 0, // [m/s]
  };

  /** Surowe wejście z bieżącej klatki. */
  const raw = {
    pitch: 0,
    bank: 0,
    heading: 0,
    bearing: NaN,
    distanceM: NaN,
    destName: '',
    windDir: NaN,
    windSpd: NaN,
    stalled: false,
    onGround: true,
    hasFlight: false,
    hasWind: false,
  };

  /** Obiekt zwracany z update() — ten sam co klatkę (zero śmieci dla GC). */
  const state = {
    headingDeg: 0,
    pitchDeg: 0,
    bankDeg: 0,
    approachCourseDeg: NaN,
    runwayLabel: '',
    turnDeg: NaN, // + = w prawo
    turnSide: '', // 'L' | 'R' | 'ON'
    bearingDeg: NaN,
    distanceNm: NaN,
    headwindKt: NaN,
    crosswindKt: NaN, // + = wiatr z prawej
    drawCount: 0,
  };

  /** Pamięć ostatnio zapisanych napisów — mniej dotknięć DOM. */
  const cache = {
    pitchTxt: '',
    bankTxt: '',
    rwTxt: '',
    rwDim: null,
    turnTxt: '',
    turnOk: null,
    navTxt: '',
    windTxt: '',
    windWarn: null,
    windOff: null,
    hdgTxt: '---',
  };

  /* ---------------- DOM ---------------- */

  injectStyle();

  const doc = hasDocument() ? document : null;
  const wrap = doc ? doc.createElement('div') : null;
  let adiCanvas = null;
  let hsiCanvas = null;
  let adiCtx = null;
  let hsiCtx = null;
  let capPitch = null;
  let capBank = null;
  let rwLine = null;
  let turnLine = null;
  let navLine = null;
  let windLine = null;

  if (wrap) {
    wrap.className = 'inst-wrap';

    /* --- panel 1: sztuczny horyzont --- */
    const adiPanel = doc.createElement('div');
    adiPanel.className = 'inst-panel inst-adi';

    const adiTitle = doc.createElement('div');
    adiTitle.className = 'inst-title';
    adiTitle.textContent = 'SZTUCZNY HORYZONT';
    adiPanel.appendChild(adiTitle);

    adiCanvas = doc.createElement('canvas');
    adiCanvas.style.width = ADI_SIZE + 'px';
    adiCanvas.style.height = ADI_SIZE + 'px';
    adiPanel.appendChild(adiCanvas);

    capPitch = doc.createElement('div');
    capPitch.className = 'inst-cap';
    adiPanel.appendChild(capPitch);

    capBank = doc.createElement('div');
    capBank.className = 'inst-cap';
    adiPanel.appendChild(capBank);

    wrap.appendChild(adiPanel);

    /* --- panel 2: busola / HSI --- */
    const hsiPanel = doc.createElement('div');
    hsiPanel.className = 'inst-panel inst-hsi';

    const hsiTitle = doc.createElement('div');
    hsiTitle.className = 'inst-title';
    hsiTitle.textContent = 'KURS I PODEJŚCIE';
    hsiPanel.appendChild(hsiTitle);

    hsiCanvas = doc.createElement('canvas');
    hsiCanvas.style.width = HSI_W + 'px';
    hsiCanvas.style.height = HSI_H + 'px';
    hsiPanel.appendChild(hsiCanvas);

    rwLine = doc.createElement('div');
    rwLine.className = 'inst-rw inst-dim';
    hsiPanel.appendChild(rwLine);

    turnLine = doc.createElement('div');
    turnLine.className = 'inst-turn';
    hsiPanel.appendChild(turnLine);

    navLine = doc.createElement('div');
    navLine.className = 'inst-nav';
    hsiPanel.appendChild(navLine);

    windLine = doc.createElement('div');
    windLine.className = 'inst-wind inst-off';
    hsiPanel.appendChild(windLine);

    wrap.appendChild(hsiPanel);

    const parent = options.parent || doc.body || doc.documentElement;
    if (parent && parent.appendChild) parent.appendChild(wrap);

    if (adiCanvas.getContext) adiCtx = adiCanvas.getContext('2d');
    if (hsiCanvas.getContext) hsiCtx = hsiCanvas.getContext('2d');
  }

  /* ---------------- gradienty (raz, nie w pętli) ---------------- */

  let skyGrad = null;
  let groundGrad = null;

  function buildGradients() {
    if (!adiCtx || !adiCtx.createLinearGradient) return;
    // Współrzędne w układzie KULI (0 = linia horyzontu), więc gradient
    // obraca się razem z nią — tak jak prawdziwa kula żyroskopu.
    const s = adiCtx.createLinearGradient(0, -220, 0, 0);
    if (s && s.addColorStop) {
      s.addColorStop(0, '#12366f'); // zenit — jak SKY_TOP ze world.js
      s.addColorStop(0.72, '#2f6fbe');
      s.addColorStop(1, '#79aedd'); // mgiełka tuż nad horyzontem
    }
    skyGrad = s;

    const g = adiCtx.createLinearGradient(0, 0, 0, 220);
    if (g && g.addColorStop) {
      g.addColorStop(0, '#b4894c'); // piasek przy horyzoncie
      g.addColorStop(0.5, '#8a6235');
      g.addColorStop(1, '#4a3319'); // ciemna ziemia pod maszyną
    }
    groundGrad = g;
  }

  /* ---------------- rozmiar / skala ---------------- */

  function applyBacking() {
    const ratio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    dpr = Math.min(2, Math.max(1, ratio)); // ostro na Retinie, ale nie w nieskończoność
    if (adiCanvas) {
      adiCanvas.width = Math.round(ADI_SIZE * dpr);
      adiCanvas.height = Math.round(ADI_SIZE * dpr);
    }
    if (hsiCanvas) {
      hsiCanvas.width = Math.round(HSI_W * dpr);
      hsiCanvas.height = Math.round(HSI_H * dpr);
    }
    buildGradients(); // zmiana rozmiaru bufora czyści stan kontekstu
  }

  /**
   * Automatyczna skala: na monitorze 1:1, na telefonie w poziomie ~0,44.
   * Przyrządy mają się ZMNIEJSZYĆ, a nie nachodzić na resztę HUD-a.
   * Dzielniki (1200 × 880) i dolny próg 0,44 są dobrane tak, by na każdej
   * typowej rozdzielczości zostawał margines wobec wskaźnika ILS, minimapy,
   * komunikatów i sterowania dotykowego — patrz docs/integracja-instruments.md.
   */
  function autoScale() {
    if (manualScale || typeof window === 'undefined') return;
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 800;
    applyScale(clamp(Math.min(w / 1200, h / 880), 0.44, 1));
    spreadToEdges(w);
  }

  /** Szerokość pojedynczego panelu przyrządu w pikselach CSS (patrz reguła .inst-panel). */
  const PANEL_W = 190;

  /**
   * Na wąskim ekranie (telefon w poziomie) stała szczelina 280 px po
   * przeskalowaniu kurczy się razem z przyrządami i oba panele lądują tuż
   * przy samolocie, zasłaniając to, na co gracz patrzy. Rozsuwamy je wtedy
   * do krawędzi: szczelinę liczymy tak, by po przemnożeniu przez skalę
   * wypełniła całą szerokość okna pomniejszoną o panele i margines.
   * Na szerokich ekranach wracamy do wartości z arkusza stylów, bo tam
   * stała szczelina jest korytarzem dla wskaźnika ILS.
   */
  function spreadToEdges(w) {
    if (!wrap || !wrap.style) return;
    if (w >= 1000) { wrap.style.gap = ''; return; }
    const margin = 12;
    const want = (w - margin * 2) / scale - PANEL_W * 2;
    wrap.style.gap = `${Math.max(120, Math.round(want))}px`;
  }

  function applyScale(s) {
    scale = clamp(num(s, 1), 0.3, 2);
    if (wrap && wrap.style) {
      wrap.style.transform = `translate(-50%,-50%) scale(${Math.round(scale * 1000) / 1000})`;
    }
  }

  function onResize() {
    applyBacking();
    autoScale();
    drawAcc = DRAW_INTERVAL; // wymuś przerysowanie w najbliższym update
  }

  applyBacking();
  if (options.autoScale !== false) autoScale();
  else applyScale(1);

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
  }

  /* ================================================================ */
  /*  Rysowanie: sztuczny horyzont                                    */
  /* ================================================================ */

  function drawAdi() {
    const ctx = adiCtx;
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ADI_SIZE, ADI_SIZE);

    const pitch = sm.pitch;
    const bankRad = sm.bank * DEG;

    /* ---- kula: niebo / ziemia + drabinka pochylenia ---- */
    ctx.save();
    ctx.translate(ADI_CX, ADI_CY);
    ctx.beginPath();
    ctx.arc(0, 0, ADI_R, 0, TAU);
    ctx.clip();

    ctx.save();
    // Linia horyzontu obraca się PRZECIWNIE do przechyłu (bank > 0 = w prawo),
    // i przesuwa w dół, gdy dziób idzie w górę.
    ctx.rotate(-bankRad);
    ctx.translate(0, pitch * ADI_PPD);

    ctx.fillStyle = skyGrad || '#2f6fbe';
    ctx.fillRect(-200, -260, 400, 260);
    ctx.fillStyle = groundGrad || '#8a6235';
    ctx.fillRect(-200, 0, 400, 260);

    ctx.strokeStyle = C_HORIZON;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-200, 0);
    ctx.lineTo(200, 0);
    ctx.stroke();

    // drabinka: co 5° krótkie kreski, co 10° długie z podpisem
    ctx.font = F_LADDER;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;

    let m0 = Math.ceil((pitch - 34) / 5) * 5;
    let m1 = Math.floor((pitch + 34) / 5) * 5;
    if (m0 < -90) m0 = -90;
    if (m1 > 90) m1 = 90;

    for (let m = m0; m <= m1; m += 5) {
      if (m === 0) continue;
      const y = -m * ADI_PPD;
      // zanikanie przy skrajnych wartościach pochylenia
      const fade = clamp(1 - (Math.abs(m) - 40) / 55, 0.18, 1);
      ctx.globalAlpha = fade;
      ctx.strokeStyle = C_HORIZON;
      const long = m % 10 === 0;
      const half = long ? 17 : 7;
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(half, y);
      ctx.stroke();
      if (long) {
        const label = ladderLabel(m);
        ctx.fillStyle = C_HORIZON;
        ctx.fillText(label, -half - 9, y);
        ctx.fillText(label, half + 9, y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    /* ---- chorągiewki ostrzegawcze (w obrębie kuli) ---- */
    const warn = warnText();
    if (warn) {
      const blink = (clock * 2.4) % 1 < 0.6 ? 1 : 0.3;
      ctx.globalAlpha = blink;
      ctx.font = F_WARN;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = ctx.measureText ? ctx.measureText(warn).width || 60 : 60;
      ctx.fillStyle = 'rgba(6,16,28,0.78)';
      ctx.fillRect(-w / 2 - 5, 30, w + 10, 13);
      ctx.strokeStyle = C_BAD;
      ctx.lineWidth = 1;
      ctx.strokeRect(-w / 2 - 5, 30, w + 10, 13);
      ctx.fillStyle = C_BAD;
      ctx.fillText(warn, 0, 37);
      ctx.globalAlpha = 1;
    }

    ctx.restore(); // koniec obszaru przyciętego do kuli

    /* ---- skala przechyłu po obwodzie (nieruchoma) ---- */
    ctx.save();
    ctx.translate(ADI_CX, ADI_CY);

    // zakres ostrzegawczy: powyżej 45° przechyłu
    ctx.strokeStyle = 'rgba(255,92,92,0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, ADI_R + 2, (45 - 90) * DEG, (72 - 90) * DEG);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, ADI_R + 2, (-72 - 90) * DEG, (-45 - 90) * DEG);
    ctx.stroke();

    ctx.strokeStyle = C_TEXT;
    for (let i = 0; i < BANK_TICKS.length; i++) {
      const deg = BANK_TICKS[i][0];
      const len = BANK_TICKS[i][1];
      ctx.globalAlpha = deg >= 45 ? 0.95 : 0.7;
      ctx.lineWidth = deg >= 30 ? 1.6 : 1;
      drawRadialTick(ctx, deg, ADI_R, len);
      drawRadialTick(ctx, -deg, ADI_R, len);
    }
    ctx.globalAlpha = 1;

    // nieruchomy trójkąt odniesienia (zero przechyłu) — na górze, na zewnątrz
    ctx.fillStyle = C_ACCENT2;
    ctx.beginPath();
    ctx.moveTo(0, -ADI_R - 1);
    ctx.lineTo(-5, -ADI_R - 9);
    ctx.lineTo(5, -ADI_R - 9);
    ctx.closePath();
    ctx.fill();

    // ruchomy wskaźnik przechyłu (pod skalą, obraca się z maszyną)
    ctx.save();
    ctx.rotate(-sm.bank * DEG);
    ctx.fillStyle = Math.abs(sm.bank) > 45 ? C_BAD : C_ACCENT;
    ctx.beginPath();
    ctx.moveTo(0, -ADI_R + 2);
    ctx.lineTo(-5.5, -ADI_R + 11);
    ctx.lineTo(5.5, -ADI_R + 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    /* ---- nieruchomy symbol samolotu („W" z kropką) ---- */
    ctx.strokeStyle = '#0b1726';
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    planePath(ctx);
    ctx.stroke();
    ctx.strokeStyle = C_ACCENT2;
    ctx.lineWidth = 2.2;
    planePath(ctx);
    ctx.stroke();

    ctx.fillStyle = C_ACCENT2;
    ctx.beginPath();
    ctx.arc(0, 0, 1.8, 0, TAU);
    ctx.fill();

    // obwódka tarczy
    ctx.strokeStyle = C_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, ADI_R, 0, TAU);
    ctx.stroke();

    ctx.restore();
  }

  /** Kreska skierowana promieniowo pod kątem `deg` od góry tarczy. */
  function drawRadialTick(ctx, deg, r, len) {
    const a = deg * DEG;
    const s = Math.sin(a);
    const c = Math.cos(a);
    ctx.beginPath();
    ctx.moveTo(s * r, -c * r);
    ctx.lineTo(s * (r - len), -c * (r - len));
    ctx.stroke();
  }

  /** Klasyczne „W" symbolu samolotu na sztucznym horyzoncie. */
  function planePath(ctx) {
    ctx.beginPath();
    ctx.moveTo(-30, 0);
    ctx.lineTo(-11, 0);
    ctx.lineTo(-5, 6);
    ctx.lineTo(0, 0);
    ctx.lineTo(5, 6);
    ctx.lineTo(11, 0);
    ctx.lineTo(30, 0);
  }

  /** Napisy drabinki — prealokowane, żeby nie sklejać stringów w pętli. */
  const LADDER_TXT = ['5', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55', '60', '65', '70', '75', '80', '85', '90'];
  function ladderLabel(m) {
    const i = Math.round(Math.abs(m) / 5) - 1;
    return LADDER_TXT[i] || '';
  }

  function warnText() {
    if (raw.stalled) return 'PRZECIĄGNIĘCIE';
    if (Math.abs(sm.bank) > WARN_BANK_DEG) return 'ZBYT DUŻY PRZECHYŁ';
    if (Math.abs(sm.pitch) > WARN_PITCH_DEG) return 'ZBYT DUŻE POCHYLENIE';
    return '';
  }

  /* ================================================================ */
  /*  Rysowanie: busola / HSI                                         */
  /* ================================================================ */

  function drawHsi() {
    const ctx = hsiCtx;
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, HSI_W, HSI_H);

    const hdg = sm.heading;

    /* ---- tarcza ---- */
    ctx.save();
    ctx.translate(HSI_CX, HSI_CY);

    ctx.fillStyle = 'rgba(4,12,22,0.55)';
    ctx.beginPath();
    ctx.arc(0, 0, HSI_R, 0, TAU);
    ctx.fill();

    /* ---- róża kompasowa (obraca się o -kurs) ---- */
    ctx.save();
    ctx.rotate(-hdg * DEG);

    ctx.strokeStyle = C_TEXT;
    for (let d = 0; d < 360; d += 5) {
      const major = d % 30 === 0;
      const mid = d % 10 === 0;
      ctx.globalAlpha = major ? 0.95 : mid ? 0.6 : 0.35;
      ctx.lineWidth = major ? 1.6 : 1;
      drawRadialTick(ctx, d, HSI_R, major ? 9 : mid ? 7 : 4);
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 12; i++) {
      const d = i * 30;
      const cardinal = d % 90 === 0;
      ctx.save();
      ctx.rotate(d * DEG); // podpis czytelny, gdy znajdzie się u góry
      ctx.font = cardinal ? F_ROSE_CARD : F_ROSE;
      ctx.fillStyle = cardinal ? C_ACCENT2 : C_TEXT;
      ctx.globalAlpha = cardinal ? 1 : 0.75;
      ctx.fillText(ROSE_LABELS[i], 0, -(HSI_R - 16));
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    /* ---- znacznik kursu podejścia (jedzie razem z różą) ---- */
    if (isFinite(course)) {
      ctx.save();
      ctx.rotate(course * DEG);
      ctx.fillStyle = C_OK;
      ctx.beginPath();
      ctx.moveTo(0, -HSI_R - 1);
      ctx.lineTo(-6, -HSI_R - 9);
      ctx.lineTo(-2.2, -HSI_R - 9);
      ctx.lineTo(-2.2, -HSI_R + 10);
      ctx.lineTo(2.2, -HSI_R + 10);
      ctx.lineTo(2.2, -HSI_R - 9);
      ctx.lineTo(6, -HSI_R - 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore(); // koniec róży

    /* ---- łuk „w którą stronę skręcać" ---- */
    if (isFinite(state.turnDeg) && Math.abs(state.turnDeg) > ON_COURSE_DEG) {
      const t = clamp(state.turnDeg, -180, 180);
      ctx.strokeStyle = 'rgba(88,224,138,0.6)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 41, -90 * DEG, (-90 + t) * DEG, t < 0);
      ctx.stroke();
    }

    /* ---- igła namiaru na lotnisko (styl RMI) ---- */
    if (isFinite(state.bearingDeg)) {
      ctx.save();
      ctx.rotate((sm.bearing - hdg) * DEG);
      ctx.strokeStyle = C_ACCENT2;
      ctx.fillStyle = C_ACCENT2;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(0, -46);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -53);
      ctx.lineTo(-5, -43);
      ctx.lineTo(5, -43);
      ctx.closePath();
      ctx.fill();
      // ogon igły — od razu widać kurs odwrotny
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(0, 48);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    /* ---- strzałka wiatru (dokąd wieje, względem dzioba) ---- */
    if (raw.hasWind && sm.windSpd > 0.3) {
      ctx.save();
      ctx.translate(-36, 33);
      ctx.rotate(norm360(sm.windDir + 180 - hdg) * DEG);
      ctx.strokeStyle = 'rgba(76,194,255,0.85)';
      ctx.fillStyle = 'rgba(76,194,255,0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(0, 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 11);
      ctx.lineTo(-4, 3);
      ctx.lineTo(4, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    /* ---- nieruchomy symbol samolotu ---- */
    ctx.strokeStyle = C_TEXT;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(0, 10);
    ctx.moveTo(-8, 1);
    ctx.lineTo(8, 1);
    ctx.moveTo(-3.5, 8);
    ctx.lineTo(3.5, 8);
    ctx.stroke();

    // obwódka tarczy
    ctx.strokeStyle = C_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, HSI_R, 0, TAU);
    ctx.stroke();

    /* ---- nieruchomy znacznik kursu u góry ---- */
    ctx.fillStyle = C_ACCENT2;
    ctx.beginPath();
    ctx.moveTo(0, -HSI_R - 1);
    ctx.lineTo(-5.5, -HSI_R - 9);
    ctx.lineTo(5.5, -HSI_R - 9);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    /* ---- okienko z kursem cyfrowym ---- */
    ctx.fillStyle = 'rgba(6,16,28,0.85)';
    ctx.strokeStyle = C_LINE;
    ctx.lineWidth = 1;
    ctx.fillRect(HSI_CX - 24, 1, 48, 18);
    ctx.strokeRect(HSI_CX - 24.5, 1.5, 49, 18);
    ctx.font = F_HDG;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C_ACCENT;
    ctx.fillText(cache.hdgTxt, HSI_CX, 11);
  }

  /* ================================================================ */
  /*  Napisy pod przyrządami (DOM — ostrzejsze i tańsze niż canvas)   */
  /* ================================================================ */

  function setText(node, txt) {
    if (node && node.textContent !== txt) node.textContent = txt;
  }

  function setClass(node, cls, on) {
    if (node && node.classList) node.classList.toggle(cls, !!on);
  }

  function updateTexts() {
    /* --- sztuczny horyzont: odczyt liczbowy --- */
    const p = Math.round(sm.pitch);
    const b = Math.round(sm.bank);
    const pitchTxt = raw.hasFlight ? `POCHYLENIE ${p > 0 ? '+' : ''}${p}°` : 'POCHYLENIE —';
    const bankTxt = raw.hasFlight
      ? `PRZECHYŁ ${Math.abs(b)}° ${b > 1 ? '► w prawo' : b < -1 ? '◄ w lewo' : ''}`
      : 'PRZECHYŁ —';
    if (pitchTxt !== cache.pitchTxt) {
      cache.pitchTxt = pitchTxt;
      setText(capPitch, pitchTxt);
    }
    if (bankTxt !== cache.bankTxt) {
      cache.bankTxt = bankTxt;
      setText(capBank, bankTxt);
    }

    /* --- kurs cyfrowy w okienku HSI --- */
    const hdgTxt = raw.hasFlight ? String(Math.round(norm360(sm.heading)) % 360).padStart(3, '0') : '---';
    cache.hdgTxt = hdgTxt;

    /* --- kurs podejścia: główna odpowiedź na prośbę gracza --- */
    let rwTxt;
    let dim = false;
    if (airport && isFinite(course)) {
      rwTxt = `PAS ${runwayLabel(course)} • PODCHODŹ KURSEM ${String(Math.round(course) % 360).padStart(3, '0')}°`;
    } else {
      rwTxt = 'PAS — • BRAK LOTNISKA DOCELOWEGO';
      dim = true;
    }
    if (rwTxt !== cache.rwTxt) {
      cache.rwTxt = rwTxt;
      setText(rwLine, rwTxt);
    }
    if (dim !== cache.rwDim) {
      cache.rwDim = dim;
      setClass(rwLine, 'inst-dim', dim);
    }

    /* --- w którą stronę skręcać --- */
    let turnTxt;
    let onCourse = false;
    if (isFinite(state.turnDeg)) {
      const t = Math.round(state.turnDeg);
      if (Math.abs(t) <= ON_COURSE_DEG) {
        turnTxt = '▲ NA KURSIE PODEJŚCIA';
        onCourse = true;
      } else if (t > 0) {
        turnTxt = `► SKRĘĆ W PRAWO ${Math.abs(t)}°`;
      } else {
        turnTxt = `◄ SKRĘĆ W LEWO ${Math.abs(t)}°`;
      }
    } else {
      turnTxt = '—';
    }
    if (turnTxt !== cache.turnTxt) {
      cache.turnTxt = turnTxt;
      setText(turnLine, turnTxt);
    }
    if (onCourse !== cache.turnOk) {
      cache.turnOk = onCourse;
      setClass(turnLine, 'inst-ok', onCourse);
    }

    /* --- cel, odległość, namiar --- */
    const name = raw.destName || (airport ? airport.id : '');
    let navTxt;
    if (name && isFinite(state.distanceNm) && isFinite(state.bearingDeg)) {
      const nm = state.distanceNm;
      navTxt = `${name} • ${nm < 10 ? nm.toFixed(1) : Math.round(nm)} NM • NAMIAR ${String(
        Math.round(norm360(state.bearingDeg)) % 360
      ).padStart(3, '0')}°`;
    } else if (name) {
      navTxt = String(name);
    } else {
      navTxt = '—';
    }
    if (navTxt !== cache.navTxt) {
      cache.navTxt = navTxt;
      setText(navLine, navTxt);
    }

    /* --- wiatr (jeśli pogoda go udostępnia) --- */
    const showWind = raw.hasWind;
    if (showWind === cache.windOff) {
      // bez zmian
    } else {
      cache.windOff = showWind;
      setClass(windLine, 'inst-off', !showWind);
    }
    if (showWind) {
      const dir = String(Math.round(norm360(sm.windDir)) % 360).padStart(3, '0');
      const kt = Math.round(sm.windSpd * MS_TO_KT);
      const cross = Math.round(Math.abs(state.crosswindKt));
      const side = state.crosswindKt > 0 ? 'Z PRAWEJ' : 'Z LEWEJ';
      const tail = state.headwindKt < -1 ? ' • Z TYŁU' : '';
      const windTxt =
        cross >= 1
          ? `WIATR ${dir}°/${kt} kt • BOCZNY ${cross} kt ${side}${tail}`
          : `WIATR ${dir}°/${kt} kt • CZOŁOWY${tail}`;
      if (windTxt !== cache.windTxt) {
        cache.windTxt = windTxt;
        setText(windLine, windTxt);
      }
      const warn = cross >= WARN_CROSSWIND_KT;
      if (warn !== cache.windWarn) {
        cache.windWarn = warn;
        setClass(windLine, 'inst-warn', warn);
      }
    }
  }

  /* ================================================================ */
  /*  API                                                             */
  /* ================================================================ */

  /**
   * Lotnisko docelowe i kurs, którym gracz ma podchodzić.
   * @param {object|string|null} ap lotnisko z AIRPORTS albo jego id
   * @param {number} [approachHeadingDeg] kurs pasa (gdy brak — wyliczymy sami)
   */
  function setTarget(ap, approachHeadingDeg) {
    const resolved = typeof ap === 'string' ? getAirport(ap) : ap || null;
    airport = resolved && typeof resolved === 'object' ? resolved : null;

    if (typeof approachHeadingDeg === 'number' && isFinite(approachHeadingDeg)) {
      fixedCourse = norm360(approachHeadingDeg);
      course = fixedCourse;
      autoCourse = false;
    } else {
      fixedCourse = NaN;
      autoCourse = true;
      // Wariant zapasowy: dopóki nie znamy pozycji samolotu, pokazujemy
      // kurs pasa „jak w danych lotniska"; pierwszy update() to doprecyzuje.
      course = airport ? norm360(num(airport.heading)) : NaN;
    }

    state.approachCourseDeg = course;
    state.runwayLabel = isFinite(course) ? runwayLabel(course) : '';
    drawAcc = DRAW_INTERVAL;
    return course;
  }

  /**
   * @param {number} dt sekundy od poprzedniej klatki
   * @param {object|null} flight model lotu (FlightModel) — może być null
   * @param {object} [info] { destName, distanceM, bearingDeg,
   *                          windDirDeg, windSpeedMs, approachState }
   */
  function update(dt, flight, info) {
    if (disposed) return state;

    const step = typeof dt === 'number' && isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;

    // setVisible(false) zatrzymuje CAŁĄ pracę: brak wygładzania, brak rysowania.
    if (!visible) return state;

    clock += step;

    /* ---------- odczyt danych (odporny na braki) ---------- */
    raw.hasFlight = !!flight;
    if (flight) {
      raw.pitch = num(flight.pitch) * RAD;
      raw.bank = num(flight.bank) * RAD; // dodatni = w prawo (konwencja physics.js)
      raw.heading = norm360(num(flight.headingDeg));
      raw.stalled = !!flight.stalled;
      raw.onGround = !!flight.onGround;
    } else {
      raw.stalled = false;
    }

    const inf = info || null;
    const pos = flight && flight.position ? flight.position : null;
    const px = pos ? num(pos.x) : NaN;
    const pz = pos ? num(pos.z) : NaN;

    /* ---------- cel: namiar i odległość ---------- */
    let bearing = inf ? num(inf.bearingDeg, NaN) : NaN;
    let distance = inf ? num(inf.distanceM, NaN) : NaN;
    if (airport && isFinite(px) && isFinite(pz)) {
      const dx = num(airport.x) - px;
      const dz = num(airport.z) - pz;
      if (!isFinite(bearing)) bearing = vectorToHeading(dx, dz);
      if (!isFinite(distance)) distance = Math.hypot(dx, dz);
    }
    raw.bearing = bearing;
    raw.distanceM = distance;
    raw.destName = inf && inf.destName ? String(inf.destName) : airport ? airport.name || airport.id : '';

    /* ---------- kurs podejścia ---------- */
    const apSt = inf && inf.approachState ? inf.approachState : null;
    if (!autoCourse) {
      course = fixedCourse;
    } else if (apSt && typeof apSt.approachCourse === 'number' && isFinite(apSt.approachCourse)) {
      // approach.js już wybrał próg — trzymamy się jego decyzji, żeby HSI
      // i wskaźnik ILS nie pokazywały dwóch różnych pasów.
      course = norm360(apSt.approachCourse);
    } else if (airport) {
      course = pickApproachCourse(airport, px, pz, raw.heading, course);
    } else {
      course = NaN;
    }

    /* ---------- wiatr ---------- */
    const wd = inf ? num(inf.windDirDeg, NaN) : NaN;
    const ws = inf ? num(inf.windSpeedMs, NaN) : NaN;
    raw.hasWind = isFinite(wd) && isFinite(ws) && ws >= 0;
    if (raw.hasWind) {
      raw.windDir = norm360(wd);
      raw.windSpd = ws;
    }

    /* ---------- wygładzanie ---------- */
    if (firstFrame) {
      sm.pitch = raw.pitch;
      sm.bank = raw.bank;
      sm.heading = raw.heading;
      sm.bearing = isFinite(raw.bearing) ? raw.bearing : raw.heading;
      sm.windDir = raw.hasWind ? raw.windDir : 0;
      sm.windSpd = raw.hasWind ? raw.windSpd : 0;
      firstFrame = false;
    } else if (step > 0) {
      sm.pitch = smooth(sm.pitch, raw.pitch, K_ATTITUDE, step);
      sm.bank = smooth(sm.bank, raw.bank, K_ATTITUDE, step);
      sm.heading = smoothAngle(sm.heading, raw.heading, K_HEADING, step);
      if (isFinite(raw.bearing)) sm.bearing = smoothAngle(sm.bearing, raw.bearing, K_BEARING, step);
      if (raw.hasWind) {
        sm.windDir = smoothAngle(sm.windDir, raw.windDir, K_WIND, step);
        sm.windSpd = smooth(sm.windSpd, raw.windSpd, K_WIND, step);
      }
    }

    /* ---------- stan wyjściowy ---------- */
    state.headingDeg = norm360(sm.heading);
    state.pitchDeg = sm.pitch;
    state.bankDeg = sm.bank;
    state.approachCourseDeg = course;
    state.runwayLabel = isFinite(course) ? runwayLabel(course) : '';
    state.bearingDeg = raw.bearing;
    state.distanceNm = isFinite(raw.distanceM) ? raw.distanceM / M_PER_NM : NaN;

    // „Skręć w lewo/prawo o X stopni" — liczone po najkrótszej drodze,
    // więc kurs 350 i podejście 010 dają +20 (w prawo), a nie -340.
    if (isFinite(course) && raw.hasFlight) {
      let turn = angleDiff(course, state.headingDeg);
      // Przy kursie niemal odwrotnym do pasa strona nawrotu jest dowolna
      // (w lewo i w prawo kosztuje tyle samo), a szum ostatniej cyfry
      // przerzucałby strzałkę w tę i z powrotem. Ustalamy: „w prawo".
      if (turn <= -179.5) turn = 180;
      state.turnDeg = turn;
      state.turnSide = Math.abs(turn) <= ON_COURSE_DEG ? 'ON' : turn > 0 ? 'R' : 'L';
    } else {
      state.turnDeg = NaN;
      state.turnSide = '';
    }

    // Składowe wiatru liczymy względem kursu podejścia (to on decyduje
    // o lądowaniu), a przy jego braku — względem kursu bieżącego.
    if (raw.hasWind) {
      const ref = isFinite(course) ? course : state.headingDeg;
      const a = (sm.windDir - ref) * DEG;
      state.headwindKt = Math.cos(a) * sm.windSpd * MS_TO_KT;
      state.crosswindKt = Math.sin(a) * sm.windSpd * MS_TO_KT; // + = z prawej
    } else {
      state.headwindKt = NaN;
      state.crosswindKt = NaN;
    }

    /* ---------- rysowanie: najwyżej 30 razy na sekundę ---------- */
    drawAcc += step;
    if (drawAcc >= DRAW_INTERVAL) {
      // Przy zatorze (np. powrót z tła) nie nadrabiamy zaległych klatek.
      drawAcc = drawAcc > DRAW_INTERVAL * 3 ? 0 : drawAcc - DRAW_INTERVAL;
      updateTexts();
      drawAdi();
      drawHsi();
      drawCount++;
      state.drawCount = drawCount;
    }

    return state;
  }

  function setVisible(v) {
    const on = !!v;
    if (on === visible) return;
    visible = on;
    if (wrap && wrap.classList) {
      wrap.classList.toggle('inst-on', on);
      wrap.classList.toggle('inst-gone', !on);
    }
    if (on) {
      // Po powrocie przyrząd ma od razu pokazać prawdę, bez „dojeżdżania".
      firstFrame = true;
      drawAcc = DRAW_INTERVAL;
    }
  }

  /** Ręczna skala (wyłącza automatykę). setScale(0) wraca do automatu. */
  function setScale(s) {
    const v = num(s, 0);
    if (v > 0) {
      manualScale = true;
      applyScale(v);
    } else {
      manualScale = false;
      autoScale();
    }
    return scale;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    visible = false;
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    }
    if (wrap && wrap.parentNode && wrap.parentNode.removeChild) wrap.parentNode.removeChild(wrap);
    adiCtx = null;
    hsiCtx = null;
    skyGrad = null;
    groundGrad = null;
    airport = null;
  }

  return {
    setTarget,
    update,
    setVisible,
    setScale,
    dispose,
    /** Bieżące wskazania (ten sam obiekt co klatkę). */
    get state() {
      return state;
    },
    get visible() {
      return visible;
    },
    get scale() {
      return scale;
    },
    /** Liczba przerysowań od startu — przydatne w testach wydajności. */
    get drawCount() {
      return drawCount;
    },
    /** Kurs podejścia pokazywany w tej chwili [°]. */
    get approachCourse() {
      return course;
    },
    /** Element kontenera — gdyby integrator chciał go przenieść. */
    element: wrap,
  };
}

export default createInstruments;
