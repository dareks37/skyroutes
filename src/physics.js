import * as THREE from 'three';
import { terrainHeightMesh, terrainSlopeMesh } from './terrain.js';

const G = 9.81;
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _pt = new THREE.Vector3();

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/* ------------------------------------------------------------------ */
/*  Progi kolizji z terenem                                            */
/* ------------------------------------------------------------------ */

const SWEEP_STEP = 20;        // co ile metrów próbkujemy odcinek przebyty w kroku
const MAX_SWEEP_SAMPLES = 16; // górny limit próbek (ochrona przed skrajnym dt)

const MAX_LANDING_SLOPE = Math.tan((6 * Math.PI) / 180);  // powyżej = zbocze, nie lądowisko
const MAX_LANDING_BANK = (20 * Math.PI) / 180;            // przechył dopuszczalny przy kontakcie
const MIN_LANDING_PITCH = (-10 * Math.PI) / 180;          // dziób nie może być wbity w ziemię
const HARD_VS_FACTOR = 3;     // ile razy ponad maxLandingVs to już nie lądowanie, lecz zderzenie
const CRASH_MIN_SPEED = 8;    // poniżej tej prędkości kontakt z terenem nikogo nie zabija [m/s]
const GROUND_STICK = 0.5;     // do tylu metrów nad terenem koła wciąż „trzymają" nawierzchnię

const BANK_DEGENERATE = 0.02; // cos(pitch) poniżej tej wartości = przechył nieokreślony

/* ------------------------------------------------------------------ */
/*  Hamulce aerodynamiczne (spoilery)                                  */
/* ------------------------------------------------------------------ */

/**
 * Dźwignia spoilerów ma cztery położenia (0-3), ale fizyka widzi wartość
 * CIĄGŁĄ 0..1. Powód: sam skok 0→3 w jednej klatce dawałby skokowy przyrost
 * oporu i natychmiastową utratę siły nośnej tuż nad pasem — dokładnie to,
 * czego mamy uniknąć. Płyta wychodzi w ok. 1,7 s, chowa się w 1,5 s, więc
 * pilot ma czas zareagować, a przyrost oporu jest gładki.
 */
const SPOILER_NOTCHES = 3;
const SPOILER_EXTEND_TIME = 1.7;  // pełne wysunięcie [s]
const SPOILER_RETRACT_TIME = 1.5; // pełne schowanie [s]

/** O ile rośnie efektywna prędkość przeciągnięcia przy pełnych spoilerach. */
const SPOILER_STALL_PENALTY = 0.10;
/** Dodatkowe opadanie przy pełnych spoilerach [m/s] (~354 ft/min).
 *  Tyle daje realna dźwignia speedbrake na podejściu; więcej (próbowałem 2,5)
 *  spycha An-225 na pas z v/s przekraczającym próg katastrofy z main.js. */
const SPOILER_SINK = 1.8;
/** Ile siły nośnej na pasie kasują pełne spoilery (0..1). */
const SPOILER_LIFT_DUMP = 0.90;

/**
 * Ułamek ciężaru, który skrzydło niesie jeszcze PO przyziemieniu przy
 * prędkości przeciągnięcia. Po opuszczeniu dziobu kąt natarcia spada, więc
 * nie jest to pełne 1,0 — ale przy prędkości przyziemienia (1,2-1,4 Vs)
 * iloczyn i tak przekracza jedynkę i koła są praktycznie odciążone.
 * To jest fizyczny powód, dla którego spoilery są ważniejsze od własnego
 * oporu: bez nich hamulce kół nie mają w co gryźć.
 */
const GROUND_LIFT = 0.90;
/** Minimalny docisk kół — hamulce nigdy nie są całkiem martwe. */
const MIN_WHEEL_LOAD = 0.06;

/* ------------------------------------------------------------------ */
/*  Odwracacze ciągu (rewers)                                          */
/* ------------------------------------------------------------------ */

const REVERSE_DEPLOY_TIME = 1.5; // rozkładanie odwracaczy [s]
const REVERSE_STOW_TIME = 1.2;   // chowanie [s]
/** Poniżej tej prędkości rewers w ogóle się nie rozłoży [m/s] (~39 kt). */
const REVERSE_ARM_SPEED = 20;
/** Rozłożony rewers chowa się sam poniżej tej prędkości [m/s] (~29 kt) —
 *  realne silniki robią to, żeby nie zassać własnych spalin i brudu z pasa. */
