/**
 * approach.js — system wspomagania podejścia i lądowania (ILS + PAPI + bramki).
 *
 * Moduł jest samowystarczalny: nie modyfikuje żadnego istniejącego pliku,
 * własny interfejs buduje dynamicznie w DOM (prefiks klas `ap-`), a elementy
 * 3D trzyma w jednej grupie dodanej do przekazanej sceny.
 *
 * Układ świata (za airports.js): +X = wschód, -Z = północ, +Y = w górę,
 * wszystko w metrach, kurs w stopniach (0 = północ, 90 = wschód).
 *
 * Użycie:
 *   const approach = createApproach(scene);
 *   approach.setTarget(airport, { preferredHeading });
 *   const st = approach.update(dt, flight);   // co klatkę
 *   approach.setVisible(true);
 *   approach.setGatesVisible(true);
 *   approach.clear();  approach.dispose();
 */

import * as THREE from 'three';
import { AIRPORTS, getAirport, headingToVector, runwayPoint, runwayLabel } from './airports.js';

/* ================================================================== */
/*  Stałe                                                             */
/* ================================================================== */

const DEG = Math.PI / 180;
const M_TO_FT = 3.28084;
const MS_TO_KTS = 1.94384;
const M_PER_NM = 1852;

/** Nominalny kąt ścieżki schodzenia [°]. */
const GLIDE_DEG = 3;
const GLIDE_TAN = Math.tan(GLIDE_DEG * DEG);

/** Punkt przyziemienia — tyle metrów za progiem. */
const AIM_OFFSET = 300;

/** Tolerancje kątowe (klasyczne ILS): pełne wychylenie wskazówki. */
const LOC_FULL_DEG = 2.5; // localizer: ±2,5°
const GS_FULL_DEG = 0.7;  // glideslope: ±0,7°

/** Warunki wejścia w „stożek podejścia". */
const MAX_DIST = 25000;      // odległość do progu [m]
const MAX_HDG_DIFF = 90;     // różnica kursu samolotu i kursu pasa [°]
const MAX_AGL = 3000;        // wysokość nad terenem [m]
const PAST_THRESHOLD = 400;  // ile metrów za progiem wskaźnik jeszcze działa

/**
 * Progi kątowe PAPI, od światła NAJBLIŻSZEGO pasa do najdalszego.
 * Światło świeci na biało, gdy samolot jest POWYŻEJ jego progu.
 *   > 3,5°            -> 4 białe   (za wysoko)
 *   3,167° .. 3,5°    -> 3 białe + 1 czerwone
 *   2,833° .. 3,167°  -> 2 + 2     (idealnie)
 *   2,5°   .. 2,833°  -> 1 białe + 3 czerwone
 *   < 2,5°            -> 4 czerwone (za nisko)
 *
 * EKSPORTOWANE: lampy 3D przy pasie buduje i zapala `world.js` (PAPI to
 * wyposażenie lotniska, nie wskaźnika), a ten moduł pokazuje ten sam stan
 * na kratce wskaźnika ILS. Jedna tablica = oba obrazy zawsze zgodne.
 */
export const PAPI_ANGLES = [2.5, 2.8333333333333335, 3.1666666666666665, 3.5];

/** Bramki ścieżki 3D. */
const GATE_COUNT = 12;
const GATE_NEAR = 1000;   // najbliższa bramka [m przed progiem]
const GATE_FAR = 12000;   // najdalsza bramka
const GATE_SIZE_NEAR = 120; // bok ramki przy progu [m]
const GATE_SIZE_FAR = 300;  // bok ramki daleko

/** Oś pasa w powietrzu. */
const CENTERLINE_LEN = 15000;
const CENTERLINE_SEGMENTS = 30; // odcinek + przerwa

/* ------------------------------------------------------------------ */
/*  Automatyczny wybór progu — i jego zmiana po odejściu na drugi krąg  */
/* ------------------------------------------------------------------ */

/**
 * Dopóki samolot jest dalej niż tyle metrów od ŚRODKA lotniska, próg jest
 * wybierany na bieżąco (bliższy wygrywa). Bliżej wskazanie się zatrzaskuje,
 * żeby nie „przeskakiwało" przy manewrowaniu nad lotniskiem.
 */
const LOCK_DIST = 8000;

