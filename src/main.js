/**
 * main.js — plik spinający grę.
 *
 * Odpowiada za: bootstrap renderera i sceny, przełączanie ekranów
 * (menu / lot / pauza / wynik), pętlę gry z przyspieszeniem czasu,
 * maszynę stanów lotu, podpowiedzi na HUD oraz ocenę lądowania.
 *
 * Układ świata (za airports.js): +X = wschód, -Z = północ, +Y = w górę.
 */

import * as THREE from 'three';

import { terrainHeightMesh } from './terrain.js';
import { AIRPORTS, getAirport, runwayPoint, headingToVector, vectorToHeading } from './airports.js';
import { getAircraft, buildAircraftModel } from './aircraft.js';
import { FlightModel } from './physics.js';
import { createWorld } from './world.js';
import { createInput } from './input.js';
import { createCameraRig } from './cameraRig.js';
import { createHUD } from './hud.js';
import { createUI } from './ui.js';
import { createAudio } from './audio.js';
import { createApproach } from './approach.js';
import { createWeather, WEATHER_PRESET_LIST } from './weather.js';
import { createVfx } from './vfx.js';
import { createUrban } from './urban.js';
import { createInstruments } from './instruments.js';
import { createPwa } from './pwa.js';
import { createCheatsheet } from './cheatsheet.js';

/* ================================================================== */
/*  Stałe                                                             */
/* ================================================================== */

const MS_TO_KTS = 1.94384;
const M_TO_FT = 3.28084;
const MS_TO_FPM = 196.85;
const M_PER_NM = 1852;

const MAX_FRAME_DT = 0.05;   // dłuższe klatki ucinamy — brak „teleportacji"
const MAX_PHYSICS_STEP = 0.02; // maksymalny podkrok całkowania fizyki
const TIMEWARP_STEPS = [1, 2, 4];
const TIMEWARP_MIN_AGL = 500;    // poniżej tej wysokości nad terenem czas płynie normalnie
const TIMEWARP_MIN_DIST = 15000; // ...tak samo bliżej celu niż 15 km

const APPROACH_DIST = 15000; // próg wejścia w fazę podejścia [m]
const STOPPED_SPEED = 2;     // poniżej tej prędkości samolot uznajemy za stojący [m/s]
const TERRAIN_CRASH_SPEED = 15; // zderzenie z terenem powyżej tej prędkości = katastrofa

const GEAR_ANIM_TIME = 1.5;  // czas chowania / wysuwania podwozia [s]
const BEACON_PERIOD = 1.2;   // okres błysku lampy przeciwkolizyjnej [s]
const BEACON_ON = 0.14;

const MENU_ORBIT_SPEED = 0.07; // prędkość kątowa kamery w menu [rad/s]
const MENU_ORBIT_RADIUS = 1900;
const MENU_ORBIT_HEIGHT = 480;

const HINT_COOLDOWN = 4; // minimalny odstęp powtarzanych ostrzeżeń [s]

const TERRAIN_LOOKAHEAD = 15;       // na ile sekund w przód patrzy ostrzeżenie o terenie [s]
const TERRAIN_LOOKAHEAD_STEPS = 10; // liczba próbek wzdłuż przewidywanego toru
const TERRAIN_WARN_CLEARANCE = 120; // minimalny prześwit nad terenem na tej trasie [m]

