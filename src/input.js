/**
 * input.js — wejście gracza: klawiatura + sterowanie dotykowe.
 *
 * Moduł nie ma żadnych zależności zewnętrznych. Udostępnia obiekt `controls`,
 * który jest odczytywany co klatkę przez model lotu:
 *   { pitch: -1..1, roll: -1..1, yaw: -1..1, throttle: 0..1, brakes: boolean,
 *     spoilers: 0..3, reverse: boolean }
 *
 * Konwencja znaków (oczekiwana przez physics.js):
 *   pitch = +1  -> dziób w górę   (klawisz S / strzałka w dół)
 *   roll  = +1  -> przechył w prawo (klawisz D / strzałka w prawo)
 *   yaw   = +1  -> ogon w prawo   (klawisz E)
 *
 * Hamulce aerodynamiczne i rewers są obsługiwane TU, a nie przez
 * `consumeActions()`:
 *   `spoilers` to położenie DŹWIGNI (0-3), a nie zdarzenie — ma przeżyć
 *      pauzę i utratę fokusu, więc nie jest akcją jednorazową;
 *   `reverse` to akcja TRZYMANA, dokładnie jak `brakes`.
 * Dzięki temu `physics.js` czyta oba pola wprost z `controls` i integracja
 * nie wymaga żadnej zmiany w `main.js`.
 *
 * KONTRAKT Z physics.js (ważne!)
 *   physics.js rozpoznaje „drążek w neutrum" testem `Math.abs(ctrl.roll) < 0.05`.
 *   Dlatego ten moduł gwarantuje, że osie sterowe NIGDY nie oddają wartości
 *   z przedziału (0, 0.05) — po zwolnieniu klawisza oś dochodzi do DOKŁADNIE 0
 *   (patrz AXIS_SNAP i CONTROL_DEADZONE). Bez tego resztkowe wychylenie rzędu
 *   0,02-0,04 w nieskończoność obracałoby samolot, a tłumienie przechyłu po
 *   stronie fizyki nigdy by się nie załączyło.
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

// Poniżej tej wartości oś wracająca do neutrum jest przyciągana do DOKŁADNIE zera.
const AXIS_SNAP = 0.02;
// Martwa strefa wyjściowa: `controls` nigdy nie odda mikroskopijnego wychylenia.
// Musi być >= progu neutrum z physics.js (0,05), inaczej resztka osi obraca
// samolot, a fizyka uznaje ją za „pilot trzyma drążek" i nie tłumi przechyłu.
const CONTROL_DEADZONE = 0.05;
// Po tylu sekundach bez żadnego zdarzenia klawiatury, przy braku fokusu okna,
// uznajemy klawisz za „martwy" (zgubiony keyup) i zwalniamy go.
const STUCK_KEY_TIMEOUT = 1.5;

// Liczba położeń dźwigni spoilerów ponad zerem (0 = schowane, 3 = pełne).
// Musi być zgodna ze stałą SPOILER_NOTCHES w physics.js.
const SPOILER_NOTCHES = 3;

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                          */
/* ------------------------------------------------------------------ */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Wygładzone dojście osi do wartości docelowej. */
function approach(current, target, dt) {
  if (target === 0) {
    if (current === 0) return 0;
    const step = AXIS_RELEASE * dt;
    const next = current > 0 ? Math.max(0, current - step) : Math.min(0, current + step);
    // Przyciąganie do zera — oś ma skończyć na dokładnym 0, a nie na resztce.
    return Math.abs(next) <= AXIS_SNAP ? 0 : next;
  }
  const step = AXIS_ATTACK * dt;
  if (current < target) return Math.min(target, current + step);
  if (current > target) return Math.max(target, current - step);
  return target;
}