const REVERSE_STOW_SPEED = 15;
/** Poniżej tej prędkości siła rewersu liniowo zanika do zera [m/s].
 *  Dzięki temu przy v → 0 siła hamująca też dąży do 0 i samolot nie cofa
 *  się ani nie drga na granicy `Math.max(0, …)`. */
const REVERSE_FADE_SPEED = 25;

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Gęstość powietrza względem poziomu morza (model wykładniczy). */
function airDensity(altitude) {
  return Math.exp(-Math.max(0, altitude) / 8500);
}

/**
 * Punkty kontaktu w układzie samolotu — bryła jest duża (An-225 ma 88 m
 * rozpiętości i 84 m długości), więc testowanie samego środka kadłuba
 * przepuszczało końcówkę skrzydła albo dziób głęboko w zbocze.
 *
 * Współrzędne biorą się z `spec` i odpowiadają geometrii budowanej
 * w aircraft.js (początek układu = środek kadłuba, dziób w -Z).
 *
 * `tol` to dopuszczalne zagłębienie, zanim punkt uzna się za uderzenie.
 * Ogon ma wyraźny zapas, bo model kadłuba jest uproszczony do odcinka, a
 * zadarcie dzioba przy rotacji nie ma kończyć się katastrofą na pasie.
 */
function buildContactPoints(spec) {
  const halfLen = spec.body.length / 2;
  const halfSpan = spec.wing.span / 2;
  const wingZ = -spec.wing.rootChord * 0.15 + spec.wing.sweep; // oś skrzydła jak w aircraft.js
  const gearY = -spec.gear.height;
  const mainGearX = spec.body.radius * 1.5;
  const mainGearZ = spec.wing.rootChord * 0.25;
  const noseGearZ = -halfLen + spec.body.noseLen * 1.1;

  return [
    // podwozie — jedyny zestaw punktów, którym wolno dotknąć ziemi
    { name: 'podwozie przednie', kind: 'gear', tol: 0, p: new THREE.Vector3(0, gearY, noseGearZ) },
    { name: 'podwozie główne lewe', kind: 'gear', tol: 0, p: new THREE.Vector3(-mainGearX, gearY, mainGearZ) },
    { name: 'podwozie główne prawe', kind: 'gear', tol: 0, p: new THREE.Vector3(mainGearX, gearY, mainGearZ) },
    // konstrukcja — każdy kontakt to uszkodzenie
    { name: 'dziób', kind: 'nose', tol: 0, p: new THREE.Vector3(0, 0, -halfLen) },
    { name: 'końcówka lewego skrzydła', kind: 'wing', tol: 1, p: new THREE.Vector3(-halfSpan, spec.wing.y, wingZ) },
    { name: 'końcówka prawego skrzydła', kind: 'wing', tol: 1, p: new THREE.Vector3(halfSpan, spec.wing.y, wingZ) },
    { name: 'ogon', kind: 'tail', tol: spec.gear.height * 0.6, p: new THREE.Vector3(0, spec.body.radius * 0.5, halfLen - spec.body.tailLen * 0.35) },
    { name: 'spód kadłuba', kind: 'belly', tol: 0, p: new THREE.Vector3(0, -spec.body.radius, 0) },
  ];
}

