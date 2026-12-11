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

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isTouchDevice, // na telefonach wygładzanie kosztuje zbyt dużo
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 1, 70000);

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

const world = createWorld(scene);

/* ================================================================== */
/*  2. MODUŁY GRY                                                     */
/* ================================================================== */

const input = createInput();
const rig = createCameraRig(camera);
const hud = createHUD();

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
};

/* ================================================================== */
/*  4. EKRANY                                                         */
/* ================================================================== */

function clearAircraft() {
  if (!model) return;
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

  input.setEnabled(false);
  input.showTouchUI(false);
  input.reset();

  hud.show(false);
  hud.setTimewarp(1);

  menuAirport = getAirport(preset && preset.fromId) || AIRPORTS[0];
  menuAngle = 0.6;

  ui.showMenu(preset);
}

function backToMenu() {
  showMenuScreen(config ? { aircraftId: config.aircraftId, fromId: config.fromId, toId: config.toId } : null);
}

/** Rozpoczęcie lotu — wywoływane przez przycisk w menu oraz przy powtórce. */
function startFlight(selection) {
  const aircraftSpec = getAircraft(selection.aircraftId);
  const from = getAirport(selection.fromId);
  const to = getAirport(selection.toId);
  if (!aircraftSpec || !from || !to) return;

  config = { aircraftId: aircraftSpec.id, fromId: from.id, toId: to.id };
  spec = aircraftSpec;
  toAirport = to;

  /* --- model 3D --- */
  clearAircraft();
  model = buildAircraftModel(spec);
  scene.add(model.group);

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

  rig.setTarget(model.group, spec);
  const tower = airportPoint(from, -230, from.runwayWidth / 2 + 330);
  rig.setTowerPosition(new THREE.Vector3(tower.x, from.elevation + 65, tower.z));
  rig.setMode('chase');
  rig.reset();

  input.reset();
  input.setEnabled(true);
  input.showTouchUI(input.isTouch);
  input.setThrottle(0);

  hud.show(true);
  hud.setTimewarp(1);

  /* --- stan lotu --- */
  gameState = 'flying';
  timewarp = 1;
  flightTime = 0;
  landingDone = false;
  pendingLanding = null;
  phase = 'POSTÓJ';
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
  });
}

function pauseGame() {
  if (gameState !== 'flying') return;
  gameState = 'paused';
  input.setEnabled(false);
  ui.showPause(true);
}

function resumeGame() {
  if (gameState !== 'paused') return;
  gameState = 'flying';
  ui.showPause(false);
  input.setEnabled(true);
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
  hud.message(flight.gearDown ? 'PODWOZIE WYSUWANE' : 'PODWOZIE CHOWANE', 'info', 1800);
}

function cycleFlaps() {
  if (!flight) return;
  flight.flaps = (flight.flaps + 1) % 3;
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

function updateHints(distToDest) {
  if (!flight || flight.crashed) return;

  updateTerrainWarning(distToDest);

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
  gameState = 'result';
  pendingLanding = null;
  timewarp = 1;
  hud.setTimewarp(1);
  input.setEnabled(false);
  input.showTouchUI(false);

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
  if (gameState === 'menu' || !flight) updateMenuCamera(dtReal);
  else rig.update(dtReal, flight);

  /* --- świat: w pauzie stoi, poza lotem płynie zwykłym tempem --- */
  const dtWorld = gameState === 'flying' ? dtSim : gameState === 'paused' ? 0 : dtReal;
  elapsedSim += dtWorld;
  world.update(dtWorld, flight ? flight.position : null, camera, elapsedSim);

  /* --- stan gry i HUD --- */
  if (flight) {
    const dx = toAirport.x - flight.position.x;
    const dz = toAirport.z - flight.position.z;
    const distToDest = Math.hypot(dx, dz);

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

      updateHints(distToDest);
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

    hud.update(hudData);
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
};