/* ================================================================== */
/*  Pomocnicze                                                        */
/* ================================================================== */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Różnica kątów w stopniach, znormalizowana do zakresu (-180, 180]. */
function angleDiff(a, b) {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

/** Punkt świata oddalony o `along` metrów wzdłuż kursu pasa i `side` metrów w prawo. */
function airportPoint(ap, along, side) {
  const fwd = headingToVector(ap.heading);
  const right = headingToVector(ap.heading + 90);
  return {
    x: ap.x + fwd.x * along + right.x * side,
    z: ap.z + fwd.z * along + right.z * side,
  };
}

/** Rozkład punktu (x, z) na składowe wzdłuż osi pasa i prostopadle do niej. */
function runwayFrame(ap, x, z) {
  const fwd = headingToVector(ap.heading);
  const right = headingToVector(ap.heading + 90);
  const dx = x - ap.x;
  const dz = z - ap.z;
  return {
    along: dx * fwd.x + dz * fwd.z,
    lateral: dx * right.x + dz * right.z,
  };
}

/** Odległość pozioma punktu od środka lotniska. */
function distanceToAirport(ap, x, z) {
  return Math.hypot(x - ap.x, z - ap.z);
}

/** Czas w formacie mm:ss. */
function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Bezpieczne utworzenie modułu opcjonalnego.
 *
 * Wymóg: jedna wadliwa fabryka nie może zabić całej gry. Gdy `factory()` rzuci
 * wyjątek, zwracamy atrapę o tym samym kształcie API — reszta kodu woła ją
 * dalej bez żadnych `if`-ów, a gracz traci tylko ten jeden moduł.
 *
 * @param {string} label  nazwa modułu (do komunikatu w konsoli)
 * @param {() => object} factory
 * @param {object} stub   atrapa z metodami nic-nie-robiącymi
 */
function createSafe(label, factory, stub) {
  try {
    const m = factory();
    if (m) return m;
    console.warn(`[main] Moduł ${label} nie zwrócił obiektu — gra działa bez niego.`);
  } catch (err) {
    console.warn(`[main] Moduł ${label} nie wystartował — gra działa bez niego.`, err);
  }
  return stub;
}

/** Atrapa modułu dźwięku — zgodna z API createAudio(). */
const AUDIO_STUB = {
  unlock: () => Promise.resolve(false),
  setAircraft() {},
  update() {},
  touchdown() {},
  event() {},
  setEnabled() {},
  setVolume() {},
  setVoiceCallouts() {},
  suspend() {},
  resume() {},
  dispose() {},
  resetFlight() {},
  enabled: false,
  volume: 0,
  voiceCallouts: false,
  available: false,
};

/** Atrapa asystenta podejścia — `update()` musi zwracać obiekt stanu. */
const APPROACH_STUB_STATE = { active: false };
const APPROACH_STUB = {
  setTarget() {},
  update: () => APPROACH_STUB_STATE,
  setVisible() {},
  setGatesVisible() {},
  clear() {},
  dispose() {},
  state: APPROACH_STUB_STATE,
  threshold: null,
};

/** Atrapa pogody — zero wiatru, pełna widzialność, dzień. */
const WEATHER_STUB_WIND = { x: 0, z: 0, speed: 0 };
const WEATHER_STUB_CROSS = { headwind: 0, crosswind: 0 };
const WEATHER_STUB = {
  setPreset: () => 'dzien',
  setWind() {},
  randomWind() {},
  getWindAt: () => WEATHER_STUB_WIND,
  getCrosswindFor: () => WEATHER_STUB_CROSS,
  update() {},
  describe: () => '',
  dispose() {},
  presets: [],
  preset: 'dzien',
  presetLabel: '',
  visibility: Infinity,
  nightFactor: 0,
  windDirectionDeg: 0,
  windSpeedMs: 0,
  windGusts: 0,
};

/** Atrapa efektów wizualnych. */
const VFX_STUB = {
  setAircraft() {},
  update() {},
  touchdown() {},
  setNight() {},
  setQuality() {},
  reset() {},
  dispose() {},
};

/** Atrapa przyrządów pokładowych. */
const INSTRUMENTS_STUB = {
  setTarget: () => NaN,
  update() {},
  setVisible() {},
  setScale() {},
  dispose() {},
  state: null,
};

/** Atrapa warstwy PWA — każda metoda milczy i zwraca `false`. */
const PWA_STUB = {
  register: () => Promise.resolve(false),
  checkForUpdate: () => Promise.resolve(false),
  onUpdateAvailable: () => () => {},
  applyUpdate: () => false,
  promptInstall: () => Promise.resolve(false),
  onInstallAvailable: () => () => {},
  enterFullscreen: () => Promise.resolve(false),
  lockLandscape: () => Promise.resolve(false),
  exitFullscreen: () => false,
  keepAwake: () => Promise.resolve(false),
  vibrate: () => false,
  haptics: { touchdown() {}, warning() {}, click() {} },
  installPromptUi: () => ({ destroy() {}, odswiez() {} }),
  updateReady: false,
  canInstall: false,
  isStandalone: false,
  isIOS: false,
  isFullscreen: false,
  isAwake: false,
};

/** Stabilny seed liczbowy z tekstu — ten sam lot zawsze dostaje ten sam wiatr. */
function hashSeed(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Zwalnia geometrie, materiały i tekstury poddrzewa. */
function disposeObject(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  root.traverse((o) => {
    if (o.geometry) geometries.add(o.geometry);
    if (!o.material) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      materials.add(m);
      for (const key of ['map', 'alphaMap', 'emissiveMap']) {
        if (m[key]) textures.add(m[key]);
      }
    }
  });

  for (const t of textures) t.dispose();
  for (const m of materials) m.dispose();
  for (const g of geometries) g.dispose();
}

/* ================================================================== */
/*  1. BOOTSTRAP                                                      */
/* ================================================================== */

const canvas = document.getElementById('scene');

const isTouchDevice =
  'ontouchstart' in window || (window.navigator && window.navigator.maxTouchPoints > 0);

const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

const renderer = new THREE.WebGLRenderer({
  canvas,
  /* Wygładzanie krawędzi. Dotąd było wyłączone na KAŻDYM ekranie dotykowym,
   * a to zły podział: ekran o gęstości >= 1.75 i tak nadpróbkowuje obraz,
   * natomiast tablet o gęstości 1.0 nie robi tego wcale — i to właśnie na nim
   * pełzanie krawędzi (horyzont, linia brzegowa, maszty) najbardziej razi.
   * Decydujemy więc gęstością pikseli, nie rodzajem urządzenia. */
  antialias: !isTouchDevice || pixelRatio < 1.75,
  /* Bufor szablonowy nie jest w grze używany ani razu. Bez niego sterownik
   * może wybrać czysty D24 zamiast D24S8 — mniej przepustowości na telefonie. */
  stencil: false,
  powerPreference: 'high-performance',
  /* Naprawa migotania wody, część 2 z 2 (część 1 to płaszczyzna bliska niżej).
   *
   * Bufor logarytmiczny daje ~0,013 m rozdzielczości na 20 km NIEZALEŻNIE od
   * płaszczyzny bliskiej (zwykły bufor przy near = 12 m ma tam 1,99 m), więc
   * tafla wody i brzeg przestają konkurować o tę samą wartość głębokości.
   *
   * WŁĄCZONE DOPIERO PO SPRAWDZENIU własnych shaderów — materiał bez fragmentów
   * `logdepthbuf_*` liczy zwykłe `gl_FragCoord.z` i przegrywa test głębokości
   * z resztą sceny, która pisze `gl_FragDepth` w skali logarytmicznej:
   *   - `skyDome` (world.js) — własny ShaderMaterial, ale `depthTest: false`
   *     i `depthWrite: false`, więc bufor głębokości go w ogóle nie dotyczy;
   *   - `vfxParticles` (vfx.js) — własny ShaderMaterial z `depthTest: true`;
   *     ma komplet `logdepthbuf_pars_vertex` / `_vertex` / `_pars_fragment` /
   *     `_fragment` (vfx.js ~402-436). Bez nich dym spod opon i kurz przy
   *     kołowaniu znikały całkowicie — to był jedyny materiał, który mógł
   *     tę zmianę zepsuć;
   *   - reszta sceny (Mesh, Points, Sprite, LineSegments, InstancedMesh
   *     w world.js, weather.js, approach.js) stoi na materiałach three,
   *     które dostają te fragmenty automatycznie.
   *
   * Koszt: zapis `gl_FragDepth` wyłącza na GPU wczesny test głębokości.
   * W tej scenie nadrysowanie jest małe (niebo bez testu głębokości idzie
   * jako pierwsze, teren to jeden nieprzezroczysty mesh), więc strata jest
   * niewielka. Gdyby na słabszym telefonie było widać spadek płynności,
   * wystarczy zmienić tę flagę na `!isTouchDevice` — płaszczyzny bliskie
   * 6/12 m i tak załatwiają większość migotania same.
   */
  logarithmicDepthBuffer: true,
});
renderer.setPixelRatio(pixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();

/* ------------------------------------------------------------------ */
/*  PŁASZCZYZNA BLISKA — teraz ZALEŻNA OD TRYBU KAMERY                 */
/* ------------------------------------------------------------------ */

/**
 * UWAGA NA ZALEŻNOŚĆ OD FLAGI WYŻEJ: przy `logarithmicDepthBuffer: true`
 * rozdzielczość głębokości NIE zależy od `near` (three liczy ją jako
 * log2(1 + w) / log2(far + 1)), więc poniższy dobór jest wtedy neutralny
 * wydajnościowo i nic nie kosztuje. Staje się jednak PIERWSZĄ LINIĄ OBRONY
 * w chwili, gdy ktoś przestawi tamtą flagę na `!isTouchDevice` — co komentarz
 * przy niej wprost dopuszcza na słabszych telefonach. Dlatego zostaje.
 *
 * Dla zwykłego bufora rozdzielczość na dystansie z to w przybliżeniu
 *   dz = z^2 / near * 2^-bity,
 * czyli zysk jest WPROST PROPORCJONALNY do `near`. Przy pierwotnym near = 1 m
 * i buforze 24-bitowym na 10 km nierozróżnialne były powierzchnie bliższe sobie
 * niż 5,96 m — stąd migotanie styku wody z terenem i nawierzchni lotnisk.
 *
 * Poprzednia poprawka podniosła near globalnie do 6 m, ograniczona najciaśniejszym
 * trybem (KOKPIT: kamera siedzi na poszyciu dzioba, ziemia wchodzi w kadr już
 * na 6,2 m). Ale ten limit obowiązuje TYLKO w kokpicie — w pozostałych trybach
 * kamera jest kilkadziesiąt metrów od czegokolwiek, więc trzymanie ich na 6 m
 * oddaje za darmo połowę precyzji. Stąd near dobierana per tryb:
 *
 *   chase / orbit / menu : najbliższa widoczna geometria to ziemia przy dolnej
 *       krawędzi kadru podczas lądowania B737 — 25 m (kamera 14 m n.p. pasa,
 *       dolny brzeg kadru 34° pod poziomem: 14 / sin 34° = 25,0 m).
 *       Orbita: 15,4 m n.p. gruntu, dolny brzeg 34,7° -> 27,1 m.
 *       Bierzemy 12 m — zapas ponad dwukrotny.
 *   tower : kamera stoi w kabinie wieży; podsufitka (spód dachu, y = 68,5 m
 *       przy kamerze na 65 m) wchodzi w kadr na ok. 7,5 m. Zostaje 6 m.
 *   cockpit : bez zmian, 6 m. Wody w tym trybie nie ratuje bufor, tylko
 *       wygaszanie tafli przy brzegu w shaderze (world.js).
 *
 * Zmiana `near` przelicza macierz rzutowania, więc robimy to WYŁĄCZNIE przy
 * faktycznej zmianie trybu — nie co klatkę.
 */
const NEAR_TIGHT = 6;    // kokpit i wieża — ciasna geometria tuż przy kamerze
const NEAR_DEFAULT = 12; // chase / orbit / menu
const NEAR_BY_MODE = { cockpit: NEAR_TIGHT, tower: NEAR_TIGHT };

const camera = new THREE.PerspectiveCamera(60, 1, NEAR_DEFAULT, 70000);

/** Ustawia płaszczyznę bliską właściwą dla trybu kamery. */
function applyNearPlane(modeId) {
  const want = NEAR_BY_MODE[modeId] || NEAR_DEFAULT;
  if (camera.near === want) return;
  camera.near = want;
  camera.updateProjectionMatrix();
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false); // rozmiar CSS canvasa pilnuje arkusz stylów
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}

window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => {
  // po obrocie ekranu wymiary bywają dostępne dopiero w następnej klatce
  requestAnimationFrame(resize);
});
resize();

/* Tryb oszczędny wody na urządzeniach dotykowych — 3 oktawy fali zamiast 5.
   Drugi argument jest opcjonalny, createWorld(scene) nadal działa jak dawniej. */
const world = createWorld(scene, { quality: isTouchDevice ? 'low' : 'high' });

/* Pogoda jest NAKŁADKĄ na gotowy świat — `createWeather` przeszukuje scenę
   jeden raz, w momencie utworzenia, więc MUSI stać po `createWorld`. */
const weather = createSafe('weather.js', () => createWeather(scene, world), WEATHER_STUB);

/* Efekty wizualne i asystent podejścia też dokładają obiekty do sceny. */

/** Atrapa zabudowy — zgodna z API createUrban(). */
const URBAN_STUB = {
  group: null, cities: [],
  update() {}, setNight() {}, setQuality() {}, dispose() {}, stats: () => ({}),
};
const vfx = createSafe('vfx.js', () => createVfx(scene), VFX_STUB);
vfx.setQuality(isTouchDevice ? 'low' : 'high'); // na telefonie najdroższe efekty odpadają
const urban = createSafe('urban.js', () => createUrban(scene), URBAN_STUB);
urban.setQuality(isTouchDevice ? 'low' : 'high'); // miasta też mają tryb oszczędny