/** Ucina mikroskopijne wychylenia — patrz KONTRAKT Z physics.js w nagłówku. */
function deadzone(v) {
  return Math.abs(v) < CONTROL_DEADZONE ? 0 : v;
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

  // Dźwignia spoilerów: 0 = schowane … 3 = pełne wysunięcie.
  let spoilerNotch = 0;
  // Rewers — akcja trzymana, osobno z klawiatury i z dotyku.
  let kbReverse = false;
  let tReverse = false;

  const keys = new Set(); // aktualnie wciśnięte kody klawiszy

  // Zegar modułu (narastany z dt) i znacznik ostatniego zdarzenia klawiatury —
  // na ich podstawie wykrywamy „martwe" klawisze po zgubionym keyup.
  let clockS = 0;
  let lastKeyEventS = 0;

  const actions = { gear: false, flaps: false, view: false, pause: false, timewarp: false };

  const controls = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    brakes: false,
    spoilers: 0,   // położenie dźwigni hamulców aerodynamicznych 0..3
    reverse: false, // odwracacze ciągu — trzymane
  };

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

  /* --------------- dźwignia spoilerów (wspólna dla klawiszy i dotyku) --------------- */

  // Przycisk dotykowy spoilerów jest budowany z JS (patrz `ensureTouchButton`),
  // więc trzymamy do niego uchwyt, żeby malować na nim bieżące położenie.
  let spoilerBtn = null;

  /** Odświeża napis i podświetlenie przycisku SPOIL wg położenia dźwigni. */
  function paintSpoilers() {
    if (!spoilerBtn) return;
    const label = spoilerNotch > 0 ? `SPOIL ${spoilerNotch}` : 'SPOIL';
    if (spoilerBtn.textContent !== label) spoilerBtn.textContent = label;
    spoilerBtn.classList.toggle('on', spoilerNotch > 0);
  }

  /** Cykl 0 → 1 → 2 → 3 → 0. Jeden klawisz (X) i jeden przycisk dotykowy. */
  function cycleSpoilers() {
    spoilerNotch = (spoilerNotch + 1) % (SPOILER_NOTCHES + 1);
    paintSpoilers();
  }

  /** Natychmiastowe schowanie (klawisz Z) — ucieczka, gdy spoilery wyjdą za nisko. */
  function stowSpoilers() {
    if (spoilerNotch === 0) return;
    spoilerNotch = 0;
    paintSpoilers();
  }

  /* ----------------------- klawiatura ------------------------ */

  // Modyfikatory traktujemy osobno: one jako jedyne mogą zostać w zbiorze,
  // gdy czyścimy stan po wciśnięciu Cmd/Win.
  const MODIFIERS = new Set([
    'ShiftLeft', 'ShiftRight',
    'ControlLeft', 'ControlRight',
    'AltLeft', 'AltRight',
    'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight',
  ]);

  const isMetaKey = (id) =>
    id === 'MetaLeft' || id === 'MetaRight' || id === 'OSLeft' || id === 'OSRight';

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
    lastKeyEventS = clockS;

    // Pauza działa zawsze — także gdy sterowanie jest wyłączone.
    if (id === 'Escape' || id === 'KeyP') {
      if (!e.repeat) actions.pause = true;
      e.preventDefault();
      return;
    }

    if (!enabled) return;

    // --- ochrona przed zgubionym keyup (macOS: Cmd, Windows: klawisz Win) ---
    // Gdy trzymany jest Cmd/Win, przeglądarka NIE wysyła keyup dla zwykłych
    // klawiszy. Klawisz zostałby w zbiorze na zawsze, a oś sterowa utknęłaby
    // na ±1 — samolot kręciłby się w nieskończoność po puszczeniu klawisza.
    if (isMetaKey(id)) {
      releaseNonModifiers();
      keys.add(id);
      return;
    }
    if (e.metaKey && !MODIFIERS.has(id)) {
      // skrót systemowy (Cmd+R, Cmd+S, Cmd+Tab...) — nie rejestrujemy go wcale
      releaseNonModifiers();
      return;
    }

    // Blokada przewijania strony strzałkami i spacją.
    if (id === 'Space' || id.indexOf('Arrow') === 0) e.preventDefault();

    keys.add(id);

    if (id === 'Space') {
      kbBrake = true;
      return;
    }

    // Rewers — trzymany, dokładnie jak hamulce.
    if (id === 'KeyR') {
      kbReverse = true;
      return;
    }

    if (!e.repeat) {
      // akcje jednorazowe (bez autorepeatu)
      if (id === 'KeyG') actions.gear = true;
      else if (id === 'KeyF') actions.flaps = true;
      else if (id === 'KeyC') actions.view = true;
      else if (id === 'KeyT') actions.timewarp = true;
      // Dźwignia spoilerów: X przestawia o jedno położenie dalej (z zawijaniem),
      // Z chowa od razu. Stan trzymamy tutaj — to dźwignia, nie zdarzenie.
      else if (id === 'KeyX') cycleSpoilers();
      else if (id === 'KeyZ') stowSpoilers();
    }

    const step = throttleStepFor(id);
    if (step !== null) throttle = step;
  }

  function onKeyUp(e) {
    const id = keyId(e);
    lastKeyEventS = clockS;
    keys.delete(id);
    if (id === 'Space') kbBrake = false;
    if (id === 'KeyR') kbReverse = false;
    // Po puszczeniu Cmd/Win czyścimy resztę — keyupy dla klawiszy wciśniętych
    // w trakcie trzymania Cmd nigdy nie dotrą.
    if (isMetaKey(id)) releaseNonModifiers();
  }

  /** Zwalnia wszystkie klawisze (np. po utracie fokusu okna). */
  function releaseKeys() {
    keys.clear();
    kbBrake = false;
    kbReverse = false;
  }

  /** Zwalnia wszystko poza modyfikatorami (ratunek po zgubionych keyupach). */
  function releaseNonModifiers() {
    const stuck = [];
    keys.forEach((id) => {
      if (!MODIFIERS.has(id)) stuck.push(id);
    });
    stuck.forEach((id) => keys.delete(id));
    kbBrake = false;
    kbReverse = false;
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
    else if (act === 'reverse') tReverse = true;
    else if (act === 'spoilers') cycleSpoilers();
    else if (act === 'gear') actions.gear = true;
    else if (act === 'flaps') actions.flaps = true;
    else if (act === 'view') actions.view = true;
    else if (act === 'pause') actions.pause = true;
    else if (act === 'timewarp') actions.timewarp = true;
  }

  function releaseAct(act) {
    if (act === 'yawL' || act === 'yawR') tYaw = 0;
    else if (act === 'brake') tBrake = false;
    else if (act === 'reverse') tReverse = false;
    // `btnUp` zdejmuje klasę `on` z każdego przycisku; dla dźwigni spoilerów
    // podświetlenie ma jednak zostać, gdy wysunięcie jest > 0.
    else if (act === 'spoilers') paintSpoilers();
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
    tReverse = false;
    paintSpoilers(); // pętla wyżej zdjęła `on` ze wszystkich przycisków
  }

  /** Pełne rozbrojenie wejścia: klawisze + dotyk + osie wygładzane. */
  function releaseAll() {
    releaseKeys();
    releaseTouch();
    kbPitch = 0;
    kbRoll = 0;
    kbYaw = 0;
    controls.pitch = 0;
    controls.roll = 0;
    controls.yaw = 0;
    controls.brakes = false;
    controls.reverse = false;
    // `controls.spoilers` NIE jest zerowane: to położenie dźwigni, a nie
    // wciśnięty klawisz. Ma przeżyć pauzę i utratę fokusu okna.
  }

  /** pointerup/pointercancel, które NIE trafiły w swój element (drążek ukryty,
   *  palec zjechał poza kontrolkę, nie udało się przechwycić wskaźnika). */
  function onWindowPointerUp(e) {
    if (stickPointer !== null && stickPointer === e.pointerId) stickUp(e);
    if (throttlePointer !== null && throttlePointer === e.pointerId) throttleUp(e);
    if (heldButtons.has(e.pointerId)) btnUp(e);
  }

  /* --------------------- podpięcie nasłuchów ------------------ */
  /* wykonywane dokładnie raz, przy tworzeniu instancji            */

  if (win) {
    win.addEventListener('keydown', onKeyDown, { passive: false });
    win.addEventListener('keyup', onKeyUp);
    // Utrata fokusu / ukrycie karty: wszystko ma natychmiast wrócić do neutrum.
    win.addEventListener('blur', releaseAll);
    win.addEventListener('focus', releaseAll);
    win.addEventListener('pagehide', releaseAll);
    // Siatka bezpieczeństwa dla kontrolek dotykowych.
    win.addEventListener('pointerup', onWindowPointerUp);
    win.addEventListener('pointercancel', onWindowPointerUp);
    // Klik w pole tekstowe (np. czat / ustawienia) — klawisze idą gdzie indziej.
    win.addEventListener('pointerdown', (e) => {
      if (isTypingTarget(e.target)) releaseKeys();
    });
  }

  if (doc) {
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) releaseAll();
    });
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

  /**
   * Dokłada przycisk dotykowy do istniejącego kontenera `#touchBtns`.
   *
   * `index.html` należy do innego modułu, więc nowych przycisków nie da się
   * dopisać w znaczniku. Nie jest to jednak potrzebne: `#touchBtns` to zwykła
   * siatka, a reguły `#touchBtns button` i `#touchBtns button.on` ze
   * `style.css` obejmują każdy przycisk-potomka — nowe elementy dziedziczą
   * wygląd i podświetlenie bez żadnej zmiany w arkuszu stylów.
   */
  function ensureTouchButton(act, label) {
    if (!btnsEl || !doc) return null;
    const existing = btnsEl.querySelector(`button[data-act="${act}"]`);
    if (existing) return existing;
    const node = doc.createElement('button');
    node.dataset.act = act;
    node.textContent = label;
    node.type = 'button';
    btnsEl.appendChild(node);
    return node;
  }

  if (btnsEl) {
    spoilerBtn = ensureTouchButton('spoilers', 'SPOIL');
    ensureTouchButton('reverse', 'REW');
    // Bez tego na telefonie nie da się wyjść do menu — klawisz Esc jest
    // niedostępny, a pauza to jedyna droga powrotu.
    ensureTouchButton('pause', 'PAUZA');
    // Przyspieszenie czasu było dostępne wyłącznie pod klawiszem T —
    // czyli na telefonie wcale.
    ensureTouchButton('timewarp', 'CZAS');
    paintSpoilers();

    // Zapytanie idzie PO dołożeniu przycisków, więc nowe dostają ten sam
    // komplet nasłuchów co te z index.html.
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
    clockS += step;

    // --- strażnik „martwego klawisza" ---------------------------------
    // Jeżeli karta jest ukryta albo okno nie ma fokusu, a od ostatniego
    // zdarzenia klawiatury minął już rozsądny czas, to trzymany klawisz jest
    // zgubiony (nie dostaniemy dla niego keyup) — zwalniamy go.
    if (keys.size > 0 && doc) {
      if (doc.hidden) {
        releaseKeys();
      } else if (
        typeof doc.hasFocus === 'function' &&
        !doc.hasFocus() &&
        clockS - lastKeyEventS > STUCK_KEY_TIMEOUT
      ) {
        releaseKeys();
      }
    }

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

    // --- złożenie źródeł (z martwą strefą wyjściową) ---
    controls.pitch = deadzone(clamp(strongest(kbPitch, tPitch), -1, 1));
    controls.roll = deadzone(clamp(strongest(kbRoll, tRoll), -1, 1));
    controls.yaw = deadzone(clamp(strongest(kbYaw, tYaw), -1, 1));
    controls.throttle = clamp(throttle, 0, 1);
    controls.brakes = kbBrake || tBrake;
    controls.spoilers = spoilerNotch;
    controls.reverse = kbReverse || tReverse;

    if (!enabled) {
      controls.pitch = 0;
      controls.roll = 0;
      controls.yaw = 0;
      controls.brakes = false;
      controls.reverse = false;
      // Dźwignia spoilerów zostaje tam, gdzie ją zostawił pilot.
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
    // Moduł jest singletonem — stan przeżywa restart lotu, więc zerujemy
    // tu JAWNIE oba zestawy osi (klawiatura i dotyk) oraz wskaźniki.
    kbPitch = kbRoll = kbYaw = 0;
    tPitch = tRoll = tYaw = 0;
    tBrake = false;
    kbBrake = false;
    tReverse = false;
    kbReverse = false;
    spoilerNotch = 0; // nowy lot = dźwignia schowana
    controls.spoilers = 0;
    controls.reverse = false;
    paintSpoilers();
    stickPointer = null;
    throttlePointer = null;
    lastKeyEventS = clockS;
    releaseAll();
    consumeActions();
  }

  function setEnabled(v) {
    const next = !!v;
    if (next === enabled) return;
    enabled = next;
    // Nic nie może „zostać wciśnięte" ani przy wejściu do menu / pauzy,
    // ani przy powrocie do lotu (po pauzie klawisz mógł zostać puszczony
    // poza zasięgiem nasłuchu).
    releaseAll();
    lastKeyEventS = clockS;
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

  /**
   * Ustawia dźwignię spoilerów z zewnątrz (0..3).
   *
   * Opcjonalne — fizyka ma własny automat ziemny i NIE wymaga tego wywołania.
   * Przydaje się tylko wtedy, gdy integrator chce, żeby po samoczynnym
   * wysunięciu spoilerów na pasie dźwignia gracza pokazywała to samo
   * położenie (inaczej kolejne naciśnięcie X rusza od jego ostatniej wartości).
   */
  function setSpoilers(v) {
    spoilerNotch = clamp(Math.round(Number(v) || 0), 0, SPOILER_NOTCHES);
    controls.spoilers = spoilerNotch;
    paintSpoilers();
  }

  instance = {
    isTouch,
    controls,
    update,
    consumeActions,
    setEnabled,
    showTouchUI,
    setThrottle,
    setSpoilers,
    reset,
    get enabled() {
      return enabled;
    },
  };

  return instance;
}
