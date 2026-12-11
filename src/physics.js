import * as THREE from 'three';

const G = 9.81;
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Gęstość powietrza względem poziomu morza (model wykładniczy). */
function airDensity(altitude) {
  return Math.exp(-Math.max(0, altitude) / 8500);
}

export class FlightModel {
  constructor(spec, terrainHeightFn) {
    this.spec = spec;
    this.perf = spec.perf;
    this.terrainHeight = terrainHeightFn;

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
    this.brakes = false;
    this.stalled = false;
    this.crashed = false;

    this.groundPitch = 0;
    this.heading = 0; // radiany, 0 = północ

    // współczynnik oporu dobrany tak, by pełny ciąg dawał maxSpeed w locie poziomym
    this.dragCoef = this.perf.thrust / (this.perf.maxSpeed * this.perf.maxSpeed);

    this.lastTouchdown = null;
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
    this.stalled = false;
    this.crashed = false;
    this.lastTouchdown = null;
    this._applyGroundAttitude();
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

  /** Kąt przechylenia w radianach (dodatni = w prawo). */
  get bank() {
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    _right.set(1, 0, 0).applyQuaternion(this.quaternion);
    return Math.atan2(_right.y, _up.y);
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
    this.brakes = !!ctrl.brakes;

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

      // łagodna stateczność: samolot sam wraca do poziomu
      if (Math.abs(ctrl.roll) < 0.05) {
        this._rotateLocal(AXIS_Z, clamp(Math.sin(bank) * 0.45, -0.5, 0.5) * dt);
      }
    }

    this.quaternion.normalize();

    /* ---------- ruch ---------- */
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
    const ground = this.terrainHeight(this.position.x, this.position.z);
    const wheelY = ground + this.spec.gear.height;

    // Dopóki toczymy się po ziemi, koła trzymają się nawierzchni. Bez tego
    // uniesiony dziób powoli „wypychał" samolot w górę i odrywał go od pasa
    // daleko poniżej prędkości oderwania.
    if (this.onGround && this.position.y > wheelY) this.position.y = wheelY;

    this.verticalSpeed = (this.position.y - prevY) / dt;

    if (this.position.y <= wheelY) {
      this.position.y = wheelY;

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
    } else if (this.position.y > wheelY + 0.5) {
      this.onGround = false;
    }

    return { touchedDown: !wasOnGround && this.onGround };
  }
}