const approach = createSafe('approach.js', () => createApproach(scene), APPROACH_STUB);

/* ================================================================== */
/*  2. MODUŁY GRY                                                     */
/* ================================================================== */

const input = createInput();
const rig = createCameraRig(camera);
const hud = createHUD();

/* Dźwięk. Obiekt powstaje od razu, ale AudioContext dopiero przy unlock() —
   a ten wolno wywołać wyłącznie po geście gracza (przycisk „ROZPOCZNIJ LOT"). */
const audio = createSafe('audio.js', createAudio, AUDIO_STUB);

/* Przyrządy pokładowe (sztuczny horyzont + HSI) — własny kontener w DOM. */

/** Atrapa ściągawki — zgodna z API createCheatsheet(). */
const CHEATSHEET_STUB = {
  show() {}, hide() {}, toggle() {}, setVisible() {},
  open() {}, close() {}, toggleOpen() {},
  setAircraft() {}, refresh() {}, dispose() {},
  isVisible: false, isOpen: false, isCompact: false, element: null, hotkey: 'H',
};
const inst = createSafe('instruments.js', () => createInstruments(), INSTRUMENTS_STUB);

/* Warstwa PWA: service worker, pełny ekran, blokada wygaszania, wibracje. */
const pwa = createSafe('pwa.js', createPwa, PWA_STUB);
const cheat = createSafe('cheatsheet.js', createCheatsheet, CHEATSHEET_STUB);

/* Znacznik wersji w menu — pozwala jednym spojrzeniem sprawdzić, czy telefon
   pokazuje świeżą grę, czy kopię z pamięci podręcznej. Wartość wstrzykuje
   Vite przy budowaniu (patrz `define` w vite.config.js). */
try {
  const stampEl = document.getElementById('buildStamp');
  if (stampEl) stampEl.textContent = `• wersja ${typeof __BUILD__ === 'string' ? __BUILD__ : '?'}`;
} catch (e) {
  /* brak znacznika nie może wywrócić gry */
}

pwa.register();         // w trybie dev pomijane automatycznie
pwa.installPromptUi();  // dyskretny baner „Dodaj do ekranu głównego"

/* Przycisk instalacji w menu.
 *
 * Baner z `installPromptUi()` zapamiętuje zamknięcie na stałe, a Chrome po
 * odinstalowaniu aplikacji wycisza własną propozycję na kilka miesięcy.
 * Gracz zostawał wtedy bez żadnej drogi do wersji offline. Ten przycisk jest
 * zawsze w menu i nie zależy od żadnego z tych stanów. */
(function konfigurujPrzyciskInstalacji() {
  const btn = document.getElementById('installBtn');
  const hint = document.getElementById('installHint');
  const label = document.getElementById('installLabel');
  if (!btn || !hint) return;

  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
  const android = /Android/.test(ua);

  /* Sekcja instalacji jest widoczna ZAWSZE poza trybem aplikacji.
   * Pierwsza wersja pokazywała ją tylko wtedy, gdy przeglądarka sama
   * zgłosiła gotowość do instalacji — a Chrome tego nie robi, gdy uzna,
   * że aplikacja jest już zainstalowana. Gracz zostawał wtedy bez żadnej
   * wskazówki, bo warunek, od którego wszystko zależało, nigdy nie zachodził. */
  function odswiez() {
    if (pwa.isStandalone) {
      btn.classList.add('hidden');
      hint.classList.add('hidden');
      return;
    }

    hint.classList.remove('hidden');

    if (pwa.canInstall) {
      btn.classList.remove('hidden');
      if (label) label.textContent = 'Zainstaluj na telefonie (działa offline)';
      hint.textContent = 'Po instalacji gra działa bez internetu i otwiera się na pełnym ekranie.';
      return;
    }

    btn.classList.add('hidden');

    if (iOS) {
      hint.textContent = 'Aby grać offline: dotknij dolnej krawędzi ekranu, wybierz Udostępnij, '
        + 'przewiń listę w dół i wybierz „Do ekranu głównego”. Działa tylko w Safari.';
    } else if (android) {
      hint.textContent = 'Instalacja niedostępna — Chrome uznaje, że gra jest już zainstalowana. '
        + 'Odinstaluj ją w Ustawieniach Androida → Aplikacje → Sky Routes, potem wróć tutaj. '
        + 'Jeśli jej tam nie ma, spróbuj menu przeglądarki (⋮) → „Zainstaluj aplikację”.';
    } else {
      hint.textContent = 'Aby grać offline, otwórz ten adres na telefonie i dodaj grę do ekranu głównego.';
    }
  }

  btn.addEventListener('click', async () => {
    const ok = await pwa.promptInstall();
    if (!ok) {
      hint.classList.remove('hidden');
      hint.textContent = 'Przeglądarka odmówiła instalacji. Spróbuj z menu (⋮) → „Zainstaluj aplikację”.';
    }
    odswiez();
  });

  window.addEventListener('appinstalled', odswiez);
  odswiez();
  setTimeout(odswiez, 1200);  // `beforeinstallprompt` bywa opóźnione
  setTimeout(odswiez, 4000);
})();

// Nowa wersja gry czeka — podmieniamy ją dopiero poza lotem, żeby
// przeładowanie strony nie urwało podejścia do lądowania.
let aktualizacjaCzeka = false;
pwa.onUpdateAvailable(() => {
  aktualizacjaCzeka = true;
  if (gameState === 'menu') pwa.applyUpdate();
  else hud.message('NOWA WERSJA GRY — zadziała po powrocie do menu', 'info', 3500);
});

const ui = createUI({
  onStart: startFlight,
  onRetry: retryFlight,
  onNext: nextFlight,
  onMenu: backToMenu,
  onResume: resumeGame,
});

/* ================================================================== */
/*  3. STAN GRY                                                       */
/* ================================================================== */

/** 'menu' | 'flying' | 'paused' | 'result' */
let gameState = 'menu';

let flight = null;        // FlightModel
let model = null;         // { group, gearGroup, beacon, ... }
let spec = null;          // specyfikacja samolotu z aircraft.js
let toAirport = null;
let config = null;        // { aircraftId, fromId, toId } — do powtórki lotu

let timewarp = 1;
let flightTime = 0;       // czas lotu w sekundach symulacji
let elapsedSim = 0;       // zegar animacji świata
let elapsedReal = 0;      // zegar niezależny od pauzy (błyski lamp)

let phase = 'POSTÓJ';
let landingDone = false;
let pendingLanding = null; // ocena przyziemienia w trakcie dobiegu

let gearPos = 1;          // 0 = schowane, 1 = wysunięte (stan animacji)
let gearTarget = 1;

let prevBrakes = false;   // wykrycie momentu zaciągnięcia hamulców (klik w audio)

/* --- asystent podejścia --- */
let approachVisible = true;   // wskaźnik ILS na ekranie (klawisz I)
let approachGates = false;    // bramki 3D ścieżki schodzenia (klawisz B)

/** Statystyki podejścia — zasilają ocenę lądowania. */
const approachStats = { samples: 0, stable: 0, maxVert: 0, maxLat: 0, lastGlide: NaN };

/** Wybrany w menu preset pogody; zapamiętywany między lotami. */
let weatherId = 'dzien';

let menuAngle = 0.6;
let menuAirport = AIRPORTS[0];

const hints = new Set();  // jednorazowe podpowiedzi w obrębie jednego lotu
const hintTimes = new Map(); // ostrzeżenia powtarzalne — moment ostatniego pokazania

const hudData = {
  speedKts: 0,
  altFt: 0,
  altAglFt: 0,
  vsFpm: 0,
  stallSpeedKts: 0,
  throttle: 0,
  headingDeg: 0,
  phase: 'POSTÓJ',
  cameraMode: '',
  gearDown: true,
  flaps: 0,
  stalled: false,
  brakes: false,
  // `brakes` = hamowanie efektywne (spacja LUB postojowy) — istniejąca flaga HUD
  // działa bez zmian. `parkingBrake` jest dodatkiem: HUD może nim odróżnić
  // „HAMULCE" od „POSTOJOWY". Pole jest opcjonalne, hud.js nie musi go czytać.
  parkingBrake: false,
  onGround: true,
  destId: null,
  destName: '—',
  distNm: NaN,
  bearingDeg: NaN,
  planeX: 0,
  planeZ: 0,
  airports: AIRPORTS,
  /* --- pogoda i wiatr (z weather.js) --- */
  windDirDeg: 0,      // skąd wieje [°]
  windKts: 0,         // prędkość wiatru na wysokości samolotu [kt]
  headwindKts: 0,     // > 0 czołowy, < 0 tylny
  crosswindKts: 0,    // > 0 znosi w prawo, < 0 w lewo
  visibilityM: 0,
  weatherLabel: '',
  nightFactor: 0,
};