export class FlightModel {
  /**
   * @param {object} spec  specyfikacja samolotu z aircraft.js
   * @param {(x:number,z:number)=>number} [terrainHeightFn]
   *   Domyślnie `terrainHeightMesh` — wysokość POWIERZCHNI RENDEROWANEJ.
   *   To celowe: fizyka musi liczyć ten sam teren, który widzi gracz.
   *   Gładkie `terrainHeight()` różni się od siatki nawet o ~21 m.
   */
  constructor(spec, terrainHeightFn = terrainHeightMesh) {
    this.spec = spec;
    this.perf = spec.perf;
    this.terrainHeight = terrainHeightFn;
    this.contactPoints = buildContactPoints(spec);

    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.velocityDir = new THREE.Vector3(0, 0, -1);

    this.speed = 0;
    this.throttle = 0;
    this.spool = 0; // faktyczny ciąg silników (opóźnienie)
    this.verticalSpeed = 0;

    this.onGround = true;
    this.gearDown = true;
    this.flaps = 0; // 0..2

    /* ---- hamulce aerodynamiczne ---- */
    /** Faktyczne wysunięcie spoilerów 0..1 (wartość ciągła — tego używa fizyka). */
    this.spoilers = 0;
    /** Położenie dźwigni 0..3 PO uwzględnieniu automatu — to czyta HUD. */
    this.spoilerNotch = 0;
    /** Pilot wysunął spoilery w powietrzu => po przyziemieniu wyjdą same. */
    this.spoilersArmed = false;
    /** Automat trzyma pełne wysunięcie (kasuje go dotknięcie dźwigni). */
    this._autoSpoilers = false;
    this._prevCtrlSpoilers = 0;

    /* ---- odwracacze ciągu ---- */
    /** Faktyczne rozłożenie odwracaczy 0..1. */
    this.reverse = 0;
    /** Zatrzask polecenia rewersu (histereza progów prędkości). */
    this._reverseCmd = false;

    /** Hamowanie efektywne — suma spacji i hamulca postojowego. Czyta to HUD i audio. */
    this.brakes = false;
    /** Hamulec postojowy: trzyma maszynę na pasie, dopóki gracz nie naciśnie spacji. */
    this.parkingBrake = false;
    this.stalled = false;
    this.crashed = false;

    this.groundPitch = 0;
    this.heading = 0; // radiany, 0 = północ

    // współczynnik oporu dobrany tak, by pełny ciąg dawał maxSpeed w locie poziomym
    /* Mnożnik ciągu na potrzeby rozgrywki. Prawdziwy rozbieg trwa 30-60 s
     * i w grze jest po prostu nudny — gracz patrzy, jak pas powoli się
     * przewija. Podbijamy ciąg, ale JEDNOCZEŚNIE opór (niżej), więc
     * prędkość maksymalna w locie poziomym zostaje taka, jak w `perf`.
     * Zmienia się wyłącznie przyspieszenie przy małych prędkościach. */
    this.thrustScale = 1.7;
    const effThrust = this.perf.thrust * this.thrustScale;
    this.dragCoef = effThrust / (this.perf.maxSpeed * this.perf.maxSpeed);

    this.lastTouchdown = null;
    /** @type {{reason:string, point:string, speed:number, slope:number}|null} */
    this.lastCrash = null;
    this._prevCtrlBrakes = false;

    this._prevPos = new THREE.Vector3();
    this._probe = new THREE.Vector3();
    this._lastBank = 0;
  }

  /** Ustawia samolot na pasie startowym. */
  placeOnRunway(x, z, groundY, headingDeg) {
    this.position.set(x, groundY + this.spec.gear.height, z);
    this.heading = (headingDeg * Math.PI) / 180;
    this.groundPitch = 0;
    this.speed = 0;
    this.throttle = 0;
    this.spool = 0;
    this.verticalSpeed = 0;
    this.onGround = true;
    this.gearDown = true;
    this.flaps = 1;
    this.spoilers = 0;
    this.spoilerNotch = 0;
    this.spoilersArmed = false;
    this._autoSpoilers = false;
    this._prevCtrlSpoilers = 0;
    this.reverse = 0;
    this._reverseCmd = false;
    this.brakes = true;
    this.parkingBrake = true; // uzbrojony na postoju — zwalnia go pierwsze naciśnięcie spacji
    this._prevCtrlBrakes = false;
    this.stalled = false;
    this.crashed = false;
    this.lastTouchdown = null;
    this.lastCrash = null;
    this._lastBank = 0;
    this._applyGroundAttitude();
    this._prevPos.copy(this.position);
  }

  get altitudeAGL() {
    return this.position.y - this.terrainHeight(this.position.x, this.position.z);
  }

  get forward() {
    return _fwd.set(0, 0, -1).applyQuaternion(this.quaternion).clone();
  }

  /** Kurs w stopniach 0-360. */
  get headingDeg() {
    const f = _fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    let d = (Math.atan2(f.x, -f.z) * 180) / Math.PI;
    return d < 0 ? d + 360 : d;
  }