/**
 * PRZEŁĄCZENIE PROGU PO ZATRZAŚNIĘCIU (naprawa długu: odejście na drugi krąg).
 *
 * Zasada nadrzędna: dopóki aktywny próg jest PRZED nami, nie ruszamy go nigdy.
 * Korekta kursu na finalnej — choćby o 45° — nie zmienia faktu, że próg leży
 * z przodu, więc nie może niczego przełączyć. Przełączamy wyłącznie wtedy, gdy
 * wszystkie poniższe warunki są spełnione JEDNOCZEŚNIE przez RESELECT_HOLD:
 *
 *   1. jesteśmy w powietrzu (na ziemi dobiegamy po pasie — to nie odejście),
 *   2. aktywny próg został MINIĘTY o co najmniej RESELECT_PAST metrów,
 *   3. próg przeciwny jest przed nami, dalej niż RESELECT_MIN_FINAL
 *      (bliżej nie da się już zejść — to byłoby przełączenie bez sensu),
 *   4. lecimy kursem tego progu z dokładnością RESELECT_ALIGN_DEG,
 *   5. mieścimy się w stożku RESELECT_LAT_DEG wokół jego przedłużonej osi,
 *   6. realnie się do niego zbliżamy (dodatnia prędkość zbliżania).
 *
 * Dlaczego akurat te liczby:
 *   • RESELECT_ALIGN_DEG = 75° — tuż po przelocie nad pasem lecimy kursem
 *     STAREGO progu, czyli 180° od nowego; warunek 4 blokuje przełączenie aż
 *     do faktycznego zawrócenia. Krąg nadlotniskowy ma odcinek „z wiatrem"
 *     dokładnie 180° od kursu lądowania, więc i on nie przełączy wskazania.
 *   • RESELECT_LAT_DEG = 35° — klasyczny krąg leci 1,5 km w bok od osi; przy
 *     RESELECT_MIN_FINAL = 1200 m daje to kąt atan(1500/1200) = 51° > 35°,
 *     więc lot z wiatrem obok pasa nie jest mylony z podejściem.
 *   • RESELECT_PAST = 600 m — tyle wystarczy, by wyjść poza strefę, w której
 *     wskaźnik jeszcze pracuje (PAST_THRESHOLD = 400 m).
 *   • RESELECT_HOLD = 3 s — przy 80 m/s to 240 m lotu; odfiltrowuje chwilowe
 *     spełnienie warunków w przechyle, a nie opóźnia zauważalnie wskazania.
 */
const RESELECT_PAST = 600;
const RESELECT_MIN_FINAL = 1200;
const RESELECT_ALIGN_DEG = 75;
const RESELECT_LAT_DEG = 35;
const RESELECT_LAT_TAN = Math.tan(RESELECT_LAT_DEG * DEG);
const RESELECT_HOLD = 3;

/** Kolory (spójne ze style.css). */
const COL_OK = 0x58e08a;
const COL_WARN = 0xffd24c;
const COL_BAD = 0xff5c5c;
const COL_ACCENT = 0x4cc2ff;

const CSS_OK = '#58e08a';
const CSS_WARN = '#ffd24c';
const CSS_BAD = '#ff5c5c';

/** Geometria wskaźnika DOM. */
const SCALE_PX = 60;   // pełne wychylenie = tyle pikseli od środka
const DOT_COUNT = 5;   // kropek skali po każdej stronie
const MAX_DEFLECT = 1.25; // dalej wskazówka „dobija" do krawędzi

const TEXT_INTERVAL = 0.12; // odświeżanie liczb na wskaźniku [s]

/* ================================================================== */
/*  Pomocnicze                                                        */
/* ================================================================== */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Normalizacja kąta do [0, 360). */
function norm360(deg) {
  return ((deg % 360) + 360) % 360;
}