/**
 * Pakiet danych dla instruments.js — jeden obiekt tworzony raz,
 * żeby pętla klatek nie produkowała śmieci dla odśmiecacza.
 */
const instInfo = {
  destName: '',
  distanceM: NaN,
  bearingDeg: NaN,
  windDirDeg: NaN,
  windSpeedMs: NaN,
  approachState: null,
};

/* ================================================================== */
/*  4. EKRANY                                                         */
/* ================================================================== */

function clearAircraft() {
  if (!model) return;
  // MUSI iść przed disposeObject: vfx.js trzyma referencję do modelu i przenosi
  // jego dzieci do własnej podgrupy `vfxBuffet`. setAircraft(null) oddaje je
  // z powrotem i zwalnia wskaźnik na geometrię, którą zaraz usuwamy.
  vfx.setAircraft(null, null);
  scene.remove(model.group);
  disposeObject(model.group);
  model = null;
}

function showMenuScreen(preset) {
  gameState = 'menu';
  flight = null;
  spec = null;
  toAirport = null;
  timewarp = 1;
  pendingLanding = null;
  landingDone = false;

  clearAircraft();
  rig.setTarget(null, null);
  world.setDestination(null);
  approach.clear();

  input.setEnabled(false);
  input.showTouchUI(false);
  input.reset();

  hud.show(false);
  hud.setTimewarp(1);
  audio.resetFlight();

  inst.setVisible(false);
  inst.setTarget(null);
  cheat.setVisible(false);

  pwa.keepAwake(false);                     // bateria może odetchnąć
  if (aktualizacjaCzeka) pwa.applyUpdate(); // bezpieczny moment na podmianę wersji

  // Menu zawsze pokazuje świat w wybranym presecie — gracz widzi, co wybrał.
  if (preset && preset.weatherId) weatherId = preset.weatherId;
  weather.setPreset(weatherId);
  renderWeatherPicker();

  menuAirport = getAirport(preset && preset.fromId) || AIRPORTS[0];
  menuAngle = 0.6;

  ui.showMenu(preset);
}

function backToMenu() {
  showMenuScreen(
    config
      ? {
          aircraftId: config.aircraftId,
          fromId: config.fromId,
          toId: config.toId,
          weatherId: config.weatherId,
        }
      : null
  );
}

/** Rozpoczęcie lotu — wywoływane przez przycisk w menu oraz przy powtórce. */
function startFlight(selection) {
  const aircraftSpec = getAircraft(selection.aircraftId);
  const from = getAirport(selection.fromId);
  const to = getAirport(selection.toId);
  if (!aircraftSpec || !from || !to) return;

  weatherId = selection.weatherId || weatherId;
  config = { aircraftId: aircraftSpec.id, fromId: from.id, toId: to.id, weatherId };
  spec = aircraftSpec;
  toAirport = to;

  /* --- dźwięk: odblokowanie kontekstu po geście gracza ---
     startFlight() jest wołane wprost z obsługi kliknięcia „ROZPOCZNIJ LOT"
     (ui.js), więc jest to poprawny gest w rozumieniu polityki autoplay.
     Celowo bez await — nie blokujemy startu lotu. */
  audio.unlock();
  audio.setAircraft(aircraftSpec);
  audio.resetFlight();

  /* --- model 3D --- */
  clearAircraft();
  model = buildAircraftModel(spec);
  scene.add(model.group);
  // Uwaga: setAircraft() przenosi dzieci grupy do podgrupy `vfxBuffet`.
  // model.gearGroup i model.beacon to wciąż te same obiekty — zmienia się
  // tylko ich rodzic, więc animacja podwozia i błysk beacona działają dalej.
  vfx.setAircraft(model.group, spec);
  vfx.reset();

  /* --- model lotu na progu oddalonym od kierunku startu --- */
  // terrainHeightMesh = wysokość powierzchni, którą gracz naprawdę widzi.
  // Gładkie terrainHeight() różni się od siatki nawet o ~21 m — to przez tę
  // rozbieżność samolot potrafił wejść w zbocze albo lewitować nad szczytem.
  flight = new FlightModel(spec, terrainHeightMesh);
  const start = runwayPoint(from, -0.92);
  flight.placeOnRunway(start.x, start.z, terrainHeightMesh(start.x, start.z), from.heading);
  model.group.position.copy(flight.position);
  model.group.quaternion.copy(flight.quaternion);

  gearPos = 1;
  gearTarget = 1;
  model.gearGroup.visible = true;
  model.gearGroup.scale.setScalar(1);

  /* --- świat, kamera, sterowanie --- */
  world.setDestination(to.id);

  /* --- asystent podejścia: próg wybierany automatycznie (bliższy samolotowi) --- */
  approach.setTarget(to);
  approach.setVisible(approachVisible);
  approach.setGatesVisible(approachGates);
  approachStats.samples = 0;
  approachStats.stable = 0;
  approachStats.maxVert = 0;
  approachStats.maxLat = 0;
  approachStats.lastGlide = NaN;

  /* --- pogoda: preset z menu + wiatr losowany deterministycznie dla tego lotu ---
     Ten sam lot = ten sam wiatr, także przy „Powtórz lot". */
  weather.setPreset(weatherId);
  weather.randomWind(hashSeed(`${aircraftSpec.id}|${from.id}|${to.id}|${weatherId}`));

  rig.setTarget(model.group, spec);
  const tower = airportPoint(from, -230, from.runwayWidth / 2 + 330);
  rig.setTowerPosition(new THREE.Vector3(tower.x, from.elevation + 65, tower.z));
  rig.setMode('chase');
  rig.reset();

  input.reset();
  input.setEnabled(true);
  input.showTouchUI(input.isTouch);
  input.setThrottle(0);

  /* --- tryb „aplikacji": pełny ekran, poziom, ekran nie gaśnie ---
     Wolno tu, bo jesteśmy w obrębie gestu gracza (klik „ROZPOCZNIJ LOT").
     Obie funkcje same łapią wyjątki i nigdy nie wywracają startu lotu. */
  pwa.enterFullscreen();
  pwa.keepAwake(true);

  hud.show(true);
  hud.setTimewarp(1);

  inst.setTarget(to);   // kurs podejścia moduł wyliczy sam (i tak nadpisze go approach.js)
  inst.setVisible(true);
  cheat.setAircraft(aircraftSpec);
  cheat.setVisible(true);

  /* --- stan lotu --- */
  gameState = 'flying';
  timewarp = 1;
  flightTime = 0;
  landingDone = false;
  pendingLanding = null;
  phase = 'POSTÓJ';
  prevBrakes = false;
  hints.clear();
  hintTimes.clear();

  hud.message(
    `${from.name} → ${to.name} — HAMULEC POSTOJOWY zaciągnięty, zwolnij go spacją i dodaj ciągu`,
    'info',
    5200
  );
}

function retryFlight() {
  if (config) startFlight(config);
}

/** Kolejny lot: dotychczasowy cel staje się punktem startu. */
function nextFlight() {
  const prevTo = config ? config.toId : AIRPORTS[0].id;
  const next = AIRPORTS.find((a) => a.id !== prevTo) || AIRPORTS[0];
  showMenuScreen({
    aircraftId: config ? config.aircraftId : undefined,
    fromId: prevTo,
    toId: next.id,
    weatherId: config ? config.weatherId : undefined,
  });
}

function pauseGame() {
  if (gameState !== 'flying') return;
  gameState = 'paused';
  input.setEnabled(false);
  ui.showPause(true);
  audio.suspend();       // dłuższa pauza nie musi zużywać baterii
  inst.setVisible(false); // ukrycie zatrzymuje też przeliczanie przyrządów
  cheat.setVisible(false);
}

function resumeGame() {
  if (gameState !== 'paused') return;
  gameState = 'flying';
  ui.showPause(false);
  input.setEnabled(true);
  audio.resume();
  inst.setVisible(true);
  cheat.setVisible(true);
}

/* ================================================================== */
/*  5. AKCJE GRACZA                                                   */
/* ================================================================== */

function toggleGear() {
  if (!flight) return;
  if (flight.gearDown && flight.onGround) {
    hud.message('PODWOZIE ZABLOKOWANE NA ZIEMI', 'warn', 1800);
    return;
  }
  flight.gearDown = !flight.gearDown;
  gearTarget = flight.gearDown ? 1 : 0;
  audio.event(flight.gearDown ? 'gear-down' : 'gear-up');
  hud.message(flight.gearDown ? 'PODWOZIE WYSUWANE' : 'PODWOZIE CHOWANE', 'info', 1800);
}