  /**
   * Kąt przechylenia w radianach (dodatni = w prawo).
   *
   * Znak: dodatni obrót wokół lokalnej osi +Z (oś idzie w stronę ogona, bo
   * dziób patrzy w -Z) unosi prawe skrzydło, czyli daje przechył w LEWO.
   * Surowe `atan2(right.y, up.y)` zwraca wtedy wartość dodatnią — odwrotnie
   * niż głosi konwencja. Stąd minus. Bez niego skoordynowany zakręt skręcał
   * w stronę przeciwną do przechyłu, a automatyczne prostowanie pogłębiało
   * przechył zamiast go kasować (17° → 107° w 5 s).
   *
   * `hypot(right.y, up.y)` równa się cos(pitch); przy dziobie w pionie oba
   * składniki dążą do zera i kąt przechyłu jest nieokreślony — wtedy
   * trzymamy ostatnią sensowną wartość zamiast pozwolić na skok z szumu.
   */
  get bank() {
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    _right.set(1, 0, 0).applyQuaternion(this.quaternion);
    if (Math.hypot(_right.y, _up.y) < BANK_DEGENERATE) return this._lastBank;
    this._lastBank = -Math.atan2(_right.y, _up.y);
    return this._lastBank;
  }

  /** Kąt pochylenia w radianach (dodatni = dziób w górę). */
  get pitch() {
    _fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    return Math.asin(clamp(_fwd.y, -1, 1));
  }

  get stallSpeedEffective() {
    const rho = airDensity(this.position.y);
    const flapBonus = 1 - this.flaps * 0.07;
    // Spoilery psują opływ górnej powierzchni skrzydła, więc płat „przeciąga"
    // wcześniej. 10 % przy pełnym wysunięciu to wartość świadomie ostrożna:
    // typowe podejście leci przy ok. 1,3 Vs, więc nawet pełne spoilery nie
    // wpychają samolotu w przeciągnięcie (1,3 / 1,10 = 1,18 Vs — patrz docs).
    const spoilerPenalty = 1 + this.spoilers * SPOILER_STALL_PENALTY;
    return (this.perf.stallSpeed * flapBonus * spoilerPenalty) / Math.sqrt(rho);
  }

  /**
   * Ułamek ciężaru spoczywający na kołach (0..1).
   *
   * Tuż po przyziemieniu skrzydło niesie jeszcze prawie cały samolot, więc
   * hamulce kół prawie nie działają — dopiero spoilery „zrzucają" samolot na
   * podwozie. W realnym lotnictwie to jest ICH GŁÓWNA ROLA; własny opór płyt
   * jest dodatkiem. Bez tego członu hamulce działałyby jednakowo przy 180 kt
   * i na postoju, a spoilery byłyby na pasie ozdobą.
   *
   * @param {number} stallSpeed  `stallSpeedEffective` z bieżącego kroku
   */
  _wheelLoad(stallSpeed) {
    const q = (this.speed * this.speed) / (stallSpeed * stallSpeed);
    const lift = GROUND_LIFT * q * (1 - SPOILER_LIFT_DUMP * this.spoilers);
    return clamp(1 - lift, MIN_WHEEL_LOAD, 1);
  }

  /**
   * Spoilery: pilot steruje skokowo (`ctrl.spoilers` = 0..3), powierzchnie
   * wychodzą płynnie. Automat po przyziemieniu wymusza pełne wysunięcie,
   * ale tylko jeśli pilot uzbroił spoilery w powietrzu.
   */
  _updateSpoilers(dt, ctrl) {
    const cmd = clamp(Math.round(Number(ctrl.spoilers) || 0), 0, SPOILER_NOTCHES);

    // Ruch dźwignią kasuje automat — pilot ma zawsze ostatnie słowo.
    if (cmd !== this._prevCtrlSpoilers) {
      this._prevCtrlSpoilers = cmd;
      this._autoSpoilers = false;
    }

    // Uzbrojenie: wystarczy, że pilot wysunął spoilery choć raz w powietrzu.
    if (!this.onGround && cmd > 0) this.spoilersArmed = true;

    const notch = this._autoSpoilers ? SPOILER_NOTCHES : cmd;
    this.spoilerNotch = notch;

    const target = notch / SPOILER_NOTCHES;
    const rate = target > this.spoilers ? 1 / SPOILER_EXTEND_TIME : 1 / SPOILER_RETRACT_TIME;
    this.spoilers = clamp(this.spoilers + clamp(target - this.spoilers, -rate * dt, rate * dt), 0, 1);
  }