/** Różnica kątów w stopniach, w zakresie (-180, 180]. */
function angleDiff(a, b) {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

const hasDocument = () => typeof document !== 'undefined' && !!document.createElement;

/* ================================================================== */
/*  Styl wskaźnika (wstrzykiwany raz)                                 */
/* ================================================================== */

const STYLE_ID = 'ap-approach-style';

const CSS = `
.ap-wrap{
  position:fixed; left:50%; top:53%;
  z-index:11; pointer-events:none;
  font-family:ui-monospace,"SF Mono","JetBrains Mono",Menlo,Consolas,monospace;
  color:#dceaf7; text-shadow:0 1px 4px rgba(0,0,0,.8);
  opacity:0; visibility:hidden;
  transform:translate(-50%,0) scale(.92);
  transition:opacity .3s ease, transform .3s ease;
}
.ap-wrap.ap-on{ opacity:1; visibility:visible; transform:translate(-50%,0) scale(1); }

.ap-title{
  text-align:center; font-size:9px; letter-spacing:2px;
  opacity:.6; margin-bottom:5px;
}
.ap-title i{ font-style:normal; color:#4cc2ff; }

.ap-cross{
  position:relative; width:${SCALE_PX * 2 + 20}px; height:${SCALE_PX * 2 + 20}px;
  margin:0 auto;
  border:1px solid rgba(120,190,255,.28); border-radius:12px;
  background:rgba(6,16,28,.55);
}
.ap-dot{
  position:absolute; width:4px; height:4px; margin:-2px 0 0 -2px;
  border-radius:50%; background:rgba(120,190,255,.45);
}
.ap-hub{
  position:absolute; left:50%; top:50%; width:13px; height:13px;
  margin:-6.5px 0 0 -6.5px; border-radius:50%;
  border:1px solid rgba(120,190,255,.55);
  transition:border-color .15s, box-shadow .15s;
}
.ap-hub.ap-hit{ border-color:${CSS_OK}; box-shadow:0 0 8px rgba(88,224,138,.8); }

.ap-bar{ position:absolute; border-radius:2px; }
.ap-bar-h{ left:9px; right:9px; height:3px; top:50%; }
.ap-bar-v{ top:9px; bottom:9px; width:3px; left:50%; }
.ap-pulse{ animation:ap-blink .55s steps(2) infinite; }
@keyframes ap-blink{ 50%{ opacity:.25; } }

.ap-read{
  display:grid; grid-template-columns:repeat(4,1fr); gap:4px;
  width:${SCALE_PX * 2 + 20}px; margin:6px auto 0;
}
.ap-cell{
  background:rgba(6,16,28,.55); border:1px solid rgba(120,190,255,.28);
  border-radius:7px; padding:3px 2px; text-align:center;
}
.ap-cell label{ display:block; font-size:7.5px; letter-spacing:1px; opacity:.55; }
.ap-cell b{ display:block; font-size:12px; line-height:1.25; color:#4cc2ff; font-weight:600; }
.ap-cell small{ display:block; font-size:7.5px; opacity:.5; }

.ap-papi{
  display:flex; gap:3px; justify-content:center; align-items:center;
  margin:5px auto 0;
}
.ap-papi i{
  display:block; width:12px; height:7px; border-radius:2px;
  background:#ff5c5c; box-shadow:0 0 5px rgba(0,0,0,.5);
}
.ap-papi span{ font-size:7.5px; letter-spacing:1.5px; opacity:.5; margin-right:4px; }

@media (max-height:620px){ .ap-wrap{ top:50%; transform:translate(-50%,0) scale(.78); }
  .ap-wrap.ap-on{ transform:translate(-50%,0) scale(.82); } }
@media (max-width:420px){ .ap-wrap{ transform:translate(-50%,0) scale(.8); }
  .ap-wrap.ap-on{ transform:translate(-50%,0) scale(.84); } }
`;

/** Jeden arkusz na wszystkie instancje modułu. */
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
  (document.head || document.documentElement).appendChild(node);
  styleEl = node;
  return node;
}

/* ================================================================== */
/*  Fabryka                                                           */
/* ================================================================== */