function cycleFlaps() {
  if (!flight) return;
  flight.flaps = (flight.flaps + 1) % 3;
  audio.event('flaps');
  hud.message(`KLAPY ${flight.flaps}`, 'info', 1500);
}

function cycleTimewarp() {
  if (!flight) return;
  const i = TIMEWARP_STEPS.indexOf(timewarp);
  const next = TIMEWARP_STEPS[(i + 1) % TIMEWARP_STEPS.length];
  if (next > 1 && !timewarpAllowed()) {
    timewarp = 1;
    hud.setTimewarp(1);
    hud.message('PRZYSPIESZENIE CZASU NIEDOSTĘPNE BLISKO ZIEMI I LOTNISKA', 'warn', 2600);
    return;
  }
  timewarp = next;
  hud.setTimewarp(timewarp);
}

/** Przyspieszenie czasu tylko wysoko i z dala od celu. */
function timewarpAllowed() {
  if (!flight || !toAirport || flight.onGround) return false;
  if (flight.altitudeAGL < TIMEWARP_MIN_AGL) return false;
  return distanceToAirport(toAirport, flight.position.x, flight.position.z) >= TIMEWARP_MIN_DIST;
}

/* ---------------- wybór pogody w menu ---------------- */

/*
 * Decyzja: znacznik `#weatherPicker` siedzi w index.html (obok pozostałych
 * pickerów, klasy `.picker.small` i `.card` ze style.css), a kafelki renderuje
 * main.js. Wariant alternatywny — zbudowanie całej sekcji dynamicznie z JS —
 * wymagałby wstrzykiwania nagłówka i kontenera w cudzy panel i pilnowania
 * kolejności względem `#startBtn`. Tak jest prościej i czytelniej, a ui.js
 * (którego nie wolno mi ruszać) o tym elemencie nie wie i go nie nadpisuje.
 */
const weatherPicker = document.getElementById('weatherPicker');

function renderWeatherPicker() {
  if (!weatherPicker) return;
  const list = Array.isArray(WEATHER_PRESET_LIST) ? WEATHER_PRESET_LIST : [];
  weatherPicker.innerHTML = list
    .map(
      (w) =>
        `<button type="button" class="card${w.id === weatherId ? ' sel' : ''}" ` +
        `data-id="${String(w.id).replace(/"/g, '&quot;')}"><b>${String(w.label)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')}</b></button>`
    )
    .join('');
}

if (weatherPicker) {
  weatherPicker.addEventListener('click', (e) => {
    const card = e.target.closest ? e.target.closest('.card') : null;
    if (!card || !weatherPicker.contains(card)) return;
    const id = card.dataset.id;
    if (!id || id === weatherId) return;
    weatherId = id;
    renderWeatherPicker();
    // Podgląd od razu w menu — gracz widzi wybraną porę dnia na orbicie kamery.
    weather.setPreset(weatherId);
  });
}

/* ---------------- wyciszenie dźwięku (przycisk + klawisz M) ---------------- */

const muteBtn = document.getElementById('muteBtn');
const muteIcon = document.getElementById('muteIcon');

function refreshAudioUI() {
  const on = audio.enabled && audio.available !== false;
  if (muteBtn) {
    muteBtn.setAttribute('aria-pressed', String(!audio.enabled));
    muteBtn.style.opacity = audio.enabled ? '1' : '0.45';
  }
  if (muteIcon) muteIcon.textContent = on ? '🔊' : '🔇';
}

function toggleMute() {
  audio.setEnabled(!audio.enabled);
  refreshAudioUI();
  if (gameState === 'flying') {
    hud.message(audio.enabled ? 'DŹWIĘK WŁĄCZONY' : 'DŹWIĘK WYCISZONY', 'info', 1400);
  }
}

if (muteBtn) {
  muteBtn.addEventListener('click', () => {
    // kliknięcie przycisku to gest gracza — dobry moment, by odblokować kontekst
    audio.unlock();
    toggleMute();
  });
}

// input.js nie zna klawiszy M, B ani I (nieznane kody tylko odkłada do zbioru
// `keys` i nic z nimi nie robi), więc nasłuch własny — bez ryzyka kolizji.
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;

  if (e.code === 'KeyM') {
    toggleMute();
    return;
  }

  if (gameState !== 'flying') return;

  if (e.code === 'KeyB') {
    approachGates = !approachGates;
    approach.setGatesVisible(approachGates);
    hud.message(
      approachGates ? 'BRAMKI PODEJŚCIA: WŁĄCZONE' : 'BRAMKI PODEJŚCIA: WYŁĄCZONE',
      'info',
      1800
    );
  } else if (e.code === 'KeyI') {
    approachVisible = !approachVisible;
    approach.setVisible(approachVisible);
    hud.message(
      approachVisible ? 'WSKAŹNIK ILS: WŁĄCZONY' : 'WSKAŹNIK ILS: WYŁĄCZONY',
      'info',
      1800
    );
  }
});

refreshAudioUI();

function handleActions() {
  const a = input.consumeActions();

  if (a.pause) {
    if (gameState === 'flying') pauseGame();
    else if (gameState === 'paused') resumeGame();
  }

  if (gameState !== 'flying' || !flight || flight.crashed) return;

  if (a.gear) toggleGear();
  if (a.flaps) cycleFlaps();
  if (a.view) rig.nextMode();
  if (a.timewarp) cycleTimewarp();
}

/* ================================================================== */
/*  6. PODPOWIEDZI                                                    */
/* ================================================================== */

/** Komunikat pokazywany raz na lot. */
function hintOnce(key, text, type, ms) {
  if (hints.has(key)) return;
  hints.add(key);
  hud.message(text, type, ms);
}

/** Ostrzeżenie powtarzalne, ale nie częściej niż co HINT_COOLDOWN sekund. */
function hintRepeat(key, text, type, ms) {
  const last = hintTimes.get(key) ?? -Infinity;
  if (elapsedReal - last < HINT_COOLDOWN) return;
  hintTimes.set(key, elapsedReal);
  hud.message(text, type, ms);
}

/**
 * Ostrzeżenie o zbliżaniu do terenu (odpowiednik GPWS).
 * Rzutujemy tor lotu na TERRAIN_LOOKAHEAD sekund do przodu i sprawdzamy,
 * czy gdzieś po drodze prześwit nad siatką terenu spada poniżej progu.
 */
function updateTerrainWarning(distToDest) {
  if (!flight || flight.crashed || flight.onGround) return;
  if (flight.speed < 30) return;

  // W konfiguracji do lądowania i blisko celu ostrzeżenie milknie — inaczej
  // krzyczałoby przez całe podejście, tak jak prawdziwy GPWS bez inhibitu.
  if (flight.gearDown && flight.flaps > 0 && distToDest < APPROACH_DIST) return;

  const f = flight.forward;
  const v = flight.speed;
  for (let i = 1; i <= TERRAIN_LOOKAHEAD_STEPS; i++) {
    const t = (TERRAIN_LOOKAHEAD * i) / TERRAIN_LOOKAHEAD_STEPS;
    const x = flight.position.x + f.x * v * t;
    const y = flight.position.y + f.y * v * t;
    const z = flight.position.z + f.z * v * t;
    if (y - terrainHeightMesh(x, z) < TERRAIN_WARN_CLEARANCE) {
      hintRepeat('terrain', 'TEREN — PODCIĄGNIJ', 'bad', 2400);
      return;
    }
  }
}

/**
 * @param {number} distToDest  odległość do lotniska docelowego [m]
 * @param {object|null} appr   stan z approach.js (ten sam obiekt co klatkę)
 */