  /**
   * Odwracacze ciągu: wyłącznie na ziemi i powyżej progu prędkości.
   * Histereza (rozłożenie od 20 m/s, schowanie poniżej 15 m/s) zapobiega
   * „klekotaniu" odwracaczy na granicy progu podczas wytracania prędkości.
   */
  _updateReverse(dt, ctrl) {
    const held = !!ctrl.reverse && this.onGround;

    // Histereza musi być ZATRZASKIEM, a nie testem bieżącego rozłożenia.
    // Wersja z `this.reverse > 0.01` powodowała, że przy prędkości dokładnie
    // na progu chowania odwracacze przełączały się co klatkę (zmierzone:
    // `reverse` skakało 0,72 ↔ 0,96 przy 15,0 m/s) — klapy by furkotały,
    // a dźwięk terkotał. Tutaj stan zmienia się tylko na progach.
    if (!held) {
      this._reverseCmd = false;
    } else if (this._reverseCmd) {
      if (this.speed < REVERSE_STOW_SPEED) this._reverseCmd = false;
    } else if (this.speed > REVERSE_ARM_SPEED) {
      this._reverseCmd = true;
    }

    const target = this._reverseCmd ? 1 : 0;
    const rate = target > this.reverse ? 1 / REVERSE_DEPLOY_TIME : 1 / REVERSE_STOW_TIME;
    this.reverse = clamp(this.reverse + clamp(target - this.reverse, -rate * dt, rate * dt), 0, 1);
  }

  _applyGroundAttitude() {
    // `heading` trzymamy w konwencji kursu (0 = północ = -Z, rośnie na wschód),
    // a obrót wokół +Y idzie w przeciwną stronę — stąd znak minus.
    _e.set(this.groundPitch, -this.heading, 0, 'YXZ');
    this.quaternion.setFromEuler(_e);
  }

  _rotateLocal(axis, angle) {
    if (!angle) return;
    _q.setFromAxisAngle(axis, angle);
    this.quaternion.multiply(_q);
  }

  /* ---------------------------------------------------------------- */
  /*  Kolizja z terenem                                                */
  /* ---------------------------------------------------------------- */

  /**
   * Sprawdza wszystkie punkty kontaktu dla zadanego środka kadłuba.
   * Orientację bierze z bieżącego kwaternionu — w obrębie jednego kroku
   * fizyki jest stała, więc wystarczy to raz na próbkę odcinka.
   *
   * Zwraca:
   *   worstEff   — największe zagłębienie PO uwzględnieniu tolerancji punktu
   *   worstPen   — surowe zagłębienie punktu, który zdecydował
   *   worst      — ten punkt (name/kind) wraz z pozycją w świecie
   *   gearPen    — największe zagłębienie wśród punktów podwozia
   *                (dodatnie = pod ziemią, ujemne = ile brakuje do kontaktu)
   */
  _scanContacts(center) {
    let worstEff = -Infinity;
    let worstPen = 0;
    let worst = null;
    let gearPen = -Infinity;
    let worstX = 0;
    let worstZ = 0;

    for (const cp of this.contactPoints) {
      _pt.copy(cp.p).applyQuaternion(this.quaternion).add(center);
      const ground = this.terrainHeight(_pt.x, _pt.z);
      const pen = ground - _pt.y; // >0 = punkt jest pod powierzchnią
      if (cp.kind === 'gear' && pen > gearPen) gearPen = pen;
      const eff = pen - cp.tol;
      if (eff > worstEff) {
        worstEff = eff;
        worstPen = pen;
        worst = cp;
        worstX = _pt.x;
        worstZ = _pt.z;
      }
    }

    return { worstEff, worstPen, worst, gearPen, worstX, worstZ };
  }

  /**
   * Decyduje, czy kontakt z ziemią to katastrofa. Zwraca powód po polsku
   * albo null, gdy to zwykłe przyziemienie / kołowanie.
   */
  _crashReason(scan, wasOnGround) {
    // Wolny kontakt nikogo nie zabija — dobieg po lądowaniu w polu, manewrowanie.
    const impact = Math.max(this.speed, Math.abs(this.verticalSpeed));
    if (impact < CRASH_MIN_SPEED) return null;

    // 1) zbocze — najczęstszy przypadek zgłaszany przez graczy
    const slope = terrainSlopeMesh(scan.worstX, scan.worstZ);
    if (slope > MAX_LANDING_SLOPE) return 'Zderzenie ze zboczem';

    // 2) dotknął punkt, który nie jest podwoziem
    switch (scan.worst.kind) {
      case 'wing':
        return 'Uderzenie końcówką skrzydła';
      case 'nose':
        return 'Uderzenie dziobem w teren';
      case 'tail':
        return 'Uderzenie ogonem o ziemię';
      case 'belly':
        return 'Zderzenie kadłubem z ziemią';
      default:
        break;
    }

    // 3) podwozie dotknęło pierwsze, ale w postawie nie do przyjęcia
    if (!wasOnGround) {
      if (Math.abs(this.bank) > MAX_LANDING_BANK) return 'Zbyt duży przechył przy przyziemieniu';
      if (this.pitch < MIN_LANDING_PITCH) return 'Zbyt strome przyziemienie';
      if (this.verticalSpeed < -this.perf.maxLandingVs * HARD_VS_FACTOR) return 'Zbyt strome przyziemienie';
    }

    return null;
  }