export function createApproach(scene) {
  /* ---------------- stan ---------------- */

  let airport = null;
  let threshold = null;   // { x, y, z, course, label }
  let autoSelect = false; // próg wybierany automatycznie (najbliższy samolotowi)
  let locked = false;     // po wejściu w strefę progu nie zmieniamy już kierunku

  let visible = true;
  let gatesVisible = false;
  let disposed = false;

  let prevDist = NaN;     // odległość do progu z poprzedniej klatki (detekcja bramek)
  let textAcc = TEXT_INTERVAL;

  // wektory robocze — bez alokacji w pętli
  const dir = { x: 0, z: -1 };   // kierunek lądowania (jednostkowy, XZ)
  const right = { x: 1, z: 0 };  // w prawo od kierunku lądowania
  const _v = new THREE.Vector3();
  const _t = new THREE.Vector3();

  /** Obiekt zwracany z update() — ten sam co klatkę (zero śmieci dla GC). */
  const state = {
    active: false,
    distanceToThreshold: NaN,
    lateralDeviation: NaN,
    verticalDeviation: NaN,
    glideAngle: NaN,
    onGlideslope: false,
    onLocalizer: false,
    papiLights: ['red', 'red', 'red', 'red'],
    timeToThreshold: NaN,
    altitudeAtThreshold: NaN,
    // dodatki przydatne przy ocenie lotu / integracji
    glideslopeAngle: NaN,      // kąt do progu (odniesienie ścieżki 3°)
    localizerAngle: NaN,       // kątowe odchylenie od osi [°], + = w prawo
    glideslopeError: NaN,      // glideslopeAngle - 3 [°]
    closureSpeed: NaN,         // prędkość zbliżania do progu [m/s]
    heightAboveThreshold: NaN, // bieżąca wysokość nad progiem [m]
    runwayLabel: '',
    approachCourse: NaN,
    airportId: null,
  };

  /* ================================================================ */
  /*  3D                                                              */
  /* ================================================================ */

  const root = new THREE.Group();
  root.name = 'approach';
  root.visible = false;
  root.frustumCulled = false;
  if (scene && scene.add) scene.add(root);

  /* --- oś pasa w powietrzu (przerywana linia) --- */
  const centerPositions = new Float32Array(CENTERLINE_SEGMENTS * 2 * 3);
  const centerGeo = new THREE.BufferGeometry();
  centerGeo.setAttribute('position', new THREE.BufferAttribute(centerPositions, 3));
  const centerMat = new THREE.LineBasicMaterial({
    color: COL_ACCENT,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  const centerLine = new THREE.LineSegments(centerGeo, centerMat);
  centerLine.frustumCulled = false;
  centerLine.renderOrder = 2;
  root.add(centerLine);

  /* --- PAPI 3D: JUŻ TUTAJ NIE STOI ---
   * Do wersji z 11.12 ten moduł stawiał własny komplet czterech lamp obok
   * progu, a `world.js` stawiał drugi — stały, nigdy niezmieniający koloru.
   * Gracz na finalnej widział dwa zestawy pokazujące różne rzeczy.
   * Teraz lampy należą do `world.js` (jeden zestaw na każdy próg każdego
   * lotniska, zapalany z realnego kąta), a tutaj zostaje wyłącznie podgląd
   * na kratce wskaźnika — liczony z tej samej tablicy PAPI_ANGLES.
   * Powód przeniesienia, a nie odwrotnie: PAPI ma świecić również na
   * lotniskach, które nie są celem lotu, i nie może gasnąć razem ze
   * wskaźnikiem ILS (klawisz I -> setVisible(false) -> root.visible = false). */

  /* --- bramki ścieżki --- */
  const planeGeo = new THREE.PlaneGeometry(1, 1);
  const gateGeo = new THREE.EdgesGeometry(planeGeo);
  planeGeo.dispose();

  const gateMats = {
    idle: new THREE.LineBasicMaterial({ color: COL_ACCENT, transparent: true, opacity: 0.3, depthWrite: false }),
    ok: new THREE.LineBasicMaterial({ color: COL_OK, transparent: true, opacity: 0.85, depthWrite: false }),
    warn: new THREE.LineBasicMaterial({ color: COL_WARN, transparent: true, opacity: 0.85, depthWrite: false }),
    bad: new THREE.LineBasicMaterial({ color: COL_BAD, transparent: true, opacity: 0.8, depthWrite: false }),
  };

  const gatesGroup = new THREE.Group();
  gatesGroup.visible = false;
  root.add(gatesGroup);

  const gates = [];
  for (let i = 0; i < GATE_COUNT; i++) {
    const dist = GATE_NEAR + ((GATE_FAR - GATE_NEAR) * i) / (GATE_COUNT - 1);
    const size =
      GATE_SIZE_NEAR +
      ((GATE_SIZE_FAR - GATE_SIZE_NEAR) * (dist - GATE_NEAR)) / (GATE_FAR - GATE_NEAR);
    const mesh = new THREE.LineSegments(gateGeo, gateMats.idle);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    gatesGroup.add(mesh);
    gates.push({ mesh, dist, size, half: size / 2, result: null });
  }

  /* ================================================================ */
  /*  DOM                                                             */
  /* ================================================================ */

  injectStyle();
  let dom = null;

  function buildDom() {
    if (!hasDocument() || !document.body) return null;
    injectStyle(); // idempotentne — gdyby moduł powstał przed <head>

    const wrap = document.createElement('div');
    wrap.className = 'ap-wrap';

    const title = document.createElement('div');
    title.className = 'ap-title';
    const titleVal = document.createElement('i');
    titleVal.textContent = 'PODEJŚCIE';
    title.appendChild(titleVal);
    wrap.appendChild(title);

    const cross = document.createElement('div');
    cross.className = 'ap-cross';

    // kropki skali: poziomo (localizer) i pionowo (glideslope)
    for (let i = 1; i <= DOT_COUNT; i++) {
      const off = (SCALE_PX * i) / DOT_COUNT;
      for (const s of [-1, 1]) {
        const h = document.createElement('div');
        h.className = 'ap-dot';
        h.style.left = `calc(50% + ${(off * s).toFixed(1)}px)`;
        h.style.top = '50%';
        cross.appendChild(h);

        const v = document.createElement('div');
        v.className = 'ap-dot';
        v.style.left = '50%';
        v.style.top = `calc(50% + ${(off * s).toFixed(1)}px)`;
        cross.appendChild(v);
      }
    }

    const hub = document.createElement('div');
    hub.className = 'ap-hub';
    cross.appendChild(hub);

    const barH = document.createElement('div');
    barH.className = 'ap-bar ap-bar-h';
    cross.appendChild(barH);

    const barV = document.createElement('div');
    barV.className = 'ap-bar ap-bar-v';
    cross.appendChild(barV);

    wrap.appendChild(cross);

    // odczyty cyfrowe
    const read = document.createElement('div');
    read.className = 'ap-read';
    const cells = [];
    const defs = [
      ['DO PROGU', '—', 'NM'],
      ['NAD PROGIEM', '—', 'ft'],
      ['ŚCIEŻKA', '—', 'cel 3,0°'],
      ['ZBLIŻANIE', '—', 'kt'],
    ];
    for (const [label, val, sub] of defs) {
      const cell = document.createElement('div');
      cell.className = 'ap-cell';
      const l = document.createElement('label');
      l.textContent = label;
      const b = document.createElement('b');
      b.textContent = val;
      const s = document.createElement('small');
      s.textContent = sub;
      cell.appendChild(l);
      cell.appendChild(b);
      cell.appendChild(s);
      read.appendChild(cell);
      cells.push({ b, s });
    }
    wrap.appendChild(read);

    // podgląd PAPI
    const papi = document.createElement('div');
    papi.className = 'ap-papi';
    const papiLabel = document.createElement('span');
    papiLabel.textContent = 'PAPI';
    papi.appendChild(papiLabel);
    const papiCells = [];
    for (let i = 0; i < 4; i++) {
      const dot = document.createElement('i');
      papi.appendChild(dot);
      papiCells.push(dot);
    }
    wrap.appendChild(papi);

    document.body.appendChild(wrap);

    return {
      wrap,
      title: titleVal,
      hub,
      barH,
      barV,
      cells,
      papiCells,
      // pamięć ostatnich wartości — nie ruszamy DOM bez potrzeby
      last: { shown: false, colH: '', colV: '', pulseH: false, pulseV: false, hit: false, label: '', papi: ['', '', '', ''], text: ['', '', '', '', '', '', '', ''] },
    };
  }

  dom = buildDom();

  /* ================================================================ */
  /*  Geometria podejścia                                             */
  /* ================================================================ */

  /**
   * Opis progu pasa dla końca `t` (-1 lub +1).
   * Wektory kierunkowe trzymamy w obiekcie, żeby ocena drugiego progu w pętli
   * nie musiała nic alokować ani przeliczać.
   */
  function makeThreshold(ap, t) {
    const p = runwayPoint(ap, t);
    // Próg przy t = -1 przelatujemy lecąc kursem pasa; przy t = +1 kursem + 180.
    const course = norm360(t < 0 ? ap.heading : ap.heading + 180);
    const d = headingToVector(course);
    const r = headingToVector(course + 90);
    return {
      x: p.x,
      y: ap.elevation,
      z: p.z,
      course,
      label: runwayLabel(course),
      t,
      dirX: d.x,
      dirZ: d.z,
      rightX: r.x,
      rightZ: r.z,
    };
  }

  /** Oba progi aktywnego lotniska — liczone raz na setTarget(). */
  let thresholdPair = null;

  function buildPair(ap) {
    thresholdPair = [makeThreshold(ap, -1), makeThreshold(ap, 1)];
    return thresholdPair;
  }

  /** Próg przeciwny do aktywnego. */
  function otherThreshold() {
    if (!thresholdPair || !threshold) return null;
    return thresholdPair[0].t === threshold.t ? thresholdPair[1] : thresholdPair[0];
  }

  /** Przeliczenie wektorów kierunkowych i rozstawienie obiektów 3D. */
  function applyThreshold(th) {
    threshold = th;
    if (!th) return;

    dir.x = th.dirX;
    dir.z = th.dirZ;
    right.x = th.rightX;
    right.z = th.rightZ;

    /* --- oś pasa: przerywana linia od progu „w tył", na 15 km --- */
    const segLen = CENTERLINE_LEN / CENTERLINE_SEGMENTS;
    for (let i = 0; i < CENTERLINE_SEGMENTS; i++) {
      const a = i * segLen;
      const b = a + segLen * 0.62; // 62% kreska, 38% przerwa
      const o = i * 6;
      centerPositions[o + 0] = th.x - dir.x * a;
      centerPositions[o + 1] = th.y + 3;
      centerPositions[o + 2] = th.z - dir.z * a;
      centerPositions[o + 3] = th.x - dir.x * b;
      centerPositions[o + 4] = th.y + 3;
      centerPositions[o + 5] = th.z - dir.z * b;
    }
    centerGeo.attributes.position.needsUpdate = true;
    centerGeo.computeBoundingSphere();

    /* --- bramki na ścieżce 3° --- */
    for (const g of gates) {
      const cx = th.x - dir.x * g.dist;
      const cz = th.z - dir.z * g.dist;
      const cy = th.y + g.dist * GLIDE_TAN;
      g.mesh.position.set(cx, cy, cz);
      g.mesh.scale.set(g.size, g.size, 1);
      // ramka prostopadła do ścieżki: lokalne +Z wzdłuż kierunku lądowania
      _t.set(cx + dir.x, cy, cz + dir.z);
      g.mesh.lookAt(_t);
      g.mesh.material = gateMats.idle;
      g.result = null;
    }

    state.runwayLabel = th.label;
    state.approachCourse = th.course;
    prevDist = NaN;
  }

  /** Wybór progu bliższego samolotowi. */
  function pickNearestThreshold(ap, x, z) {
    const pair = thresholdPair || buildPair(ap);
    const a = pair[0];
    const b = pair[1];
    const da = (x - a.x) * (x - a.x) + (z - a.z) * (z - a.z);
    const db = (x - b.x) * (x - b.x) + (z - b.z) * (z - b.z);
    return da <= db ? a : b;
  }

  /* ================================================================ */
  /*  API: cel                                                        */
  /* ================================================================ */

  function setTarget(ap, opts) {
    const resolved = typeof ap === 'string' ? getAirport(ap) : ap;
    if (!resolved) {
      clear();
      return null;
    }

    airport = resolved;
    state.airportId = airport.id;
    locked = false;

    const pref = opts && opts.preferredHeading;
    if (typeof pref === 'number' && isFinite(pref)) {
      autoSelect = false;
      const a = makeThreshold(airport, -1);
      const b = makeThreshold(airport, 1);
      const ea = Math.abs(angleDiff(a.course, pref));
      const eb = Math.abs(angleDiff(b.course, pref));
      applyThreshold(ea <= eb ? a : b);
    } else if (opts && typeof opts.x === 'number' && typeof opts.z === 'number') {
      autoSelect = false;
      applyThreshold(pickNearestThreshold(airport, opts.x, opts.z));
    } else {
      // Bez podpowiedzi: próg wybierzemy przy pierwszym update() — wtedy znamy
      // pozycję samolotu. Do tego czasu trzymamy próg „od strony kursu pasa".
      autoSelect = true;
      applyThreshold(makeThreshold(airport, -1));
    }

    if (dom) {
      dom.last.label = '';
    }
    return threshold;
  }

  function clear() {
    airport = null;
    threshold = null;
    autoSelect = false;
    locked = false;
    prevDist = NaN;
    root.visible = false;

    state.active = false;
    state.airportId = null;
    state.runwayLabel = '';
    state.approachCourse = NaN;
    state.distanceToThreshold = NaN;
    state.lateralDeviation = NaN;
    state.verticalDeviation = NaN;
    state.glideAngle = NaN;
    state.glideslopeAngle = NaN;
    state.glideslopeError = NaN;
    state.localizerAngle = NaN;
    state.onGlideslope = false;
    state.onLocalizer = false;
    state.timeToThreshold = NaN;
    state.altitudeAtThreshold = NaN;
    state.heightAboveThreshold = NaN;
    state.closureSpeed = NaN;
    for (let i = 0; i < 4; i++) state.papiLights[i] = 'red';

    for (const g of gates) {
      g.mesh.material = gateMats.idle;
      g.result = null;
    }

    hideDom();
  }

  /* ================================================================ */
  /*  Wskaźnik DOM                                                    */
  /* ================================================================ */

  function hideDom() {
    if (!dom || !dom.last.shown) return;
    dom.last.shown = false;
    dom.wrap.classList.remove('ap-on');
  }

  function colorFor(absDev, full) {
    if (absDev <= full) return CSS_OK;
    if (absDev <= full * 2) return CSS_WARN;
    return CSS_BAD;
  }

  function paintBar(node, cache, key, pxOffset, horizontal, color, pulse) {
    const t = horizontal
      ? `translateY(calc(-50% + ${pxOffset.toFixed(1)}px))`
      : `translateX(calc(-50% + ${pxOffset.toFixed(1)}px))`;
    node.style.transform = t;
    if (cache[key] !== color) {
      cache[key] = color;
      node.style.background = color;
      node.style.boxShadow = `0 0 7px ${color}`;
    }
    const pkey = key === 'colH' ? 'pulseH' : 'pulseV';
    if (cache[pkey] !== pulse) {
      cache[pkey] = pulse;
      node.classList.toggle('ap-pulse', pulse);
    }
  }

  function setText(cell, idx, cache, value, sub) {
    if (cache.text[idx * 2] !== value) {
      cache.text[idx * 2] = value;
      cell.b.textContent = value;
    }
    if (sub !== undefined && cache.text[idx * 2 + 1] !== sub) {
      cache.text[idx * 2 + 1] = sub;
      cell.s.textContent = sub;
    }
  }

  function updateDom(dt) {
    // <body> mogło jeszcze nie istnieć w chwili tworzenia modułu
    if (!dom && !disposed && hasDocument() && document.body) dom = buildDom();
    if (!dom) return;

    if (!state.active || !visible) {
      hideDom();
      return;
    }

    const c = dom.last;
    if (!c.shown) {
      c.shown = true;
      dom.wrap.classList.add('ap-on');
    }

    if (c.label !== state.runwayLabel) {
      c.label = state.runwayLabel;
      dom.title.textContent = `PAS ${state.runwayLabel} · ${Math.round(state.approachCourse)}°`;
    }

    /* --- wskazówki --- */
    const locRatio = clamp(state.localizerAngle / LOC_FULL_DEG, -MAX_DEFLECT, MAX_DEFLECT);
    const gsRatio = clamp(state.glideslopeError / GS_FULL_DEG, -MAX_DEFLECT, MAX_DEFLECT);

    const absLoc = Math.abs(state.localizerAngle);
    const absGs = Math.abs(state.glideslopeError);

    const colLoc = colorFor(absLoc, LOC_FULL_DEG);
    const colGs = colorFor(absGs, GS_FULL_DEG);

    // Wskazania w konwencji „leć do belki" (fly-to), jak w prawdziwym ILS:
    // belka pokazuje, GDZIE jest ścieżka względem samolotu.
    // Za wysoko (gsRatio > 0) -> ścieżka jest pod nami -> belka w dół (+Y w CSS).
    paintBar(dom.barH, c, 'colH', gsRatio * SCALE_PX, true, colGs, absGs > GS_FULL_DEG * 2);
    // Na prawo od osi (locRatio > 0) -> oś jest po lewej -> belka w lewo (−X).
    paintBar(dom.barV, c, 'colV', -locRatio * SCALE_PX, false, colLoc, absLoc > LOC_FULL_DEG * 2);

    const hit = absLoc <= LOC_FULL_DEG / DOT_COUNT && absGs <= GS_FULL_DEG / DOT_COUNT;
    if (c.hit !== hit) {
      c.hit = hit;
      dom.hub.classList.toggle('ap-hit', hit);
    }

    /* --- światła PAPI (podgląd) --- */
    for (let i = 0; i < 4; i++) {
      const col = state.papiLights[i] === 'white' ? '#f2f7ff' : CSS_BAD;
      if (c.papi[i] !== col) {
        c.papi[i] = col;
        dom.papiCells[i].style.background = col;
      }
    }

    /* --- liczby (rzadziej niż co klatkę) --- */
    textAcc += dt;
    if (textAcc < TEXT_INTERVAL) return;
    textAcc = 0;

    const d = Math.max(0, state.distanceToThreshold);
    setText(dom.cells[0], 0, c, (d / M_PER_NM).toFixed(1), `${(d / 1000).toFixed(1)} km`);

    const hFt = state.heightAboveThreshold * M_TO_FT;
    setText(dom.cells[1], 1, c, String(Math.round(hFt)), 'ft');

    const ga = state.glideslopeAngle;
    setText(dom.cells[2], 2, c, isFinite(ga) ? ga.toFixed(1).replace('.', ',') + '°' : '—', 'cel 3,0°');

    const kt = state.closureSpeed * MS_TO_KTS;
    setText(dom.cells[3], 3, c, String(Math.round(kt)), `${Math.round(state.timeToThreshold)} s`);
  }

  /* ================================================================ */
  /*  PAPI 3D                                                         */
  /* ================================================================ */

  /**
   * Podgląd PAPI na wskaźniku. Ten sam wzór i te same progi, z których
   * world.js zapala lampy przy pasie (import PAPI_ANGLES w obie strony
   * niemożliwy — tablica mieszka tutaj, world.js ją importuje).
   */
  function updatePapi() {
    const angle = state.glideslopeAngle;
    for (let i = 0; i < 4; i++) {
      state.papiLights[i] = angle > PAPI_ANGLES[i] ? 'white' : 'red';
    }
  }

  /* ================================================================ */
  /*  Bramki                                                          */
  /* ================================================================ */

  function gradeGate(g, lat, vert) {
    const err = Math.hypot(lat, vert);
    if (err < g.half * 0.5) return 'ok';
    if (err < g.half) return 'warn';
    return 'bad';
  }

  function updateGates(d, lat, vert) {
    for (const g of gates) {
      // bramka minięta w tej klatce -> zapisujemy ocenę raz
      if (g.result === null && isFinite(prevDist) && prevDist > g.dist && d <= g.dist) {
        g.result = gradeGate(g, lat, vert);
        g.mesh.material = gateMats[g.result];
        continue;
      }
      if (g.result !== null) continue;

      // bramka przed nami: najbliższa świeci „na żywo", reszta neutralnie
      if (d > g.dist && d - g.dist < 1200) {
        const live = gradeGate(g, lat, vert);
        const mat = gateMats[live];
        if (g.mesh.material !== mat) g.mesh.material = mat;
      } else if (g.mesh.material !== gateMats.idle) {
        g.mesh.material = gateMats.idle;
      }
    }
  }

  /* ================================================================ */
  /*  Pętla                                                           */
  /* ================================================================ */

  function update(dt, flight) {
    const step = typeof dt === 'number' && isFinite(dt) ? clamp(dt, 0, 0.5) : 0;

    if (disposed || !airport || !threshold || !flight) {
      state.active = false;
      root.visible = false;
      hideDom();
      return state;
    }

    const px = flight.position.x;
    const py = flight.position.y;
    const pz = flight.position.z;

    /* --- automatyczny wybór progu, dopóki jesteśmy daleko --- */
    if (autoSelect && !locked) {
      const distToAp = Math.hypot(px - airport.x, pz - airport.z);
      if (distToAp < 8000) {
        locked = true;
      } else {
        const best = pickNearestThreshold(airport, px, pz);
        if (!threshold || best.t !== threshold.t) applyThreshold(best);
      }
    }

    /* --- rozkład pozycji na oś pasa --- */
    const rx = px - threshold.x;
    const rz = pz - threshold.z;
    const along = rx * dir.x + rz * dir.z;   // < 0 = przed progiem
    const d = -along;                        // dodatnia przed progiem
    const lat = rx * right.x + rz * right.z; // + = na prawo od osi

    const heightAbove = py - threshold.y;
    const idealHeight = Math.max(0, d) * GLIDE_TAN;
    const vert = heightAbove - idealHeight;

    // kąt do progu — odniesienie ścieżki 3° i PAPI
    const gsAngle = (Math.atan2(heightAbove, Math.max(d, 1)) * 180) / Math.PI;
    const gsErr = gsAngle - GLIDE_DEG;

    // kąt do punktu przyziemienia (300 m za progiem)
    const aimX = threshold.x + dir.x * AIM_OFFSET;
    const aimZ = threshold.z + dir.z * AIM_OFFSET;
    const aimDist = Math.hypot(px - aimX, pz - aimZ);
    const glideAngle = (Math.atan2(heightAbove, Math.max(aimDist, 1)) * 180) / Math.PI;

    // kątowe odchylenie od osi (ciaśniejsze w metrach w miarę zbliżania)
    const locAngle = (Math.atan2(lat, Math.max(d, 1)) * 180) / Math.PI;

    /* --- prędkości --- */
    _v.set(0, 0, -1).applyQuaternion(flight.quaternion);
    const speed = flight.speed || 0;
    const closure = (_v.x * dir.x + _v.z * dir.z) * speed;
    const tToThr = Math.max(0, d) / Math.max(speed, 1);
    const vs = typeof flight.verticalSpeed === 'number' ? flight.verticalSpeed : 0;
    const altAtThr = heightAbove + vs * tToThr;

    /* --- warunki aktywności --- */
    const hdgDiff = Math.abs(angleDiff(flight.headingDeg, threshold.course));
    const agl = typeof flight.altitudeAGL === 'number' ? flight.altitudeAGL : py;
    const distHoriz = Math.hypot(rx, rz);

    const active =
      !flight.onGround &&
      !flight.crashed &&
      distHoriz < MAX_DIST &&
      d > -PAST_THRESHOLD &&
      hdgDiff < MAX_HDG_DIFF &&
      agl < MAX_AGL;

    /* --- stan --- */
    state.active = active;
    state.distanceToThreshold = d;
    state.lateralDeviation = lat;
    state.verticalDeviation = vert;
    state.glideAngle = glideAngle;
    state.glideslopeAngle = gsAngle;
    state.glideslopeError = gsErr;
    state.localizerAngle = locAngle;
    state.onLocalizer = Math.abs(locAngle) < LOC_FULL_DEG;
    state.onGlideslope = Math.abs(gsErr) < GS_FULL_DEG;
    state.timeToThreshold = tToThr;
    state.altitudeAtThreshold = altAtThr;
    state.heightAboveThreshold = heightAbove;
    state.closureSpeed = closure;

    /* --- PAPI zawsze liczymy (tanie, potrzebne w ocenie) --- */
    updatePapi();

    /* --- 3D: tylko gdy widoczne --- */
    const show = active && visible;
    if (root.visible !== show) root.visible = show;

    const showGates = show && gatesVisible;
    if (gatesGroup.visible !== showGates) gatesGroup.visible = showGates;
    if (showGates) updateGates(d, lat, vert);

    prevDist = d;

    updateDom(step);
    return state;
  }

  /* ================================================================ */
  /*  API: widoczność i sprzątanie                                    */
  /* ================================================================ */

  function setVisible(v) {
    visible = !!v;
    if (!visible) {
      root.visible = false;
      hideDom();
    }
  }

  function setGatesVisible(v) {
    gatesVisible = !!v;
    if (!gatesVisible) gatesGroup.visible = false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    if (scene && scene.remove) scene.remove(root);

    centerGeo.dispose();
    centerMat.dispose();
    gateGeo.dispose();
    for (const k of Object.keys(gateMats)) gateMats[k].dispose();

    if (dom && dom.wrap && dom.wrap.parentNode) dom.wrap.parentNode.removeChild(dom.wrap);
    dom = null;
    // styl usuwamy tylko wtedy, gdy nie korzysta z niego inna instancja
    if (
      styleEl &&
      styleEl.parentNode &&
      hasDocument() &&
      document.querySelector &&
      !document.querySelector('.ap-wrap')
    ) {
      styleEl.parentNode.removeChild(styleEl);
      styleEl = null;
    }

    airport = null;
    threshold = null;
    state.active = false;
  }

  /* ================================================================ */

  return {
    setTarget,
    update,
    setVisible,
    setGatesVisible,
    clear,
    dispose,
    get state() {
      return state;
    },
    get threshold() {
      return threshold;
    },
    get gatesVisible() {
      return gatesVisible;
    },
    get visible() {
      return visible;
    },
    /** Obiekt 3D — gdyby integrator chciał nim sterować ręcznie. */
    object3d: root,
    /** Lista lotnisk, żeby integrator nie musiał importować airports.js. */
    airports: AIRPORTS,
  };
}

export default createApproach;
