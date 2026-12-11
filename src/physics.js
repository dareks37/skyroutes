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
    /** Hamowanie efektywne — suma spacji i hamulca postojowego. Czyta to HUD i audio. */
    this.brakes = false;
    /** Hamulec postojowy: trzyma maszynę na pasie, dopóki gracz nie naciśnie spacji. */
    this.parkingBrake = false;
    this.stalled = false;
    this.crashed = false;

    this.groundPitch = 0;
    this.heading = 0; // radiany, 0 = północ

    // współczynnik oporu dobrany tak, by pełny ciąg dawał maxSpeed w locie poziomym
    this.dragCoef = this.perf.thrust / (this.perf.maxSpeed * this.perf.maxSpeed);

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
    return (this.perf.stallSpeed * flapBonus) / Math.sqrt(rho);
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
   * @param {{pitch:number, roll:number, yaw:number, throttle:number, brakes:boolean}} ctrl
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

    // opóźnienie reakcji silników
    const spoolRate = 1 / (perf.mass > 200000 ? 4.5 : 2.5);
    this.spool += clamp(this.throttle - this.spool, -spoolRate * dt, spoolRate * dt);

    const rho = airDensity(this.position.y);
    const stallSpeed = this.stallSpeedEffective;

    /* ---------- siły wzdłuż osi lotu ---------- */
    const thrust = this.spool * perf.thrust * Math.pow(rho, 0.85);

    let dragMul = 1;
    if (this.gearDown) dragMul += 0.35;
    dragMul += this.flaps * 0.18;
    if (this.onGround) dragMul += 0.1;
    const drag = this.dragCoef * dragMul * rho * this.speed * this.speed;

    _fwd.set(0, 0, -1).applyQuaternion(this.quaternion);
    // Składowa grawitacji działa wzdłuż osi lotu tylko w powietrzu — na pasie
    // ciężar przenosi podwozie, więc uniesiony dziób nie może hamować rozbiegu.
    let accel = (thrust - drag) / perf.mass - (this.onGround ? 0 : G * _fwd.y);

    if (this.onGround) {
      accel -= 0.9; // opór toczenia
      if (this.brakes) accel -= perf.brakeForce * 4.5;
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
      return { touchedDown: false, crashed: false };
    }

    /* --- doszło do kontaktu: lądowanie, zderzenie czy kołowanie? --- */
    const reason = this._crashReason(scan, wasOnGround);

    if (reason) {
      this._crash(reason, scan);
      return { touchedDown: false, crashed: true };
    }

    // (a) lądowanie / (c) kołowanie — koła stają na nawierzchni
    this.position.y += scan.gearPen;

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
    }

    this.onGround = true;
    this.verticalSpeed = 0;
    this._applyGroundAttitude();

    return { touchedDown: !wasOnGround, crashed: false };
  }
}
