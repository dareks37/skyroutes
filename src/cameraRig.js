import * as THREE from 'three';

/**
 * cameraRig.js — zestaw kamer symulatora.
 *
 * Tryby (w kolejności przełączania klawiszem C):
 *   0. ZA SAMOLOTEM — kamera podążająca z tyłu i z góry, z tłumionym przechyłem
 *   1. KOKPIT       — sztywno przypięta do kadłuba
 *   2. Z BOKU       — powolna orbita wokół modelu
 *   3. WIEŻA        — nieruchoma kamera lotniska (poza zasięgiem wraca do trybu 0)
 *
 * Near/far płaszczyzny ustawia main.js — rig ich nie dotyka. Zmienia natomiast
 * FOV (efekt prędkości / teleobiektyw wieży) zawsze z updateProjectionMatrix().
 */

/* ------------------------------------------------------------------ */
/*  Stałe strojeniowe                                                   */
/* ------------------------------------------------------------------ */

const MODES = [
  { id: 'chase', label: 'ZA SAMOLOTEM' },
  { id: 'cockpit', label: 'KOKPIT' },
  { id: 'orbit', label: 'Z BOKU' },
  { id: 'tower', label: 'WIEŻA' },
];

const POS_K = 4;            // stała wygładzania pozycji kamery [1/s]
const LOOK_K = 6;           // stała wygładzania punktu patrzenia [1/s]
const BANK_FOLLOW = 0.35;   // ułamek przechyłu przenoszony na kamerę (0 = brak choroby morskiej)
const LOOK_AHEAD = 25;      // punkt patrzenia przed dziobem [m]

/* --- kamera pościgowa: odległość i wysokość w długościach kadłuba ---
 * Poprzednie 1.7 L dawało kadr, w którym samolot zajmował blisko połowę
 * szerokości ekranu. Przy tak dużym obiekcie na pierwszym planie oko nie ma
 * jak porównać go z ziemią i wszystko spłaszcza się do „szorowania po gruncie".
 * Odsuwamy kamerę i dodatkowo uzależniamy kadr od wysokości nad terenem:
 *   - nisko  -> kamera niżej, bliżej horyzontu (widać przesuwający się teren),
 *   - wysoko -> kamera wyżej i dalej, patrzy bardziej w dół (widać, ile jest pod spodem).
 */
const CHASE_DIST = 2.3;     // odległość za samolotem [długości kadłuba]
const CHASE_DIST_HIGH = 0.3; // ile dochodzi na dużej wysokości
const CHASE_HEIGHT = 0.34;  // wysokość nad samolotem [długości kadłuba]
const CHASE_HEIGHT_LOW = 0.72;  // mnożnik wysokości tuż nad ziemią
const CHASE_HEIGHT_HIGH = 1.55; // mnożnik wysokości na pułapie
const CHASE_AGL_FULL = 2500; // od tej wysokości nad terenem kadr jest „wysoki" [m]

const FOV_BASE = 60;        // FOV w spoczynku (tryb chase)
const FOV_FAST = 72;        // FOV przy prędkości maksymalnej
const FOV_COCKPIT = 70;
const FOV_ORBIT = 55;
const FOV_TOWER_NEAR = 55;  // wieża: szeroki kąt gdy samolot blisko
const FOV_TOWER_FAR = 20;   // wieża: teleobiektyw gdy daleko
const FOV_K = 5;            // wygładzanie FOV [1/s]

const TOWER_RANGE = 12000;  // powyżej tej odległości tryb wieży się poddaje [m]
const ORBIT_SPEED = 0.28;   // prędkość kątowa orbity [rad/s]

const SHAKE_TIME = 0.5;     // czas wygasania drgań [s]
const SHAKE_SCALE = 0.6;    // metry na jednostkę intensywności

const MAX_DT = 0.1;

/* ------------------------------------------------------------------ */
/*  Obiekty robocze (bez alokacji w pętli renderowania)                 */
/* ------------------------------------------------------------------ */

const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _quat = new THREE.Quaternion();
const _quatFallback = new THREE.Quaternion();
const _offset = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _lookDesired = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _acPos = new THREE.Vector3();
const _shake = new THREE.Vector3();

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Wygładzanie wykładnicze niezależne od kroku czasu. */
function smoothFactor(k, dt) {
  return 1 - Math.exp(-k * dt);
}

/* ------------------------------------------------------------------ */
/*  Fabryka                                                             */
/* ------------------------------------------------------------------ */

/**
 * @param {THREE.PerspectiveCamera} camera
 */