function updateHints(distToDest, appr) {
  if (!flight || flight.crashed) return;

  updateTerrainWarning(distToDest);

  /* --- podpowiedzi z asystenta podejścia (ILS) --- */
  if (appr && appr.active && appr.distanceToThreshold < 8000) {
    if (!appr.onGlideslope && appr.verticalDeviation > 120) {
      hintRepeat('gs-high', 'ZA WYSOKO NA ŚCIEŻCE — zmniejsz ciąg', 'warn', 2200);
    } else if (!appr.onGlideslope && appr.verticalDeviation < -120) {
      hintRepeat('gs-low', 'ZA NISKO — dodaj ciągu', 'bad', 2200);
    }
    if (!appr.onLocalizer) {
      hintRepeat(
        'loc',
        appr.lateralDeviation > 0 ? 'ZEJDŹ W LEWO DO OSI PASA' : 'ZEJDŹ W PRAWO DO OSI PASA',
        'warn',
        2400
      );
    }
  }

  // Gracz dodał ciągu, a maszyna stoi — prawie na pewno nie wie o postojowym.
  if (flight.parkingBrake && flight.throttle > 0.5 && flight.speed < 1) {
    hintRepeat('parking', 'HAMULEC POSTOJOWY — naciśnij SPACJĘ, aby zwolnić', 'warn', 3200);
  }

  if (flight.onGround && flight.throttle > 0.9 && flight.speed < spec.perf.rotateSpeed) {
    hintOnce(
      'takeoff',
      `ROZBIEG — ściągnij wolant przy ${Math.round(spec.perf.rotateSpeed * MS_TO_KTS)} kt`,
      'info',
      3600
    );
  }

  if (!flight.onGround && flight.verticalSpeed > 1 && flight.gearDown) {
    hintOnce('climb', 'DODATNIE WZNOSZENIE — schowaj podwozie (G)', 'info', 3600);
  }

  if (!flight.onGround && distToDest < APPROACH_DIST) {
    hintOnce(
      'approach',
      `PODEJŚCIE — podwozie (G), klapy (F), prędkość poniżej ${Math.round(
        spec.perf.maxLandingSpeed * MS_TO_KTS
      )} kt`,
      'warn',
      4600
    );
  }

  if (flight.stalled) {
    hintRepeat('stall', 'PRZECIĄGNIĘCIE — dziób w dół i dodaj ciągu', 'bad', 2200);
  }

  if (
    !flight.onGround &&
    !flight.gearDown &&
    flight.altitudeAGL < 300 &&
    flight.verticalSpeed < 0
  ) {
    hintRepeat('gearup', 'PODWOZIE SCHOWANE!', 'bad', 2200);
  }
}

/* ================================================================== */
/*  7. MASZYNA STANÓW LOTU                                            */
/* ================================================================== */

function computePhase(distToDest) {
  if (!flight) return 'POSTÓJ';
  if (flight.crashed) return 'KATASTROFA';

  const atDestination = distToDest < toAirport.flatRadius;

  if (flight.onGround) {
    if (landingDone) return 'ZAKOŃCZONO';
    if (flight.speed < STOPPED_SPEED) return atDestination ? 'ZAKOŃCZONO' : 'POSTÓJ';
    return atDestination ? 'LĄDOWANIE' : 'ROZBIEG';
  }

  if (distToDest < APPROACH_DIST) return 'PODEJŚCIE';
  if (flight.verticalSpeed > 1 && flight.altitudeAGL < 3000) return 'WZNOSZENIE';
  return 'PRZELOT';
}

/* ================================================================== */
/*  8. OCENA LĄDOWANIA                                                */
/* ================================================================== */

function finishWithCrash(reason, extraRows = []) {
  if (flight) flight.crashed = true;
  audio.event('crash');
  pwa.vibrate([90, 60, 160, 60, 240]); // długi, nieprzyjemny wstrząs
  gameState = 'result';
  pendingLanding = null;
  timewarp = 1;
  hud.setTimewarp(1);
  input.setEnabled(false);
  input.showTouchUI(false);
  inst.setVisible(false); // modal wyniku przykrywa ekran — przyrządy milkną
  cheat.setVisible(false);

  ui.showResult({
    success: false,
    title: 'KATASTROFA',
    grade: 'F',
    rows: [{ label: 'Powód', value: reason, bad: true }, ...extraRows],
  });
}

function finishWithFailure(title, reason, extraRows = []) {
  gameState = 'result';
  pendingLanding = null;
  timewarp = 1;
  hud.setTimewarp(1);
  input.setEnabled(false);
  input.showTouchUI(false);
  inst.setVisible(false);

  ui.showResult({
    success: false,
    title,
    grade: 'D',
    rows: [{ label: 'Powód', value: reason, bad: true }, ...extraRows],
  });
}

/** Reakcja na moment przyziemienia — decyduje, czy to lądowanie, czy wypadek. */
function handleTouchdown() {
  const td = flight.lastTouchdown;
  if (!td) return;

  const vs = Math.abs(td.verticalSpeed);
  const perf = spec.perf;

  // wstrząs kamery proporcjonalny do twardości przyziemienia
  rig.shake(clamp(vs / Math.max(1, perf.maxLandingVs), 0.15, 3) * 1.4);

  // ta sama skala twardości zasila dźwięk, dym spod opon i wibrację telefonu
  // (0 = muśnięcie, 1 = na granicy wytrzymałości podwozia)
  const hardness = clamp(vs / Math.max(1, perf.maxLandingVs), 0, 1);
  audio.touchdown(hardness);
  vfx.touchdown(hardness, td.position);
  pwa.haptics.touchdown(hardness);

  const px = td.position.x;
  const pz = td.position.z;
  const distDest = distanceToAirport(toAirport, px, pz);
  const onAirport = distDest < toAirport.flatRadius;

  const impactRows = [
    { label: 'Prędkość opadania', value: `${Math.round(vs * MS_TO_FPM)} ft/min`, bad: true },
    { label: 'Prędkość', value: `${Math.round(td.speed * MS_TO_KTS)} kt` },
    { label: 'Czas lotu', value: formatTime(flightTime) },
  ];

  /* --- najpierw: czy samolot w ogóle przeżył zetknięcie z ziemią --- */
  if (!td.gearDown) {
    finishWithCrash('Przyziemienie ze schowanym podwoziem', impactRows);
    return;
  }

  if (vs > perf.maxLandingVs * 1.8) {
    finishWithCrash('Zbyt twarde przyziemienie — podwozie nie wytrzymało', [
      ...impactRows,
      { label: 'Dopuszczalna prędkość opadania', value: `${Math.round(perf.maxLandingVs * MS_TO_FPM)} ft/min` },
    ]);
    return;
  }

  if (!onAirport) {
    /* --- poza lotniskiem docelowym --- */
    const other = AIRPORTS.find(
      (ap) => ap.id !== toAirport.id && distanceToAirport(ap, px, pz) < ap.flatRadius
    );

    if (other) {
      finishWithFailure('NIE TO LOTNISKO', `Przyziemienie na ${other.name}, celem było ${toAirport.name}`, [
        { label: 'Prędkość opadania', value: `${Math.round(vs * MS_TO_FPM)} ft/min` },
        { label: 'Czas lotu', value: formatTime(flightTime) },
      ]);
      return;
    }

    if (td.speed > TERRAIN_CRASH_SPEED) {
      finishWithCrash('Zderzenie z terenem poza lotniskiem', impactRows);
      return;
    }

    finishWithFailure('PRZYMUSOWE LĄDOWANIE', 'Samolot usiadł w terenie, z dala od lotniska', [
      { label: 'Prędkość opadania', value: `${Math.round(vs * MS_TO_FPM)} ft/min` },
      { label: 'Czas lotu', value: formatTime(flightTime) },
    ]);
    return;
  }

  /* --- lądowanie na lotnisku docelowym --- */
  const frame = runwayFrame(toAirport, px, pz);
  const onRunway =
    Math.abs(frame.lateral) < toAirport.runwayWidth / 2 + 10 &&
    Math.abs(frame.along) < toAirport.runwayLength / 2;

  // pas można przyjąć z obu stron — bierzemy mniejsze odchylenie kursu
  const devDirect = angleDiff(td.headingDeg, toAirport.heading);
  const devReverse = angleDiff(td.headingDeg, toAirport.heading + 180);
  const headingDev = Math.abs(devDirect) <= Math.abs(devReverse) ? devDirect : devReverse;

  pendingLanding = {
    vs,
    speed: td.speed,
    bankDeg: (td.bank * 180) / Math.PI,
    lateral: frame.lateral,
    headingDev,
    onRunway,
    touchX: px,
    touchZ: pz,
  };

  if (vs > perf.maxLandingVs) hud.message('TWARDE PRZYZIEMIENIE', 'warn', 2400);
  else hud.message('PRZYZIEMIENIE — hamuj (spacja)', 'info', 2600);
}

/**
 * Zderzenie z terenem zgłoszone przez fizykę (`flight.lastCrash`).
 * Dotyczy sytuacji, w których samolot NIE przyziemił, tylko uderzył:
 * wleciał w zbocze, zahaczył końcówką skrzydła, wbił się dziobem.
 */
function handleTerrainCrash() {
  const c = flight.lastCrash;
  if (!c) {
    finishWithCrash('Zderzenie z terenem');
    return;
  }

  const px = c.position.x;
  const pz = c.position.z;
  const onAirport = distanceToAirport(toAirport, px, pz) < toAirport.flatRadius;

  // Poza lotniskiem na w miarę płaskim terenie gracz dostaje czytelniejszy powód.
  let reason = c.reason;
  if (!onAirport && c.slope <= 6 && c.point && c.point.startsWith('podwozie')) {
    reason = 'Zderzenie z ziemią poza lotniskiem';
  }

  const rows = [
    { label: 'Miejsce uderzenia', value: c.point },
    { label: 'Prędkość', value: `${Math.round(c.speed * MS_TO_KTS)} kt`, bad: true },
    { label: 'Nachylenie terenu', value: `${c.slope.toFixed(0)}°` },
    { label: 'Czas lotu', value: formatTime(flightTime) },
  ];

  rig.shake(2.2);
  finishWithCrash(reason, rows);
}

