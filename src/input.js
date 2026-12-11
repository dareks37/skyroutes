/**
 * input.js — wejście gracza: klawiatura + sterowanie dotykowe.
 *
 * Moduł nie ma żadnych zależności zewnętrznych. Udostępnia obiekt `controls`,
 * który jest odczytywany co klatkę przez model lotu:
 *   { pitch: -1..1, roll: -1..1, yaw: -1..1, throttle: 0..1, brakes: boolean }
 *
 * Konwencja znaków (oczekiwana przez physics.js):
 *   pitch = +1  -> dziób w górę   (klawisz S / strzałka w dół)
 *   roll  = +1  -> przechył w prawo (klawisz D / strzałka w prawo)
 *   yaw   = +1  -> ogon w prawo   (klawisz E)
 */

/* ------------------------------------------------------------------ */
/*  Stałe strojeniowe                                                   */
/* ------------------------------------------------------------------ */

const AXIS_ATTACK = 3.5;   // szybkość narastania osi przy wciśniętym klawiszu [1/s]
const AXIS_RELEASE = 4.5;  // szybkość powrotu do zera po puszczeniu [1/s]
const THROTTLE_RATE = 0.45; // zmiana ciągu klawiszem Shift/Ctrl [1/s]

const STICK_RADIUS = 44;   // promień wychylenia drążka dotykowego [px]
const STICK_DEADZONE = 0.08; // martwa strefa drążka (8%)

const MAX_DT = 0.1;        // zabezpieczenie przed skokiem po przełączeniu karty

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                          */
/* ------------------------------------------------------------------ */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Wygładzone dojście osi do wartości docelowej. */
function approach(current, target, dt) {
  if (target === 0) {
    const step = AXIS_RELEASE * dt;
    if (current > 0) return Math.max(0, current - step);
    if (current < 0) return Math.min(0, current + step);
    return 0;
  }
  const step = AXIS_ATTACK * dt;
  if (current < target) return Math.min(target, current + step);
  if (current > target) return Math.max(target, current - step);
  return target;
}

/** Wybiera „silniejsze" źródło osi — dzięki temu dotyk i klawiatura nie walczą ze sobą. */
function strongest(a, b) {
  return Math.abs(a) >= Math.abs(b) ? a : b;
}

/** Czy fokus jest w polu tekstowym (wtedy nie przechwytujemy klawiszy). */
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/* ------------------------------------------------------------------ */
/*  Fabryka                                                             */
/* ------------------------------------------------------------------ */

// Singleton — chroni przed podwójnym podpięciem nasłuchów (np. przy HMR Vite).
let instance = null;