  /** Zatrzymuje maszynę na powierzchni terenu i zapisuje powód katastrofy. */
  _crash(reason, scan) {
    this.crashed = true;
    this.lastCrash = {
      reason,
      point: scan.worst.name,
      speed: this.speed,
      verticalSpeed: this.verticalSpeed,
      slope: (Math.atan(terrainSlopeMesh(scan.worstX, scan.worstZ)) * 180) / Math.PI,
      bankDeg: (this.bank * 180) / Math.PI,
      pitchDeg: (this.pitch * 180) / Math.PI,
      position: this.position.clone(),
    };
    // Wypychamy samolot na wierzch — ma leżeć na zboczu, a nie tkwić w nim.
    if (scan.worstPen > 0) this.position.y += scan.worstPen;
    this.speed = 0;
    this.verticalSpeed = 0;
    this.stalled = false;
    this.onGround = true;
  }

  /**
   * @param {number} dt  krok czasu w sekundach
   * @param {{pitch:number, roll:number, yaw:number, throttle:number, brakes:boolean,
   *          spoilers?:number, reverse?:boolean}} ctrl
   *   `spoilers` = położenie dźwigni 0..3 (brak pola = 0),
   *   `reverse`  = odwracacze trzymane przez pilota (brak pola = false).
   * @returns {{touchedDown:boolean, crashed:boolean, spoilersAuto:boolean}}
   *   `spoilersAuto` = w tym kroku automat wysunął spoilery po przyziemieniu.
   */
  update(dt, ctrl) {
    if (this.crashed) return;

    const perf = this.perf;
    const prevY = this.position.y;
    const wasOnGround = this.onGround;

    this.throttle = clamp(ctrl.throttle, 0, 1);

    /* ---------- hamulce ---------- */
    // Hamulec postojowy zwalnia PIERWSZE naciśnięcie spacji (zbocze narastające).
    // Bez tego `brakes = !!ctrl.brakes` kasowało go już w pierwszej klatce lotu
    // i samolot ruszał z postoju na samym ciągu.
    const ctrlBrakes = !!ctrl.brakes;
    if (this.parkingBrake && ctrlBrakes && !this._prevCtrlBrakes) this.parkingBrake = false;
    this._prevCtrlBrakes = ctrlBrakes;
    // Jedno pole dla reszty gry: HUD i dźwięk nie muszą wiedzieć, skąd bierze się hamowanie.
    this.brakes = ctrlBrakes || this.parkingBrake;

    /* ---------- hamulce aerodynamiczne i rewers ---------- */
    // `ctrl` może nie mieć tych pól (starsze wywołania, testy) — wtedy oba
    // układy po prostu zostają schowane i model zachowuje się jak dotąd.
    this._updateSpoilers(dt, ctrl);
    this._updateReverse(dt, ctrl);

    // opóźnienie reakcji silników
    const spoolRate = 1 / (perf.mass > 200000 ? 3.0 : 1.8); // szybsze rozkręcanie silników
    this.spool += clamp(this.throttle - this.spool, -spoolRate * dt, spoolRate * dt);

    const rho = airDensity(this.position.y);
    const stallSpeed = this.stallSpeedEffective;

    /* ---------- siły wzdłuż osi lotu ---------- */
    // Rewers: strumień idzie do przodu, więc ten sam `spool` daje siłę
    // HAMUJĄCĄ. Pilot musi DODAĆ gazu, żeby mocniej hamować — na tym polega
    // cały sens odwracacza. `revFade` wygasza siłę przy małej prędkości,
    // żeby rewers nigdy nie zaczął cofać samolotu.
    const revFade = clamp(this.speed / REVERSE_FADE_SPEED, 0, 1);
    const revFactor = 1 - this.reverse * revFade * (1 + (perf.reverseEfficiency ?? 0.4));
    const thrust = this.spool * perf.thrust * this.thrustScale * Math.pow(rho, 0.85) * revFactor;

    let dragMul = 1;
    if (this.gearDown) dragMul += 0.35;
    dragMul += this.flaps * 0.18;
    if (this.onGround) dragMul += 0.1;
    // Hamulce aerodynamiczne — główny człon oporu dodawany przez spoilery.
    dragMul += this.spoilers * (perf.spoilerDrag ?? 1.3);
    const drag = this.dragCoef * dragMul * rho * this.speed * this.speed;

    _fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    // Składowa grawitacji działa wzdłuż osi lotu tylko w powietrzu — na pasie
    // ciężar przenosi podwozie, więc uniesiony dziób nie może hamować rozbiegu.
    let accel = (thrust - drag) / perf.mass - (this.onGround ? 0 : G * _fwd.y);

    if (this.onGround) {
      accel -= 0.45; // opór toczenia
      // Skuteczność hamulców kół zależy od tego, ile ciężaru faktycznie na
      // nich spoczywa (patrz `_wheelLoad`). Na postoju (v = 0) docisk wynosi
      // 1,0, więc hamulec postojowy ma pełną siłę jak dotąd.
      if (this.brakes) accel -= perf.brakeForce * 4.5 * this._wheelLoad(stallSpeed);
    }

    this.speed = Math.max(0, this.speed + accel * dt);

    /* ---------- sterowanie ---------- */
    const authority = clamp(this.speed / perf.rotateSpeed, 0, 1.35);

    if (this.onGround) {
      // ster wysokości unosi dziób dopiero przy odpowiedniej prędkości
      const target = ctrl.pitch * 0.22 * authority;
      this.groundPitch += clamp(target - this.groundPitch, -1, 1) * 2.5 * dt;
      this.groundPitch = clamp(this.groundPitch, -0.02, 0.24);

      // kierowanie kołem przednim / sterem
      const steer = perf.steerRate * ctrl.yaw * clamp(1.2 - this.speed / 90, 0.12, 1);
      if (this.speed > 0.4) this.heading += steer * dt * Math.min(1, this.speed / 12);
      this._applyGroundAttitude();

      // oderwanie
      if (this.speed > perf.rotateSpeed && this.groundPitch > 0.05) {
        this.onGround = false;
        this.position.y += 0.35;
      }
    } else {
      this._rotateLocal(AXIS_X, ctrl.pitch * perf.pitchRate * authority * dt);
      this._rotateLocal(AXIS_Z, -ctrl.roll * perf.rollRate * authority * dt);
      this._rotateLocal(AXIS_Y, -ctrl.yaw * perf.yawRate * authority * dt);

      // skoordynowany zakręt: przechył generuje zmianę kursu
      const bank = this.bank;
      if (this.speed > 5) {
        const turn = (G * Math.tan(clamp(bank, -1.4, 1.4))) / Math.max(this.speed, 30);
        _q.setFromAxisAngle(AXIS_Y, -turn * dt);
        this.quaternion.premultiply(_q);
      }

      /* ---------- stateczność poprzeczna ---------- */
      // Samolot sam wraca do poziomu. Siła tłumienia zależy od zwinności
      // maszyny, ale ma dolny próg — inaczej ciężki An-225 (rollRate 0.5)
      // wracałby z 60° przechyłu ponad 9 s i gracz miał wrażenie, że obrót
      // „zapętla się" sam z siebie. Dolny próg 0.75 rad/s daje 3-4 s.
      //
      // Zamiast twardego progu `|roll| < 0.05` skalujemy tłumienie tym,
      // jak bardzo wolant jest puszczony — przejście jest płynne, a pełne
      // wychylenie nadal daje pilotowi pełną władzę nad maszyną.
      const levelAuth = 1 - Math.min(1, Math.abs(ctrl.roll));
      if (levelAuth > 0.001) {
        const k = Math.max(0.75, perf.rollRate * 0.6);
        this._rotateLocal(AXIS_Z, clamp(Math.sin(bank) * k, -perf.rollRate, perf.rollRate) * levelAuth * dt);
      }
    }

    // Normalizacja po każdym kroku — `premultiply` skoordynowanego zakrętu
    // kumulowałby inaczej błąd długości kwaternionu w długim locie w przechyle.
    this.quaternion.normalize();

    /* ---------- ruch ---------- */
    this._prevPos.copy(this.position);
    _fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    this.position.addScaledVector(_fwd, this.speed * dt);

    /* ---------- brak siły nośnej / przeciągnięcie ---------- */
    const liftRatio = (this.speed * this.speed) / (stallSpeed * stallSpeed);
    this.stalled = !this.onGround && liftRatio < 1;

    if (!this.onGround && liftRatio < 1) {
      const deficit = 1 - liftRatio;
      this.position.y -= deficit * 26 * dt;
      // dziób opada
      this._rotateLocal(AXIS_X, -deficit * 0.5 * dt);
    }

    // Spoilery zabierają część siły nośnej także POWYŻEJ prędkości
    // przeciągnięcia — samolot po prostu tonie. 2,5 m/s przy pełnym
    // wysunięciu to ok. 490 ft/min, czyli tyle, ile daje realna dźwignia
    // speedbrake w zniżaniu. Celowo łagodnie: przy 50 m nad pasem daje to
    // 20 s zapasu, a nie natychmiastowe uderzenie w ziemię.
    if (!this.onGround && this.spoilers > 0.001) {
      this.position.y -= this.spoilers * SPOILER_SINK * dt;
    }

    /* ---------- kontakt z ziemią ---------- */
    // Test na CAŁYM odcinku przebytym w tym kroku, nie tylko w punkcie
    // końcowym — przy ×4 przyspieszenia czasu i spadku klatek samolot
    // potrafi przeskoczyć kilkadziesiąt metrów i przebić cienką grań.
    const travelled = this._prevPos.distanceTo(this.position);
    const samples = clamp(Math.ceil(travelled / SWEEP_STEP), 1, MAX_SWEEP_SAMPLES);

    let scan = null;
    let collided = false;
    let hitT = 1;
    for (let i = 1; i <= samples; i++) {
      hitT = i / samples;
      this._probe.lerpVectors(this._prevPos, this.position, hitT);
      scan = this._scanContacts(this._probe);
      if (scan.worstEff >= 0) {
        collided = true;
        break;
      }
    }

    // cofamy maszynę do miejsca, w którym faktycznie dotknęła terenu
    if (collided && hitT < 1) this.position.copy(this._probe);

    this.verticalSpeed = (this.position.y - prevY) / dt;

    if (!collided) {
      // Dopóki toczymy się po ziemi, koła trzymają się nawierzchni. Bez tego
      // uniesiony dziób powoli „wypychał" samolot w górę i odrywał go od pasa
      // daleko poniżej prędkości oderwania.
      if (this.onGround && scan.gearPen < 0) {
        if (scan.gearPen > -GROUND_STICK) this.position.y += scan.gearPen;
        else this.onGround = false;
      }
      return { touchedDown: false, crashed: false, spoilersAuto: false };
    }

    /* --- doszło do kontaktu: lądowanie, zderzenie czy kołowanie? --- */
    const reason = this._crashReason(scan, wasOnGround);

    if (reason) {
      this._crash(reason, scan);
      return { touchedDown: false, crashed: true, spoilersAuto: false };
    }

    // (a) lądowanie / (c) kołowanie — koła stają na nawierzchni
    this.position.y += scan.gearPen;

    let spoilersAuto = false;
    if (!wasOnGround) {
      // moment przyziemienia — zapamiętujemy parametry do oceny
      this.lastTouchdown = {
        verticalSpeed: this.verticalSpeed,
        speed: this.speed,
        bank: this.bank,
        pitch: this.pitch,
        gearDown: this.gearDown,
        position: this.position.clone(),
        headingDeg: this.headingDeg,
      };
      this.heading = (this.headingDeg * Math.PI) / 180;
      this.groundPitch = clamp(this.pitch, -0.02, 0.2);

      // Uzbrojone spoilery wychodzą samoczynnie na maksimum — tak jak
      // w realnym samolocie, gdzie wyłącznik „ground spoilers" zwalnia je
      // przy obciążeniu podwozia. Uzbrojenie = pilot wysunął je w powietrzu.
      if (this.spoilersArmed) {
        this.spoilersArmed = false;
        this._autoSpoilers = true;
        this.spoilerNotch = SPOILER_NOTCHES;
        spoilersAuto = true;
      }
    }

    this.onGround = true;
    this.verticalSpeed = 0;
    this._applyGroundAttitude();

    return { touchedDown: !wasOnGround, crashed: false, spoilersAuto };
  }
}