/** Dobieg zakończony — wystawiamy ocenę. */
function finishLanding() {
  const L = pendingLanding;
  const perf = spec.perf;
  const rollout = Math.hypot(flight.position.x - L.touchX, flight.position.z - L.touchZ);

  let score = 100;
  const rows = [];

  const vsFpm = Math.round(L.vs * MS_TO_FPM);
  const vsBad = L.vs > perf.maxLandingVs;
  if (L.vs > perf.maxLandingVs) score -= 30;
  else if (L.vs > 2) score -= 10;
  rows.push({ label: 'Prędkość opadania', value: `${vsFpm} ft/min`, bad: vsBad });

  const spdKts = Math.round(L.speed * MS_TO_KTS);
  const spdBad = L.speed > perf.maxLandingSpeed;
  if (spdBad) score -= 20;
  rows.push({ label: 'Prędkość przyziemienia', value: `${spdKts} kt`, bad: spdBad });

  const latAbs = Math.abs(L.lateral);
  if (!L.onRunway) score -= 35;
  else if (latAbs > toAirport.runwayWidth / 2) score -= 12;
  else if (latAbs > 10) score -= 6;
  rows.push({
    label: 'Odchylenie od osi pasa',
    value: `${Math.round(latAbs)} m${L.onRunway ? '' : ' (poza pasem)'}`,
    bad: !L.onRunway,
  });

  const devAbs = Math.abs(L.headingDev);
  const devBad = devAbs > 15;
  if (devBad) score -= 20;
  else if (devAbs > 5) score -= 8;
  rows.push({ label: 'Odchylenie kursu', value: `${devAbs.toFixed(0)}°`, bad: devBad });

  const bankAbs = Math.abs(L.bankDeg);
  if (bankAbs > 10) {
    score -= 12;
    rows.push({ label: 'Przechył przy przyziemieniu', value: `${bankAbs.toFixed(0)}°`, bad: true });
  }

  rows.push({ label: 'Zużyta długość pasa', value: `${Math.round(rollout)} m` });

  /* --- jak stabilne było podejście (dane z approach.js) --- */
  if (approachStats.samples > 0) {
    const stablePct = Math.round((approachStats.stable / approachStats.samples) * 100);
    const stableBad = stablePct < 50;
    if (stableBad) score -= 10;
    rows.push({ label: 'Podejście w tolerancji ILS', value: `${stablePct}%`, bad: stableBad });
    rows.push({
      label: 'Największe odchylenie od ścieżki',
      value: `${Math.round(approachStats.maxVert)} m`,
    });
  }

  /* --- z czym gracz walczył: wiatr boczny na progu (10 m nad pasem) --- */
  const cwLand = weather.getCrosswindFor(toAirport.heading, 10);
  const cwKts = Math.abs(cwLand.crosswind * MS_TO_KTS);
  if (cwKts >= 1) {
    rows.push({
      label: 'Wiatr boczny przy lądowaniu',
      value: `${cwKts.toFixed(0)} kt z ${cwLand.crosswind >= 0 ? 'prawej' : 'lewej'}`,
    });
  }

  rows.push({ label: 'Czas lotu', value: formatTime(flightTime) });

  const perfect = !vsBad && !spdBad && !devBad && L.onRunway && bankAbs <= 10;
  let grade = 'D';
  if (score >= 90 && perfect && L.vs < 2) grade = 'A';
  else if (score >= 80) grade = 'B';
  else if (score >= 60) grade = 'C';

  landingDone = true;
  pendingLanding = null;
  gameState = 'result';
  timewarp = 1;
  hud.setTimewarp(1);
  input.setEnabled(false);
  input.showTouchUI(false);
  inst.setVisible(false);

  ui.showResult({
    success: true,
    title: `LĄDOWANIE — ${toAirport.name}`,
    grade,
    rows,
  });
}

/* ================================================================== */
/*  9. AKTUALIZACJE WIZUALNE                                          */
/* ================================================================== */

/** Animacja chowania / wysuwania podwozia (skala + widoczność). */
function updateGearAnimation(dt) {
  if (!model) return;
  if (gearPos === gearTarget) return;

  const step = dt / GEAR_ANIM_TIME;
  gearPos = gearPos < gearTarget ? Math.min(gearTarget, gearPos + step) : Math.max(gearTarget, gearPos - step);

  const g = model.gearGroup;
  g.visible = gearPos > 0.02;
  g.scale.setScalar(Math.max(0.001, gearPos)); // nigdy 0 — zerowa skala psuje macierze
}

/** Błysk lampy przeciwkolizyjnej. */
function updateBeacon() {
  if (!model || !model.beacon) return;
  model.beacon.visible = elapsedReal % BEACON_PERIOD < BEACON_ON;
}

/** Kamera menu: powolna orbita wokół lotniska startowego. */
function updateMenuCamera(dt) {
  menuAngle += MENU_ORBIT_SPEED * dt;
  const ap = menuAirport;
  camera.position.set(
    ap.x + Math.sin(menuAngle) * MENU_ORBIT_RADIUS,
    ap.elevation + MENU_ORBIT_HEIGHT,
    ap.z + Math.cos(menuAngle) * MENU_ORBIT_RADIUS
  );
  camera.lookAt(ap.x, ap.elevation + 40, ap.z);
  if (camera.fov !== 60) {
    camera.fov = 60;
    camera.updateProjectionMatrix();
  }
}

/* ================================================================== */
/*  10. PĘTLA GRY                                                     */
/* ================================================================== */

let lastFrame = performance.now();

document.addEventListener('visibilitychange', () => {
  // powrót z karty w tle: zerujemy licznik, żeby nie powstała gigantyczna klatka
  if (!document.hidden) lastFrame = performance.now();
});

/*
 * KOLEJNOŚĆ W KLATCE — jest krytyczna, nie zmieniać bez przeczytania powodów.
 *
 *   1. input.update          — świeże wychylenia sterów
 *   2. handleActions         — akcje dyskretne (pauza, podwozie, klapy, kamera)
 *   3. fizyka w podkrokach   + WIATR dokładany w każdym podkroku
 *   4. synchronizacja modelu 3D z pozycją z fizyki
 *   5. animacja podwozia, błysk beacona
 *   6. kamera (rig.update / orbita menu) + płaszczyzna bliska per tryb
 *   7. audio.update          — PO (6), bo czyta rig.modeId; karmione dtReal
 *   8. vfx.update            — PO (4) i (6): czyta macierz świata samolotu
 *                              i obraca wstęgi do AKTUALNEJ pozycji kamery
 *   9. world.update          — strumieniowanie roślinności wokół kamery z (6)
 *  10. weather.update        — PO (9): world ustawia pozycję kopuły nieba
 *                              i krycie wody, pogoda jest właścicielem barw
 *  11. vfx.setNight          — PO (10), bo czyta weather.nightFactor
 *  12. approach.update       — PO (4); zwracany stan zasila (13), (14) i (15)
 *  13. logika lotu + podpowiedzi (korzystają ze stanu podejścia)
 *  14. hud.update
 *  15. inst.update           — PO (14), zgodnie z kontraktem instruments.js
 *  16. renderer.render
 */