export function createInput() {
  if (instance) return instance;

  const doc = typeof document !== 'undefined' ? document : null;
  const win = typeof window !== 'undefined' ? window : null;

  const isTouch =
    !!win && (('ontouchstart' in win) || (win.navigator && win.navigator.maxTouchPoints > 0));

  /* --------------------------- stan --------------------------- */

  let enabled = true;

  // osie z klawiatury (wygładzane) i ich cele
  let kbPitch = 0;
  let kbRoll = 0;
  let kbYaw = 0;

  // osie z dotyku (ustawiane wprost)
  let tPitch = 0;
  let tRoll = 0;
  let tYaw = 0;

  let throttle = 0;
  let kbBrake = false;
  let tBrake = false;

  const keys = new Set(); // aktualnie wciśnięte kody klawiszy

  const actions = { gear: false, flaps: false, view: false, pause: false, timewarp: false };

  const controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, brakes: false };

  /* --------------------------- DOM --------------------------- */

  const el = (id) => (doc ? doc.getElementById(id) : null);

  const touchRoot = el('touch');
  const stickEl = el('stick');
  const knobEl = el('stickKnob');
  const throttleEl = el('throttle');
  const throttleFillEl = el('throttleFill');
  const btnsEl = el('touchBtns');

  let lastFillPct = -1;

  function paintThrottle() {
    if (!throttleFillEl) return;
    const pct = Math.round(throttle * 1000) / 10;
    if (pct === lastFillPct) return;
    lastFillPct = pct;
    throttleFillEl.style.height = pct + '%';
  }

  function moveKnob(px, py) {
    if (!knobEl) return;
    knobEl.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
  }

  /* ----------------------- klawiatura ------------------------ */

  /** Normalizuje zdarzenie do stabilnego identyfikatora klawisza. */
  function keyId(e) {
    const c = e.code;
    if (c) return c;
    // awaryjnie (stare przeglądarki / zdarzenia syntetyczne)
    const k = (e.key || '').toLowerCase();
    if (k.length === 1 && k >= 'a' && k <= 'z') return 'Key' + k.toUpperCase();
    if (k.length === 1 && k >= '0' && k <= '9') return 'Digit' + k;
    return e.key || '';
  }

  /** Cyfra ustawiająca ciąg skokowo, albo null. */
  function throttleStepFor(id) {
    if (id === 'Digit0' || id === 'Numpad0') return 0;
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(id);
    if (m) return Number(m[1]) / 10;
    if (id === 'Equal' || id === 'NumpadAdd') return 1;
    return null;
  }

  function onKeyDown(e) {
    if (isTypingTarget(e.target)) return;

    const id = keyId(e);

    // Pauza działa zawsze — także gdy sterowanie jest wyłączone.
    if (id === 'Escape' || id === 'KeyP') {
      if (!e.repeat) actions.pause = true;
      e.preventDefault();
      return;
    }

    if (!enabled) return;

    // Blokada przewijania strony strzałkami i spacją.
    if (id === 'Space' || id.indexOf('Arrow') === 0) e.preventDefault();

    keys.add(id);

    if (id === 'Space') {
      kbBrake = true;
      return;
    }

    if (!e.repeat) {
      // akcje jednorazowe (bez autorepeatu)
      if (id === 'KeyG') actions.gear = true;
      else if (id === 'KeyF') actions.flaps = true;
      else if (id === 'KeyC') actions.view = true;
      else if (id === 'KeyT') actions.timewarp = true;
    }

    const step = throttleStepFor(id);
    if (step !== null) throttle = step;
  }

  function onKeyUp(e) {
    const id = keyId(e);
    keys.delete(id);
    if (id === 'Space') kbBrake = false;
  }

  /** Zwalnia wszystkie klawisze (np. po utracie fokusu okna). */
  function releaseKeys() {
    keys.clear();
    kbBrake = false;
  }

  /* -------------------- dotyk: drążek ------------------------ */

  let stickPointer = null;

  function applyStick(clientX, clientY) {
    if (!stickEl) return;
    const r = stickEl.getBoundingClientRect();
    let nx = (clientX - (r.left + r.width / 2)) / STICK_RADIUS;
    let ny = (clientY - (r.top + r.height / 2)) / STICK_RADIUS;

    // ograniczenie do koła jednostkowego
    const len = Math.hypot(nx, ny);
    if (len > 1) {
      nx /= len;
      ny /= len;
    }

    // martwa strefa liczona promieniowo
    const mag = Math.hypot(nx, ny);
    if (mag < STICK_DEADZONE) {
      nx = 0;
      ny = 0;
    } else {
      const k = (mag - STICK_DEADZONE) / (1 - STICK_DEADZONE) / mag;
      nx *= k;
      ny *= k;
    }

    tRoll = clamp(nx, -1, 1);
    // palec w górę (ny < 0) = wolant od siebie = dziób w dół = pitch ujemny
    tPitch = clamp(ny, -1, 1);

    moveKnob(tRoll * STICK_RADIUS, tPitch * STICK_RADIUS);
  }

  function stickDown(e) {
    if (!enabled || stickPointer !== null) return;
    stickPointer = e.pointerId;
    if (stickEl.setPointerCapture) {
      try { stickEl.setPointerCapture(e.pointerId); } catch (_) { /* ignorujemy */ }
    }
    e.preventDefault();
    applyStick(e.clientX, e.clientY);
  }

  function stickMove(e) {
    if (stickPointer !== e.pointerId) return;
    e.preventDefault();
    applyStick(e.clientX, e.clientY);
  }

  function stickUp(e) {
    if (stickPointer !== e.pointerId) return;
    stickPointer = null;
    tRoll = 0;
    tPitch = 0;
    moveKnob(0, 0);
  }

  /* -------------------- dotyk: ciąg -------------------------- */

  let throttlePointer = null;

  function applyThrottle(clientY) {
    if (!throttleEl) return;
    const r = throttleEl.getBoundingClientRect();
    if (r.height <= 0) return;
    throttle = clamp(1 - (clientY - r.top) / r.height, 0, 1);
    paintThrottle();
  }

  function throttleDown(e) {
    if (!enabled || throttlePointer !== null) return;
    throttlePointer = e.pointerId;
    if (throttleEl.setPointerCapture) {
      try { throttleEl.setPointerCapture(e.pointerId); } catch (_) { /* ignorujemy */ }
    }
    e.preventDefault();
    applyThrottle(e.clientY);
  }

  function throttleMove(e) {
    if (throttlePointer !== e.pointerId) return;
    e.preventDefault();
    applyThrottle(e.clientY);
  }

  function throttleUp(e) {
    if (throttlePointer !== e.pointerId) return;
    throttlePointer = null;
  }

  /* -------------------- dotyk: przyciski --------------------- */

  const heldButtons = new Map(); // pointerId -> { act, node }

  function pressAct(act) {
    if (act === 'yawL') tYaw = -1;
    else if (act === 'yawR') tYaw = 1;
    else if (act === 'brake') tBrake = true;
    else if (act === 'gear') actions.gear = true;
    else if (act === 'flaps') actions.flaps = true;
    else if (act === 'view') actions.view = true;
  }

  function releaseAct(act) {
    if (act === 'yawL' || act === 'yawR') tYaw = 0;
    else if (act === 'brake') tBrake = false;
  }

  function btnDown(e) {
    if (!enabled) return;
    const node = e.currentTarget;
    const act = node.dataset ? node.dataset.act : null;
    if (!act) return;
    e.preventDefault();
    if (node.setPointerCapture) {
      try { node.setPointerCapture(e.pointerId); } catch (_) { /* ignorujemy */ }
    }
    heldButtons.set(e.pointerId, { act, node });
    node.classList.add('on');
    pressAct(act);
  }

  function btnUp(e) {
    const held = heldButtons.get(e.pointerId);
    if (!held) return;
    heldButtons.delete(e.pointerId);
    held.node.classList.remove('on');
    releaseAct(held.act);
  }

  /** Zeruje osie drążka i odstawia gałkę na środek. */
  function resetStick() {
    tRoll = 0;
    tPitch = 0;
    moveKnob(0, 0);
  }

  /** Zwalnia wszystkie aktywne kontrolki dotykowe. */
  function releaseTouch() {
    stickPointer = null;
    throttlePointer = null;
    resetStick();
    heldButtons.forEach((held) => {
      held.node.classList.remove('on');
    });
    heldButtons.clear();
    tYaw = 0;
    tBrake = false;
  }

  /* --------------------- podpięcie nasłuchów ------------------ */
  /* wykonywane dokładnie raz, przy tworzeniu instancji            */

  if (win) {
    win.addEventListener('keydown', onKeyDown, { passive: false });
    win.addEventListener('keyup', onKeyUp);
    win.addEventListener('blur', releaseKeys);
  }

  if (stickEl) {
    stickEl.addEventListener('pointerdown', stickDown, { passive: false });
    stickEl.addEventListener('pointermove', stickMove, { passive: false });
    stickEl.addEventListener('pointerup', stickUp);
    stickEl.addEventListener('pointercancel', stickUp);
    stickEl.addEventListener('lostpointercapture', stickUp);
    stickEl.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  if (throttleEl) {
    throttleEl.addEventListener('pointerdown', throttleDown, { passive: false });
    throttleEl.addEventListener('pointermove', throttleMove, { passive: false });
    throttleEl.addEventListener('pointerup', throttleUp);
    throttleEl.addEventListener('pointercancel', throttleUp);
    throttleEl.addEventListener('lostpointercapture', throttleUp);
    throttleEl.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  if (btnsEl) {
    const nodes = btnsEl.querySelectorAll('button[data-act]');
    nodes.forEach((node) => {
      node.addEventListener('pointerdown', btnDown, { passive: false });
      node.addEventListener('pointerup', btnUp);
      node.addEventListener('pointercancel', btnUp);
      node.addEventListener('lostpointercapture', btnUp);
      node.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  paintThrottle();
  moveKnob(0, 0);

  /* --------------------------- API ---------------------------- */

  function update(dt) {
    const step = clamp(dt || 0, 0, MAX_DT);

    // --- osie klawiatury: płynne narastanie / powrót ---
    let targetPitch = 0;
    if (keys.has('KeyS') || keys.has('ArrowDown')) targetPitch += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) targetPitch -= 1;

    let targetRoll = 0;
    if (keys.has('KeyD') || keys.has('ArrowRight')) targetRoll += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) targetRoll -= 1;

    let targetYaw = 0;
    if (keys.has('KeyE')) targetYaw += 1;
    if (keys.has('KeyQ')) targetYaw -= 1;

    kbPitch = approach(kbPitch, clamp(targetPitch, -1, 1), step);
    kbRoll = approach(kbRoll, clamp(targetRoll, -1, 1), step);
    kbYaw = approach(kbYaw, clamp(targetYaw, -1, 1), step);

    // --- ciąg: narastanie Shift / Ctrl ---
    let thrDelta = 0;
    if (keys.has('ShiftLeft') || keys.has('ShiftRight')) thrDelta += 1;
    if (keys.has('ControlLeft') || keys.has('ControlRight')) thrDelta -= 1;
    if (thrDelta !== 0) throttle = clamp(throttle + thrDelta * THROTTLE_RATE * step, 0, 1);
    paintThrottle();

    // --- złożenie źródeł ---
    controls.pitch = clamp(strongest(kbPitch, tPitch), -1, 1);
    controls.roll = clamp(strongest(kbRoll, tRoll), -1, 1);
    controls.yaw = clamp(strongest(kbYaw, tYaw), -1, 1);
    controls.throttle = clamp(throttle, 0, 1);
    controls.brakes = kbBrake || tBrake;

    if (!enabled) {
      controls.pitch = 0;
      controls.roll = 0;
      controls.yaw = 0;
      controls.brakes = false;
    }
  }

  function consumeActions() {
    const out = {
      gear: actions.gear,
      flaps: actions.flaps,
      view: actions.view,
      pause: actions.pause,
      timewarp: actions.timewarp,
    };
    actions.gear = false;
    actions.flaps = false;
    actions.view = false;
    actions.pause = false;
    actions.timewarp = false;
    return out;
  }

  function reset() {
    kbPitch = kbRoll = kbYaw = 0;
    tYaw = 0;
    tBrake = false;
    releaseKeys();
    releaseTouch();
    controls.pitch = 0;
    controls.roll = 0;
    controls.yaw = 0;
    controls.brakes = false;
    consumeActions();
  }

  function setEnabled(v) {
    const next = !!v;
    if (next === enabled) return;
    enabled = next;
    if (!enabled) {
      // nic nie może „zostać wciśnięte" po wejściu do menu / pauzy
      kbPitch = kbRoll = kbYaw = 0;
      releaseKeys();
      releaseTouch();
      controls.pitch = 0;
      controls.roll = 0;
      controls.yaw = 0;
      controls.brakes = false;
    }
  }

  function showTouchUI(v) {
    if (!touchRoot) return;
    touchRoot.classList.toggle('hidden', !v);
  }

  function setThrottle(v) {
    throttle = clamp(Number(v) || 0, 0, 1);
    controls.throttle = throttle;
    paintThrottle();
  }

  instance = {
    isTouch,
    controls,
    update,
    consumeActions,
    setEnabled,
    showTouchUI,
    setThrottle,
    reset,
    get enabled() {
      return enabled;
    },
  };

  return instance;
}