export function createCameraRig(camera) {
  let target = null;      // THREE.Group z modelem samolotu
  let spec = null;        // specyfikacja z aircraft.js

  let modeIndex = 0;
  let towerPos = null;    // THREE.Vector3 albo null
  let towerOutOfRange = false;

  let orbitAngle = 0.7;
  let snap = true;        // następna klatka bez wygładzania

  // wewnętrzna, „czysta" pozycja kamery (bez drgań) — żeby shake nie psuł wygładzania
  const pos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();

  let shakeAmp = 0;
  let shakeT = 0;

  let fov = camera ? camera.fov : FOV_BASE;

  /* ---------------------- pomocnicze ------------------------- */

  /** Aktualna pozycja samolotu — preferujemy model lotu, model 3D jako zapas. */
  function aircraftPosition(flight) {
    if (flight && flight.position) return _acPos.copy(flight.position);
    if (target) return _acPos.copy(target.position);
    return _acPos.set(0, 0, 0);
  }

  function aircraftQuaternion(flight) {
    if (flight && flight.quaternion) return flight.quaternion;
    if (target) return target.quaternion;
    return _quatFallback.identity();
  }

  /** Orientacja samolotu z przechyłem przytłumionym do BANK_FOLLOW. */
  function dampedOrientation(flight, out) {
    _euler.setFromQuaternion(aircraftQuaternion(flight), 'YXZ');
    _euler.z *= BANK_FOLLOW;
    return out.setFromEuler(_euler);
  }

  function setFov(value, dt, immediate) {
    if (!camera || !camera.isPerspectiveCamera) return;
    fov = immediate ? value : fov + (value - fov) * smoothFactor(FOV_K, dt);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /* ---------------------- tryby kamery ----------------------- */

  /** Wysokość nad terenem [m] — do strojenia kadru; brak danych = 600 m. */
  function altitudeAGL(flight) {
    const agl = flight ? flight.altitudeAGL : NaN;
    return typeof agl === 'number' && isFinite(agl) ? Math.max(0, agl) : 600;
  }

  /** Tryb „ZA SAMOLOTEM" — używany też jako awaryjny dla wieży poza zasięgiem. */
  function updateChase(dt, flight, immediate) {
    const L = spec.body.length;

    // 0 tuż nad ziemią, 1 na pułapie — steruje wysokością i odległością kamery
    const t = clamp(altitudeAGL(flight) / CHASE_AGL_FULL, 0, 1);
    const dist = L * (CHASE_DIST + CHASE_DIST_HIGH * t);
    const height = L * CHASE_HEIGHT * (CHASE_HEIGHT_LOW + (CHASE_HEIGHT_HIGH - CHASE_HEIGHT_LOW) * t);

    dampedOrientation(flight, _quat);

    // dziób patrzy w -Z, więc kamera siedzi na +Z w układzie samolotu
    _offset.set(0, height, dist).applyQuaternion(_quat);
    _desired.copy(aircraftPosition(flight)).add(_offset);

    pos.lerp(_desired, immediate ? 1 : smoothFactor(POS_K, dt));

    // punkt patrzenia: kawałek przed dziobem
    _fwd.set(0, 0, -1).applyQuaternion(aircraftQuaternion(flight));
    _lookDesired.copy(aircraftPosition(flight)).addScaledVector(_fwd, LOOK_AHEAD);
    lookAt.lerp(_lookDesired, immediate ? 1 : smoothFactor(LOOK_K, dt));

    // lekkie rozszerzenie kadru wraz z prędkością — wrażenie szybkości
    const maxSpeed = (spec.perf && spec.perf.maxSpeed) || 250;
    const f = flight ? clamp(flight.speed / maxSpeed, 0, 1) : 0;
    setFov(FOV_BASE + (FOV_FAST - FOV_BASE) * f, dt, immediate);
  }

  /* --- kamera kokpitu ---
   * Stare 0.55 R / 0.45 noseLen wypadało 2 mm NAD poszyciem ówczesnego
   * stożkowego dzioba — kadłub zasłaniał od 12 % (A380) do 20 % (B737) kadru.
   * Po przebudowie dzioba na ogiwę punkt siedzi WEWNĄTRZ kabiny: nad podłogą
   * (0.42 R) i tuż za owiewką kabiny (0.58 noseLen, owiewka obejmuje
   * 0.30–0.80 noseLen). Poszycie jest wtedy odwrócone tyłem do kamery
   * i odrzucane przez backface culling, więc w kadrze zostaje sam świat.
   * Wartości dobrane tak, by mieściły się w obrysie ogiwy dla wszystkich
   * trzech maszyn — patrz docs/naprawa-modeli.md.
   */
  const COCKPIT_EYE_Y = 0.42;   // [promienie kadłuba] wysokość oczu nad osią
  const COCKPIT_EYE_Z = 0.58;   // [długości dzioba] od czubka w stronę ogona

  function updateCockpit(flight) {
    const B = spec.body;
    const q = aircraftQuaternion(flight);

    _offset
      .set(0, B.radius * COCKPIT_EYE_Y, -B.length / 2 + B.noseLen * COCKPIT_EYE_Z)
      .applyQuaternion(q);
    pos.copy(aircraftPosition(flight)).add(_offset);

    // orientacja 1:1 z samolotem (ustawiana po zapisaniu pozycji kamery)
    camera.quaternion.copy(q);

    _fwd.set(0, 0, -1).applyQuaternion(q);
    lookAt.copy(pos).addScaledVector(_fwd, LOOK_AHEAD);
  }

  function updateOrbit(dt, flight, immediate) {
    const L = spec.body.length;
    const dist = L * 2.2;

    orbitAngle += ORBIT_SPEED * dt;

    aircraftPosition(flight);
    _desired.set(
      _acPos.x + Math.sin(orbitAngle) * dist,
      _acPos.y + L * 0.28,
      _acPos.z + Math.cos(orbitAngle) * dist
    );

    pos.lerp(_desired, immediate ? 1 : smoothFactor(POS_K * 1.6, dt));
    lookAt.lerp(_acPos, immediate ? 1 : smoothFactor(LOOK_K, dt));

    setFov(FOV_ORBIT, dt, immediate);
  }

  function updateTower(dt, flight, immediate) {
    aircraftPosition(flight);
    const d = towerPos ? towerPos.distanceTo(_acPos) : Infinity;

    // brak wieży albo samolot za daleko -> zachowujemy się jak kamera pościgowa
    towerOutOfRange = !towerPos || d > TOWER_RANGE;
    if (towerOutOfRange) {
      updateChase(dt, flight, immediate);
      return;
    }

    pos.copy(towerPos);
    lookAt.lerp(_acPos, immediate ? 1 : smoothFactor(LOOK_K * 1.5, dt));

    // im dalej, tym ciaśniejszy kadr (jak lornetka kontrolera)
    const f = clamp(d / TOWER_RANGE, 0, 1);
    setFov(FOV_TOWER_NEAR + (FOV_TOWER_FAR - FOV_TOWER_NEAR) * f, dt, immediate);
  }

  /* ---------------------- drgania ---------------------------- */

  /** Deterministyczny szum sinusoidalny — brak Math.random w pętli renderowania. */
  function applyShake(dt) {
    if (shakeAmp <= 0) {
      _shake.set(0, 0, 0);
      return;
    }
    shakeT += dt;
    if (shakeT >= SHAKE_TIME) {
      shakeAmp = 0;
      shakeT = 0;
      _shake.set(0, 0, 0);
      return;
    }
    const decay = 1 - shakeT / SHAKE_TIME;
    const a = shakeAmp * decay * decay * SHAKE_SCALE;
    _shake.set(
      Math.sin(shakeT * 61.7) * a,
      Math.sin(shakeT * 47.3 + 1.7) * a,
      Math.sin(shakeT * 73.1 + 2.9) * a * 0.5
    );
  }

  /* ---------------------- API -------------------------------- */

  function setTarget(group, aircraftSpec) {
    target = group || null;
    spec = aircraftSpec || null;
    snap = true;
  }

  function setTowerPosition(v) {
    if (!v) {
      towerPos = null;
      return;
    }
    towerPos = towerPos ? towerPos.copy(v) : new THREE.Vector3().copy(v);
  }

  function nextMode() {
    modeIndex = (modeIndex + 1) % MODES.length;
    snap = true; // twarde cięcie zamiast przelotu przez kadłub
    return MODES[modeIndex].label;
  }

  function setMode(idOrIndex) {
    const i =
      typeof idOrIndex === 'number'
        ? idOrIndex
        : MODES.findIndex((m) => m.id === idOrIndex);
    if (i < 0 || i >= MODES.length) return;
    modeIndex = i;
    snap = true;
  }

  function reset() {
    snap = true;
    shakeAmp = 0;
    shakeT = 0;
    orbitAngle = 0.7;
  }

  function shake(intensity) {
    const v = Math.abs(Number(intensity) || 0);
    if (v <= 0) return;
    // nowe uderzenie nadpisuje tylko wtedy, gdy jest mocniejsze od dogasającego
    if (v >= shakeAmp * (1 - shakeT / SHAKE_TIME)) {
      shakeAmp = v;
      shakeT = 0;
    }
  }

  function update(dt, flight) {
    if (!camera || !spec) return;
    const step = clamp(dt || 0, 0, MAX_DT);
    const immediate = snap || step === 0;

    const mode = MODES[modeIndex].id;
    towerOutOfRange = false;

    if (mode === 'cockpit') {
      updateCockpit(flight);
      setFov(FOV_COCKPIT, step, immediate);
    } else if (mode === 'orbit') {
      updateOrbit(step, flight, immediate);
    } else if (mode === 'tower') {
      updateTower(step, flight, immediate);
    } else {
      updateChase(step, flight, immediate);
    }

    applyShake(step);

    camera.position.copy(pos).add(_shake);
    if (mode !== 'cockpit') camera.lookAt(lookAt);

    snap = false;
  }

  return {
    setTarget,
    setTowerPosition,
    nextMode,
    setMode,
    update,
    reset,
    shake,
    get modeName() {
      const m = MODES[modeIndex];
      if (m.id === 'tower' && towerOutOfRange) return 'WIEŻA (poza zasięgiem)';
      return m.label;
    },
    get modeId() {
      return MODES[modeIndex].id;
    },
  };
}