function frame(now) {
  requestAnimationFrame(frame);

  const dtReal = clamp((now - lastFrame) / 1000, 0, MAX_FRAME_DT);
  lastFrame = now;
  elapsedReal += dtReal;

  input.update(dtReal);
  handleActions();

  const simulating = gameState === 'flying' && !!flight && !flight.crashed;
  const dtSim = simulating ? dtReal * timewarp : 0;

  /* --- fizyka w podkrokach: przy ×4 całkowanie nadal jest stabilne --- */
  if (simulating && dtSim > 0) {
    const steps = Math.max(1, Math.ceil(dtSim / MAX_PHYSICS_STEP));
    const step = dtSim / steps;
    for (let i = 0; i < steps; i++) {
      const res = flight.update(step, input.controls);
      flightTime += step;

      /* WIATR: znoszenie przez masę powietrza. physics.js liczy ruch WZGLĘDEM
         powietrza i nic o wietrze nie wie, więc wystarczy dosunąć samolot razem
         z nim. Robimy to w podkroku, żeby znoszenie było całkowane tak samo
         dokładnie jak reszta ruchu. Na ziemi koła trzymają nawierzchnię —
         wtedy wiatru nie dokładamy.
         Uwaga: getWindAt() zwraca WSPÓŁDZIELONY obiekt, więc czytamy pola
         natychmiast i nie przechowujemy referencji. */
      if (!flight.onGround) {
        const w = weather.getWindAt(flight.altitudeAGL);
        flight.position.x += w.x * step;
        flight.position.z += w.z * step;
      }

      if (res && res.touchedDown) {
        handleTouchdown();
        break;
      }
      if (flight.crashed) {
        handleTerrainCrash();
        break;
      }
    }
  }

  /* --- synchronizacja modelu 3D --- */
  if (flight && model) {
    model.group.position.copy(flight.position);
    model.group.quaternion.copy(flight.quaternion);
  }

  updateGearAnimation(dtReal);
  updateBeacon();

  /* --- kamera --- */
  if (gameState === 'menu' || !flight) {
    updateMenuCamera(dtReal);
    applyNearPlane('menu');
  } else {
    rig.update(dtReal, flight);
    applyNearPlane(rig.modeId);
  }

  /* --- dźwięk: PO rig.update, bo czytamy rig.modeId (kokpit = inny miks) ---
     karmimy dtReal, nie dtSim — dźwięk płynie w czasie rzeczywistym,
     a przyspieszenie czasu przekazujemy osobnym polem `timewarp`. */
  audio.update(dtReal, gameState === 'menu' ? null : flight, {
    paused: gameState !== 'flying',
    timewarp,
    cameraMode: rig.modeId,
    distToRunwayThreshold:
      toAirport && flight
        ? Math.hypot(toAirport.x - flight.position.x, toAirport.z - flight.position.z)
        : Infinity,
  });

  /* --- efekty wizualne: PO synchronizacji pozycji modelu (moduł czyta macierz
     świata samolotu) i PO rig.update (wstęgi obracane do aktualnej kamery).
     dtReal, bo efekty mają płynąć w tempie obrazu; w pauzie zamarzają. --- */
  vfx.update(gameState === 'paused' ? 0 : dtReal, flight, camera);
  // Zabudowa doczytuje się wokół KAMERY, nie wokół samolotu — w widoku
  // z wieży czy z orbity gracz patrzy gdzie indziej, niż leci.
  urban.update(gameState === 'paused' ? 0 : dtReal, camera.position);

  /* --- świat: w pauzie stoi, poza lotem płynie zwykłym tempem --- */
  const dtWorld = gameState === 'flying' ? dtSim : gameState === 'paused' ? 0 : dtReal;
  elapsedSim += dtWorld;
  world.update(dtWorld, flight ? flight.position : null, camera, elapsedSim);

  /* --- pogoda: MUSI iść PO world.update. world.update ustawia pozycję kopuły
     nieba (pogoda dokłada do niej gwiazdy) oraz co klatkę przepisuje krycie
     wody i macierze chmur; pogoda jest właścicielem ich BARW. --- */
  weather.update(dtWorld, camera, flight, elapsedSim);

  // Reflektory lądowania i halo świateł zapalają się po zmierzchu.
  // Wywołanie jest tanie (przypisanie flagi), więc może być co klatkę.
  vfx.setNight(weather.nightFactor > 0.5);
  urban.setNight(weather.nightFactor > 0.5);

  /* --- stan gry i HUD --- */
  if (flight) {
    const dx = toAirport.x - flight.position.x;
    const dz = toAirport.z - flight.position.z;
    const distToDest = Math.hypot(dx, dz);

    /* Asystent podejścia. Czasem RZECZYWISTYM (dtReal) — animacje belek ILS
       mają płynąć normalnie także przy przyspieszeniu czasu.
       update() zwraca TEN SAM obiekt co klatkę: odczytujemy od razu. */
    const appr = approach.update(dtReal, gameState === 'flying' ? flight : null);

    if (appr && appr.active) {
      approachStats.samples++;
      if (appr.onLocalizer && appr.onGlideslope) approachStats.stable++;
      if (appr.distanceToThreshold < 8000) {
        const av = Math.abs(appr.verticalDeviation);
        const al = Math.abs(appr.lateralDeviation);
        if (av > approachStats.maxVert) approachStats.maxVert = av;
        if (al > approachStats.maxLat) approachStats.maxLat = al;
        approachStats.lastGlide = appr.glideAngle;
      }
    }

    if (gameState === 'flying') {
      // dobieg: lądowanie liczy się dopiero po wyhamowaniu
      if (pendingLanding) {
        if (!flight.onGround && flight.altitudeAGL > 15) {
          pendingLanding = null;
          hud.message('ODEJŚCIE NA DRUGI KRĄG', 'warn', 2600);
        } else if (flight.onGround && flight.speed < STOPPED_SPEED) {
          finishLanding();
        }
      }

      // automatyczne wyłączenie przyspieszenia czasu blisko ziemi / celu
      if (timewarp > 1 && !timewarpAllowed()) {
        timewarp = 1;
        hud.setTimewarp(1);
        hud.message('CZAS WRACA DO NORMALNEGO TEMPA', 'info', 2000);
      }

      // zbocze hamulców — krótki klik siłownika (warstwa ciągła gra niezależnie)
      if (flight.brakes && !prevBrakes) audio.event('brake-on');
      prevBrakes = flight.brakes;

      updateHints(distToDest, appr);
    }

    phase = computePhase(distToDest);

    hudData.speedKts = flight.speed * MS_TO_KTS;
    hudData.altFt = flight.position.y * M_TO_FT;
    hudData.altAglFt = flight.altitudeAGL * M_TO_FT;
    hudData.vsFpm = flight.verticalSpeed * MS_TO_FPM;
    hudData.stallSpeedKts = flight.stallSpeedEffective * MS_TO_KTS;
    hudData.throttle = flight.throttle;
    hudData.headingDeg = flight.headingDeg;
    hudData.phase = phase;
    hudData.cameraMode = rig.modeName;
    hudData.gearDown = flight.gearDown;
    hudData.flaps = flight.flaps;
    hudData.stalled = flight.stalled;
    hudData.brakes = flight.brakes;
    hudData.parkingBrake = flight.parkingBrake;
    hudData.onGround = flight.onGround;
    hudData.destId = toAirport.id;
    hudData.destName = toAirport.name;
    hudData.distNm = distToDest / M_PER_NM;
    hudData.bearingDeg = vectorToHeading(dx, dz);
    hudData.planeX = flight.position.x;
    hudData.planeZ = flight.position.z;

    /* --- wiatr względem kursu samolotu (getWindAt / getCrosswindFor zwracają
       WSPÓŁDZIELONE obiekty — czytamy pola od razu, bez trzymania referencji) --- */
    const windNow = weather.getWindAt(flight.altitudeAGL);
    const windKts = windNow.speed * MS_TO_KTS;
    const cw = weather.getCrosswindFor(flight.headingDeg, flight.altitudeAGL);
    hudData.windDirDeg = weather.windDirectionDeg;
    hudData.windKts = windKts;
    hudData.headwindKts = cw.headwind * MS_TO_KTS;
    hudData.crosswindKts = cw.crosswind * MS_TO_KTS;
    hudData.visibilityM = weather.visibility;
    hudData.weatherLabel = weather.presetLabel;
    hudData.nightFactor = weather.nightFactor;

    hud.update(hudData);

    /* --- przyrządy: PO hud.update. dtWorld, a nie dtReal — w pauzie wynosi 0,
       więc wskazania zamierają, a przy ×2/×4 wygładzanie nadąża za fizyką.
       `approachState` sprawia, że HSI i wskaźnik ILS pokazują TEN SAM próg. --- */
    instInfo.destName = toAirport.name;
    instInfo.distanceM = distToDest;
    instInfo.bearingDeg = hudData.bearingDeg;
    instInfo.windDirDeg = weather.windDirectionDeg;
    instInfo.windSpeedMs = weather.windSpeedMs;
    // Kurs progu jest ustawiany już w approach.setTarget(), więc obiekt jest
    // użyteczny także przed wejściem w stożek podejścia (`active === false`).
    instInfo.approachState = appr || null;
    inst.update(dtWorld, flight, instInfo);
  }

  renderer.render(scene, camera);
}

/* ================================================================== */
/*  11. START                                                         */
/* ================================================================== */

showMenuScreen(null);
requestAnimationFrame(frame);

/**
 * Uchwyt diagnostyczny — pozwala podejrzeć stan symulacji z konsoli
 * przeglądarki (np. podczas testów automatycznych).
 */
window.skyRoutes = {
  get flight() {
    return flight;
  },
  get phase() {
    return phase;
  },
  get state() {
    return gameState;
  },
  setThrottle: (v) => input.setThrottle(v),
  audio,
  weather,
  approach,
  vfx,
  urban,
  inst,
  pwa,
};
