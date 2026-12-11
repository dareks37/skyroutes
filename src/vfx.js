/**
 * vfx.js — moduł efektów wizualnych („filmowość" lotu).
 *
 * Kontrakt:
 *   import { createVfx } from './vfx.js';
 *   const vfx = createVfx(scene);
 *   vfx.setAircraft(aircraftGroup, spec);   // po zbudowaniu modelu samolotu
 *   vfx.update(dt, flight, camera);         // co klatkę, PO synchronizacji pozycji modelu
 *   vfx.touchdown(hardness, position);      // 0..1 — dym spod opon
 *   vfx.setNight(bool);                     // reflektory lądowania + halo świateł
 *   vfx.setQuality('low'|'medium'|'high');
 *   vfx.reset(); vfx.dispose();
 *
 * Układ świata (za terrain.js / airports.js / physics.js):
 *   +X = wschód, -Z = północ, +Y = w górę. Model samolotu ma dziób w -Z.
 *
 * Założenia wydajnościowe (gra ma chodzić na telefonie):
 *   - wszystkie bufory alokowane RAZ, o stałym rozmiarze (ring buffery),
 *   - zero alokacji w update() — tylko wektory robocze z modułu,
 *   - zero Math.random() w update() — prealokowana tablica szumu + funkcje sin,
 *   - materiały współdzielone, depthWrite:false dla przezroczystych,
 *   - setQuality('low') realnie wyłącza najdroższe efekty.
 *
 * Zakotwiczenie: wstęgi i cząstki żyją w układzie ŚWIATA (dodane do `scene`),
 * więc zostają w powietrzu za samolotem. Rzeczy „przyklejone" do maszyny
 * (reflektory, stroboskopy, żar silników) siedzą w grupie `follow`, która też
 * jest dzieckiem sceny — co klatkę przepisujemy do niej transformację samolotu.
 */

import * as THREE from 'three';
import { terrainHeight } from './terrain.js';

/* ------------------------------------------------------------------ */
/*  Stałe                                                              */
/* ------------------------------------------------------------------ */

const MAX_DT = 0.05; // dłuższe klatki ucinamy — efekty nie „skaczą"

// pojemności buforów (alokowane raz, niezależnie od jakości)
const WING_CAP = 64;      // próbek na wstęgę z końcówki skrzydła
const CONTRAIL_CAP = 112; // próbek na smugę kondensacyjną
const PARTICLE_CAP = 120; // cząstek w puli dymu/kurzu
const MAX_CONTRAILS = 6;  // An-225 ma 6 silników — tyle wstęg wystarczy

const WING_LIFE = 2.6;     // czas życia próbki wstęgi skrzydłowej [s]
const CONTRAIL_LIFE = 17;  // czas życia próbki smugi kondensacyjnej [s]

const CONTRAIL_MIN_ALT = 7000; // smugi dopiero powyżej tej wysokości [m]
const CONTRAIL_FADE_BAND = 900; // zakres narastania efektu nad progiem [m]

const STROBE_PERIOD = 1.5;  // okres podwójnego błysku [s]
const STROBE_ON = 0.055;    // długość pojedynczego błysku [s]
const STROBE_GAP = 0.17;    // odstęp między błyskami pary [s]
const BEACON_PERIOD = 1.15; // okres czerwonej lampy przeciwkolizyjnej [s]

const DUST_MIN_SPEED = 15;  // powyżej tej prędkości koła wzbijają kurz [m/s]
const DUST_INTERVAL = 0.07; // odstęp emisji kurzu [s]

const LIGHT_POOL_MAX_AGL = 420; // powyżej tej wysokości plama na pasie znika [m]

// kolejność rysowania — przezroczyste efekty idą po terenie (renderOrder <= 3)
const ORDER_POOL = 3;
const ORDER_RIBBON = 4;
const ORDER_PARTICLE = 5;
const ORDER_CONE = 6;
const ORDER_SPRITE = 7;

/** Ustawienia jakości. 'low' = telefon. */
const QUALITY = {
  low: { wing: 18, contrail: 0, contrails: false, dust: false, halo: false, particles: 48 },
  medium: { wing: 40, contrail: 72, contrails: true, dust: true, halo: true, particles: 90 },
  high: { wing: WING_CAP, contrail: CONTRAIL_CAP, contrails: true, dust: true, halo: true, particles: PARTICLE_CAP },
};

/* ------------------------------------------------------------------ */
/*  Wektory robocze — współdzielone, żeby update() nic nie alokował    */
/* ------------------------------------------------------------------ */

const _v1 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _scaleTmp = new THREE.Vector3();

/* ------------------------------------------------------------------ */
/*  Narzędzia                                                          */
/* ------------------------------------------------------------------ */

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Deterministyczny RNG (mulberry32) — ta sama konwencja co w world.js. */
function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministyczny „szum" do drgań — suma sinusów o niewspółmiernych
 * częstotliwościach. Wynik mieści się mniej więcej w [-1, 1].
 */
function wobble(t) {
  return (
    Math.sin(t * 12.9898) * 0.5 +
    Math.sin(t * 7.233 + 1.7) * 0.3 +
    Math.sin(t * 23.11 + 4.21) * 0.2
  );
}

/**
 * Miękka, okrągła plama jako DataTexture (bez canvasa — moduł działa też
 * poza przeglądarką, np. w testach node'owych).
 */
function makeGlowTexture(size) {
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.sqrt(dx * dx + dy * dy);
      const a = clamp(1 - r, 0, 1);
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(Math.pow(a, 2.2) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ */
/*  WSTĘGA (ribbon trail) — wspólna technika dla smug i kondensacji     */
/* ------------------------------------------------------------------ */

/**
 * Wstęga oparta o ring buffer próbek w układzie ŚWIATA.
 *
 * Trzymamy tylko środki próbek; krawędzie (lewa/prawa) liczymy co klatkę
 * tak, żeby wstęga była zwrócona płasko do kamery — dzięki temu nie znika,
 * gdy patrzymy na nią „z boku". Bufory mają stały rozmiar, geometria i indeks
 * są alokowane raz; przy zmianie jakości skracamy tylko `limit` i drawRange.
 */
class Ribbon {
  /**
   * @param {number} cap        maksymalna liczba próbek
   * @param {number} halfWidth  połowa szerokości wstęgi u źródła [m]
   * @param {number} spread     o ile wstęga rozszerza się na końcu (mnożnik)
   * @param {number} life       czas życia próbki [s]
   * @param {THREE.Material} material materiał współdzielony
   */
  constructor(cap, halfWidth, spread, life, material) {
    this.cap = cap;
    this.limit = cap;
    this.halfWidth = halfWidth;
    this.spread = spread;
    this.life = life;

    this.centers = new Float32Array(cap * 3);
    this.age = new Float32Array(cap);
    this.amp = new Float32Array(cap);
    this.count = 0;
    this.head = -1;

    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(cap * 2 * 3);
    this.colors = new Float32Array(cap * 2 * 4); // RGBA — alfa z wierzchołków
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 4));

    const idx = new Uint16Array((cap - 1) * 6);
    for (let i = 0; i < cap - 1; i++) {
      const v = i * 2;
      const o = i * 6;
      idx[o] = v;
      idx[o + 1] = v + 1;
      idx[o + 2] = v + 2;
      idx[o + 3] = v + 1;
      idx[o + 4] = v + 3;
      idx[o + 5] = v + 2;
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);

    this.geometry = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false; // wstęga wędruje po świecie, sfera byłaby nieaktualna
    this.mesh.renderOrder = ORDER_RIBBON;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false; // geometria jest już w układzie świata
  }

  setLimit(n) {
    this.limit = clamp(n | 0, 2, this.cap);
    if (this.count > this.limit) this.count = this.limit;
  }

  clear() {
    this.count = 0;
    this.head = -1;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }

  /** Zapisuje próbkę pod bieżącym `head`. */
  _write(x, y, z, amp) {
    const h = this.head * 3;
    this.centers[h] = x;
    this.centers[h + 1] = y;
    this.centers[h + 2] = z;
    this.age[this.head] = 0;
    this.amp[this.head] = amp;
  }

  /** Dokłada nową próbkę na końcu ring buffera. */
  _advance(x, y, z, amp) {
    this.head = this.head < 0 ? 0 : (this.head + 1) % this.cap;
    this._write(x, y, z, amp);
    if (this.count < this.limit) this.count++;
  }

  /**
   * Dokłada próbkę do wstęgi.
   *
   * Najnowsza próbka to „czubek" przyklejony do źródła — przesuwamy go co
   * klatkę. Nową, zakotwiczoną próbkę zapisujemy dopiero wtedy, gdy czubek
   * oddali się o `minSeg` od POPRZEDNIEJ próbki (a nie od samego siebie —
   * inaczej przy małym kroku na klatkę wstęga nigdy by nie urosła).
   */
  push(x, y, z, amp, minSeg) {
    if (this.count < 2) {
      this._advance(x, y, z, amp); // zakotwiczenie
      this._advance(x, y, z, amp); // czubek
      return;
    }

    this._write(x, y, z, amp); // czubek podąża za źródłem

    const prev = (this.head - 1 + this.cap) % this.cap;
    const dx = x - this.centers[prev * 3];
    const dy = y - this.centers[prev * 3 + 1];
    const dz = z - this.centers[prev * 3 + 2];
    if (dx * dx + dy * dy + dz * dz >= minSeg * minSeg) {
      this._advance(x, y, z, amp); // czubek staje się kotwicą, dokładamy nowy
    }
  }

  /** Starzenie próbek + przebudowa geometrii. Nic tu nie alokujemy. */
  update(dt, camX, camY, camZ) {
    if (this.count === 0) {
      if (this.mesh.visible) this.clear();
      return;
    }

    const cap = this.cap;
    const life = this.life;

    // starzenie tylko żywych próbek (najwyżej `limit` sztuk)
    for (let j = 0; j < this.count; j++) {
      const i = (this.head - j + cap) % cap;
      this.age[i] += dt;
    }

    // obcinamy najstarsze, które całkiem zgasły
    while (this.count > 0) {
      const t = (this.head - this.count + 1 + cap) % cap;
      if (this.age[t] >= life) this.count--;
      else break;
    }

    if (this.count < 2) {
      this.mesh.visible = false;
      this.geometry.setDrawRange(0, 0);
      return;
    }

    const pos = this.positions;
    const col = this.colors;
    const n = this.count;
    let maxAlpha = 0;

    for (let j = 0; j < n; j++) {
      const i = (this.head - n + 1 + j + cap) % cap;
      const b = i * 3;
      const cx = this.centers[b];
      const cy = this.centers[b + 1];
      const cz = this.centers[b + 2];

      // kierunek wstęgi w tym punkcie (różnica sąsiadów)
      const ip = (this.head - n + 1 + (j > 0 ? j - 1 : j) + cap) % cap;
      const iN = (this.head - n + 1 + (j < n - 1 ? j + 1 : j) + cap) % cap;
      _dir.set(
        this.centers[iN * 3] - this.centers[ip * 3],
        this.centers[iN * 3 + 1] - this.centers[ip * 3 + 1],
        this.centers[iN * 3 + 2] - this.centers[ip * 3 + 2]
      );
      if (_dir.lengthSq() < 1e-8) _dir.set(0, 0, 1);

      // bok = prostopadły do wstęgi i do kierunku patrzenia (billboard)
      _toCam.set(cx - camX, cy - camY, cz - camZ);
      _side.crossVectors(_dir, _toCam);
      if (_side.lengthSq() < 1e-8) _side.set(1, 0, 0);
      _side.normalize();

      const ageN = this.age[i] / life;
      const alpha = this.amp[i] * (1 - ageN) * (1 - ageN);
      // wstęga rozmywa się i rozszerza z wiekiem, a przy samym źródle jest wąska
      const w = this.halfWidth * (1 + this.spread * ageN) * (j === n - 1 ? 0.45 : 1);
      _side.multiplyScalar(w);

      const o = j * 6;
      pos[o] = cx - _side.x;
      pos[o + 1] = cy - _side.y;
      pos[o + 2] = cz - _side.z;
      pos[o + 3] = cx + _side.x;
      pos[o + 4] = cy + _side.y;
      pos[o + 5] = cz + _side.z;

      // miękkie wygaszenie na obu końcach wstęgi
      let taper = 1;
      if (j < 2) taper = j * 0.5;
      else if (j === n - 1) taper = 0.55;
      const a = alpha * taper;
      if (a > maxAlpha) maxAlpha = a;

      const c = j * 8;
      col[c] = 1; col[c + 1] = 1; col[c + 2] = 1; col[c + 3] = a;
      col[c + 4] = 1; col[c + 5] = 1; col[c + 6] = 1; col[c + 7] = a;
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.setDrawRange(0, (n - 1) * 6);
    this.mesh.visible = maxAlpha > 0.004;
  }

  dispose() {
    this.geometry.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  PULA CZĄSTEK — dym spod opon i kurz przy kołowaniu                 */
/* ------------------------------------------------------------------ */

/**
 * Jedna pula Points o stałym rozmiarze, obsługująca oba efekty.
 * Cząstka „martwa" ma alfa = 0 i jest odrzucana w shaderze (discard),
 * więc nie trzeba zmieniać liczby rysowanych punktów.
 *
 * Atrybut aTint miesza dwa kolory z uniformów: 0 = dym (szarobiały),
 * 1 = kurz spod kół (piaskowy).
 */
class ParticlePool {
  constructor(cap) {
    this.cap = cap;
    this.limit = cap;
    this.next = 0;
    this.alive = 0;

    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.size0 = new Float32Array(cap);
    this.grow = new Float32Array(cap);
    this.groundY = new Float32Array(cap);

    this.aSize = new Float32Array(cap);
    this.aAlpha = new Float32Array(cap);
    this.aTint = new Float32Array(cap);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.aSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.aAlpha, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(this.aTint, 1));
    geo.setDrawRange(0, cap);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uSmoke: { value: new THREE.Color(0.86, 0.87, 0.88) },
        uDust: { value: new THREE.Color(0.74, 0.67, 0.52) },
        uScale: { value: 900 }, // px na metr w odległości 1 m (przybliżenie)
      },
      // Fragmenty `logdepthbuf_*` są konieczne, żeby ten shader liczył głębokość
      // tak samo jak reszta sceny, gdy w rendererze włączony jest
      // `logarithmicDepthBuffer`. Bez nich cząsteczki zapisują zwykłe
      // `gl_FragCoord.z`, przegrywają test głębokości z terenem i znikają —
      // dym spod opon oraz kurz przy kołowaniu przestają być widoczne.
      // Przy wyłączonym buforze logarytmicznym te fragmenty rozwijają się
      // do pustego kodu, więc dodanie ich nic nie kosztuje.
      vertexShader: [
        '#include <common>',
        '#include <logdepthbuf_pars_vertex>',
        'attribute float aSize;',
        'attribute float aAlpha;',
        'attribute float aTint;',
        'uniform float uScale;',
        'varying float vAlpha;',
        'varying float vTint;',
        'void main() {',
        '  vAlpha = aAlpha;',
        '  vTint = aTint;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  float d = max(1.0, -mv.z);',
        '  gl_PointSize = clamp(aSize * uScale / d, 1.0, 140.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  #include <logdepthbuf_vertex>',
        '}',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <logdepthbuf_pars_fragment>',
        'uniform vec3 uSmoke;',
        'uniform vec3 uDust;',
        'varying float vAlpha;',
        'varying float vTint;',
        'void main() {',
        '  #include <logdepthbuf_fragment>',
        '  vec2 d = gl_PointCoord - vec2(0.5);',
        '  float r = length(d);',
        '  float a = smoothstep(0.5, 0.08, r) * vAlpha;',
        '  if (a <= 0.004) discard;',
        '  gl_FragColor = vec4(mix(uSmoke, uDust, vTint), a);',
        '}',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.geometry = geo;
    this.material = mat;
    this.points = new THREE.Points(geo, mat);
    this.points.name = 'vfxParticles';
    this.points.frustumCulled = false;
    this.points.renderOrder = ORDER_PARTICLE;
    this.points.visible = false;
    this.points.matrixAutoUpdate = false;
  }

  setLimit(n) {
    this.limit = clamp(n | 0, 8, this.cap);
  }

  /** Wystrzeliwuje jedną cząstkę. Przy pełnej puli nadpisuje najstarszą. */
  spawn(x, y, z, vx, vy, vz, size, grow, life, tint, groundY) {
    const i = this.next;
    this.next = (this.next + 1) % this.limit;

    const b = i * 3;
    this.pos[b] = x;
    this.pos[b + 1] = y;
    this.pos[b + 2] = z;
    this.vel[b] = vx;
    this.vel[b + 1] = vy;
    this.vel[b + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size0[i] = size;
    this.grow[i] = grow;
    this.groundY[i] = groundY;
    this.aTint[i] = tint;
    this.aSize[i] = size;
    this.aAlpha[i] = 1;
    this.points.visible = true;
  }

  update(dt) {
    let any = false;
    const n = this.cap;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) {
        if (this.aAlpha[i] !== 0) this.aAlpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.life[i] = 0;
        this.aAlpha[i] = 0;
        continue;
      }
      any = true;

      const b = i * 3;
      this.pos[b] += this.vel[b] * dt;
      this.pos[b + 1] += this.vel[b + 1] * dt;
      this.pos[b + 2] += this.vel[b + 2] * dt;

      // opór powietrza + lekka wyporność dymu
      const drag = 1 - clamp(1.6 * dt, 0, 0.9);
      this.vel[b] *= drag;
      this.vel[b + 2] *= drag;
      this.vel[b + 1] = this.vel[b + 1] * drag + 0.9 * dt;

      // kłąb nie wchodzi pod nawierzchnię
      if (this.pos[b + 1] < this.groundY[i]) {
        this.pos[b + 1] = this.groundY[i];
        this.vel[b + 1] = Math.abs(this.vel[b + 1]) * 0.3;
      }

      const t = this.life[i] / this.maxLife[i];
      this.aSize[i] = this.size0[i] * (1 + this.grow[i] * (1 - t));
      this.aAlpha[i] = t * t * 0.75;
    }

    this.points.visible = any;
    if (!any) return;

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    this.geometry.attributes.aTint.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.aAlpha.fill(0);
    this.next = 0;
    this.points.visible = false;
    this.geometry.attributes.aAlpha.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  MODUŁ                                                              */
/* ------------------------------------------------------------------ */

/**
 * @param {THREE.Scene} scene scena, do której trafiają wszystkie efekty
 */
export function createVfx(scene) {
  /* ---------------- zasoby współdzielone ---------------- */

  const glowTex = makeGlowTexture(64);

  const matRibbonWing = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const matRibbonContrail = new THREE.MeshBasicMaterial({
    color: 0xeef4ff,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const matCone = new THREE.MeshBasicMaterial({
    color: 0xfff3d0,
    vertexColors: true, // alfa snopu zapisana w wierzchołkach geometrii stożka
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const matPool = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0xffeec4,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const matStrobe = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const matBeacon = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xff2a10,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const matEngineGlow = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xff7b24,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const materials = [
    matRibbonWing, matRibbonContrail, matCone, matPool,
    matStrobe, matBeacon, matEngineGlow,
  ];

  /* ---------------- korzenie w scenie ---------------- */

  // wszystko zakotwiczone w świecie (wstęgi, cząstki, plama na pasie)
  const worldRoot = new THREE.Group();
  worldRoot.name = 'vfxWorld';
  worldRoot.matrixAutoUpdate = false;
  scene.add(worldRoot);

  // „przyklejone" do samolotu, ale nadal dziecko sceny — co klatkę kopiujemy
  // transformację maszyny, dzięki czemu nie dotykamy jej grupy
  const follow = new THREE.Group();
  follow.name = 'vfxFollow';
  follow.visible = false;
  scene.add(follow);

  /* ---------------- wstęgi ---------------- */

  const wingRibbons = [
    new Ribbon(WING_CAP, 1, 2.2, WING_LIFE, matRibbonWing),
    new Ribbon(WING_CAP, 1, 2.2, WING_LIFE, matRibbonWing),
  ];
  for (const r of wingRibbons) {
    r.mesh.name = 'vfxWingVortex';
    worldRoot.add(r.mesh);
  }

  const contrails = [];
  for (let i = 0; i < MAX_CONTRAILS; i++) {
    const r = new Ribbon(CONTRAIL_CAP, 1, 5, CONTRAIL_LIFE, matRibbonContrail);
    r.mesh.name = 'vfxContrail';
    contrails.push(r);
    worldRoot.add(r.mesh);
  }

  /* ---------------- cząstki ---------------- */

  const particles = new ParticlePool(PARTICLE_CAP);
  worldRoot.add(particles.points);

  /* ---------------- plama światła na pasie ---------------- */

  const poolGeo = new THREE.CircleGeometry(1, 20);
  poolGeo.rotateX(-Math.PI / 2);
  const lightPool = new THREE.Mesh(poolGeo, matPool);
  lightPool.name = 'vfxLightPool';
  lightPool.renderOrder = ORDER_POOL;
  lightPool.visible = false;
  worldRoot.add(lightPool);

  /* ---------------- obiekty przy samolocie ---------------- */

  const cones = [];       // reflektory lądowania
  const strobes = [];     // błyski na końcówkach skrzydeł
  const engineGlows = []; // żar z dysz
  let beaconSprite = null;

  let coneGeo = null; // geometria zależna od rozpiętości — tworzona w setAircraft

  /* ---------------- stan ---------------- */

  let aircraft = null;      // THREE.Group z modelem
  let buffetGroup = null;   // podgrupa, którą trzęsiemy przy przeciągnięciu
  let spec = null;
  let anchors = null;       // punkty emisji w układzie modelu
  let quality = QUALITY.high;
  let qualityName = 'high';
  let night = false;
  let time = 0;
  let dustTimer = 0;
  let buffetAmount = 0;

  // prealokowany szum — zero Math.random() w update()
  const rng = makeRng(0x5eed1a7);
  const NOISE_LEN = 1024;
  const noise = new Float32Array(NOISE_LEN);
  for (let i = 0; i < NOISE_LEN; i++) noise[i] = rng() * 2 - 1;
  let noiseIdx = 0;
  function rnd() {
    noiseIdx = (noiseIdx + 1) % NOISE_LEN;
    return noise[noiseIdx];
  }

  /* ------------------------------------------------------------------ */
  /*  Punkty emisji wyliczone ze specyfikacji samolotu                   */
  /* ------------------------------------------------------------------ */

  /**
   * Odtwarzamy rozmieszczenie elementów dokładnie tak, jak robi to
   * buildAircraftModel() w aircraft.js (skrzydło przesunięte o
   * -rootChord*0.15, silniki na ułamkach połowy rozpiętości itd.).
   */
  function computeAnchors(s) {
    const W = s.wing;
    const B = s.body;
    const halfSpan = W.span / 2;
    const wingZ = -W.rootChord * 0.15;

    // końcówki skrzydeł — krawędź spływu na samym koniuszku
    const tipZ = wingZ + W.sweep + W.tipChord;
    const tips = [
      { x: -halfSpan * 0.99, y: W.y + 0.25, z: tipZ },
      { x: halfSpan * 0.99, y: W.y + 0.25, z: tipZ },
    ];

    // dysze silników
    const nozzles = [];
    for (const frac of s.engines.positions) {
      for (const side of [-1, 1]) {
        const ex = side * halfSpan * frac * 2;
        const sweepAtX = (Math.abs(ex) / halfSpan) * W.sweep;
        const zc = wingZ + sweepAtX - s.engines.length * 0.35;
        nozzles.push({
          x: ex,
          y: W.y + s.engines.y,
          z: zc + s.engines.length / 2 + 0.4,
        });
      }
    }

    // koła główne — punkt styku z nawierzchnią (origin modelu jest
    // gear.height nad ziemią, gdy maszyna stoi na kołach)
    const mainSpread = B.radius * 1.5;
    const wheels = [
      { x: -mainSpread, y: -s.gear.height, z: W.rootChord * 0.25 },
      { x: mainSpread, y: -s.gear.height, z: W.rootChord * 0.25 },
    ];

    // reflektory lądowania — przy nasadzie skrzydła, na krawędzi natarcia
    const lamps = [
      { x: -halfSpan * 0.2, y: W.y, z: wingZ - 0.2 },
      { x: halfSpan * 0.2, y: W.y, z: wingZ - 0.2 },
    ];

    return {
      tips,
      nozzles,
      wheels,
      lamps,
      beacon: { x: 0, y: B.radius + 0.6, z: 0 },
      // szerokość wstęg i odstęp próbek skalują się z wielkością maszyny
      wingHalfWidth: Math.max(0.35, W.span * 0.012),
      wingMinSeg: Math.max(2.5, W.span * 0.05),
      contrailHalfWidth: Math.max(0.5, s.engines.radius * 0.5),
      contrailMinSeg: Math.max(18, W.span * 0.3),
      strobeSize: Math.max(2.5, W.span * 0.05),
      glowSize: s.engines.radius * 1.9,
      beaconSize: Math.max(2, B.radius * 0.7),
      coneLength: Math.max(70, W.span * 1.4),
      coneRadius: Math.max(6, W.span * 0.085),
      poolRadius: Math.max(30, W.span * 0.6),
      bodyLength: B.length,
    };
  }

  /** Stożek reflektora: wierzchołek w (0,0,0), snop biegnie w -Z. */
  function buildConeGeometry(length, radius) {
    const geo = new THREE.ConeGeometry(radius, length, 12, 1, true);
    geo.rotateX(Math.PI / 2);      // oś +Y -> +Z
    geo.translate(0, 0, -length / 2); // wierzchołek w origin, podstawa w -Z
    // alfa w wierzchołkach: jasno przy lampie, nic przy końcu snopu
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const t = clamp(-pos.getZ(i) / length, 0, 1);
      const a = (1 - t) * (1 - t);
      col[i * 4] = 1;
      col[i * 4 + 1] = 1;
      col[i * 4 + 2] = 1;
      col[i * 4 + 3] = a;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    geo.computeBoundingSphere();
    return geo;
  }

  /** Usuwa obiekty zbudowane pod poprzedni samolot. */
  function clearAircraftObjects() {
    for (const c of cones) follow.remove(c);
    for (const s of strobes) follow.remove(s);
    for (const g of engineGlows) follow.remove(g);
    if (beaconSprite) follow.remove(beaconSprite);
    cones.length = 0;
    strobes.length = 0;
    engineGlows.length = 0;
    beaconSprite = null;
    if (coneGeo) {
      coneGeo.dispose();
      coneGeo = null;
    }
  }

  /** Przywraca dzieci z podgrupy drgań z powrotem do grupy samolotu. */
  function detachBuffet() {
    if (!buffetGroup) return;
    if (aircraft) {
      buffetGroup.position.set(0, 0, 0);
      buffetGroup.rotation.set(0, 0, 0);
      while (buffetGroup.children.length) aircraft.add(buffetGroup.children[0]);
      aircraft.remove(buffetGroup);
    }
    buffetGroup = null;
  }

  /**
   * Podpina model samolotu.
   *
   * Dzieci grupy przenosimy do podgrupy `vfxBuffet` — dzięki temu drgania
   * przeciągnięcia ruszają samym modelem, a pozycja i obrót `aircraftGroup`
   * (ustawiane co klatkę przez main.js i czytane przez cameraRig) pozostają
   * nietknięte. Referencje typu `model.gearGroup` dalej działają, bo to te
   * same obiekty — zmienia się tylko ich rodzic.
   *
   * @param {THREE.Group} group grupa z modelem (albo null, by odpiąć)
   * @param {object} aircraftSpec specyfikacja z aircraft.js
   */
  function setAircraft(group, aircraftSpec) {
    detachBuffet();
    clearAircraftObjects();
    resetTrails();

    aircraft = group || null;
    spec = aircraftSpec || null;

    if (!aircraft || !spec) {
      follow.visible = false;
      return;
    }

    anchors = computeAnchors(spec);

    // podgrupa do drgań
    buffetGroup = new THREE.Group();
    buffetGroup.name = 'vfxBuffet';
    while (aircraft.children.length) buffetGroup.add(aircraft.children[0]);
    aircraft.add(buffetGroup);

    // wstęgi: szerokość i czas życia zależne od wielkości maszyny
    for (const r of wingRibbons) r.halfWidth = anchors.wingHalfWidth;
    for (const r of contrails) r.halfWidth = anchors.contrailHalfWidth;

    // reflektory lądowania
    coneGeo = buildConeGeometry(anchors.coneLength, anchors.coneRadius);
    for (const l of anchors.lamps) {
      const cone = new THREE.Mesh(coneGeo, matCone);
      cone.name = 'vfxLandingLight';
      cone.position.set(l.x, l.y, l.z);
      cone.rotation.x = -0.16; // snop lekko w dół
      cone.renderOrder = ORDER_CONE;
      cone.visible = false;
      follow.add(cone);
      cones.push(cone);
    }

    // stroboskopy na końcówkach skrzydeł
    for (const t of anchors.tips) {
      const s = new THREE.Sprite(matStrobe);
      s.name = 'vfxStrobe';
      s.position.set(t.x, t.y, t.z);
      s.renderOrder = ORDER_SPRITE;
      s.visible = false;
      follow.add(s);
      strobes.push(s);
    }

    // czerwona lampa przeciwkolizyjna na grzbiecie kadłuba
    beaconSprite = new THREE.Sprite(matBeacon);
    beaconSprite.name = 'vfxBeacon';
    beaconSprite.position.set(anchors.beacon.x, anchors.beacon.y, anchors.beacon.z);
    beaconSprite.renderOrder = ORDER_SPRITE;
    beaconSprite.visible = false;
    follow.add(beaconSprite);

    // żar z dysz
    for (const n of anchors.nozzles) {
      const g = new THREE.Sprite(matEngineGlow);
      g.name = 'vfxEngineGlow';
      g.position.set(n.x, n.y, n.z);
      g.renderOrder = ORDER_SPRITE;
      g.visible = false;
      follow.add(g);
      engineGlows.push(g);
    }

    applyQuality();
    follow.visible = true;
  }

  /* ------------------------------------------------------------------ */
  /*  Jakość                                                             */
  /* ------------------------------------------------------------------ */

  function applyQuality() {
    for (const r of wingRibbons) r.setLimit(quality.wing);
    for (const r of contrails) {
      if (quality.contrails) {
        r.setLimit(quality.contrail);
      } else {
        r.clear();
        r.mesh.visible = false;
      }
    }
    particles.setLimit(quality.particles);
    if (!quality.dust) dustTimer = 0;
  }

  function resetTrails() {
    for (const r of wingRibbons) r.clear();
    for (const r of contrails) r.clear();
    particles.clear();
    lightPool.visible = false;
    matPool.opacity = 0;
    buffetAmount = 0;
    dustTimer = 0;
  }

  /* ------------------------------------------------------------------ */
  /*  Emisja cząstek                                                     */
  /* ------------------------------------------------------------------ */

  /** Punkt modelu -> świat (korzysta z macierzy odświeżonej w update()). */
  function toWorld(out, p) {
    return out.set(p.x, p.y, p.z).applyMatrix4(aircraft.matrixWorld);
  }

  /**
   * Dym spod opon przy przyziemieniu.
   * @param {number} hardness twardość przyziemienia 0..1
   * @param {THREE.Vector3} [position] pozycja samolotu w chwili kontaktu
   */
  function touchdown(hardness, position) {
    const h = clamp(hardness || 0, 0, 1);
    if (h <= 0.01) return;

    const count = Math.round(12 + h * (quality.particles > 60 ? 58 : 28));
    const sizeBase = (spec ? spec.gear.height : 4) * (0.35 + h * 0.5);

    // przyziemienie wypada w trakcie kroku fizyki — odświeżamy macierz i osie,
    // żeby dym poszedł w tę stronę, w którą maszyna faktycznie jedzie
    if (aircraft) {
      aircraft.updateWorldMatrix(true, false);
      _fwd.set(0, 0, -1).applyQuaternion(aircraft.quaternion);
      _right.set(1, 0, 0).applyQuaternion(aircraft.quaternion);
    }

    // podstawa: dwa punkty styku kół głównych
    for (let k = 0; k < count; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      let px;
      let py;
      let pz;
      let gy;

      if (aircraft && anchors) {
        const w = anchors.wheels[side < 0 ? 0 : 1];
        toWorld(_v1, w);
        px = _v1.x;
        py = _v1.y;
        pz = _v1.z;
      } else if (position) {
        px = position.x;
        py = position.y - (spec ? spec.gear.height : 0);
        pz = position.z;
      } else {
        return;
      }
      gy = py;

      // kierunek rozchodzenia: na boki i do tyłu względem maszyny
      const spread = 2 + h * 9;
      const vx = _right.x * side * (1.5 + h * 5) + rnd() * spread * 0.4 - _fwd.x * (4 + h * 10);
      const vz = _right.z * side * (1.5 + h * 5) + rnd() * spread * 0.4 - _fwd.z * (4 + h * 10);
      const vy = 1.5 + h * 4 + Math.abs(rnd()) * 2;

      particles.spawn(
        px + rnd() * 1.5,
        py + 0.2 + Math.abs(rnd()) * 0.8,
        pz + rnd() * 1.5,
        vx,
        vy,
        vz,
        sizeBase * (0.7 + Math.abs(rnd()) * 0.6),
        2.5 + h * 2,
        1.6 + h * 0.9, // ~2,5 s przy twardym przyziemieniu
        0.25,          // prawie czysty dym, lekko przybrudzony
        gy
      );
    }
  }

  /** Delikatny kurz spod kół przy kołowaniu / rozbiegu. */
  function emitTaxiDust(dt, speed) {
    dustTimer += dt;
    if (dustTimer < DUST_INTERVAL) return;
    dustTimer = 0;

    const f = clamp((speed - DUST_MIN_SPEED) / 60, 0, 1);
    const size = (spec ? spec.gear.height : 4) * (0.18 + f * 0.3);

    for (let side = 0; side < 2; side++) {
      toWorld(_v1, anchors.wheels[side]);
      particles.spawn(
        _v1.x + rnd() * 0.8,
        _v1.y + 0.15,
        _v1.z + rnd() * 0.8,
        -_fwd.x * (1 + f * 5) + rnd() * 1.2,
        0.6 + f * 1.2,
        -_fwd.z * (1 + f * 5) + rnd() * 1.2,
        size,
        2,
        0.7 + f * 0.6,
        1, // kolor kurzu
        _v1.y
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Pętla                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * @param {number} dt czas klatki [s]
   * @param {object} flight instancja FlightModel (może być null)
   * @param {THREE.Camera} camera aktywna kamera
   */
  function update(dt, flight, camera) {
    const d = clamp(dt || 0, 0, MAX_DT);
    time += d;

    if (camera) _camPos.copy(camera.position);

    /* --- bez samolotu tylko wygaszamy to, co zostało w powietrzu --- */
    if (!aircraft || !spec || !flight) {
      follow.visible = false;
      for (const r of wingRibbons) r.update(d, _camPos.x, _camPos.y, _camPos.z);
      for (const r of contrails) r.update(d, _camPos.x, _camPos.y, _camPos.z);
      particles.update(d);
      lightPool.visible = false;
      return;
    }

    follow.visible = true;

    // macierz świata samolotu — main.js ustawił właśnie pozycję i obrót
    aircraft.updateWorldMatrix(true, false);
    aircraft.matrixWorld.decompose(follow.position, follow.quaternion, _scaleTmp);
    follow.updateMatrix();
    follow.updateMatrixWorld(true);

    _fwd.set(0, 0, -1).applyQuaternion(follow.quaternion);
    _right.set(1, 0, 0).applyQuaternion(follow.quaternion);

    const speed = flight.speed || 0;
    const bank = flight.bank || 0;
    const spool = clamp(flight.spool || 0, 0, 1);
    const onGround = !!flight.onGround;
    const altAGL = typeof flight.altitudeAGL === 'number' ? flight.altitudeAGL : 0;
    const stallEff =
      (typeof flight.stallSpeedEffective === 'number' && flight.stallSpeedEffective) ||
      spec.perf.stallSpeed;

    /* ---------- 1. SMUGI Z KOŃCÓWEK SKRZYDEŁ ---------- */
    // duży współczynnik siły nośnej = mała prędkość względem przeciągnięcia
    // albo ciasny zakręt (duży przechył)
    let vortex = 0;
    if (!onGround && speed > 8) {
      vortex = clamp(
        ((stallEff * 1.6) / Math.max(speed, 1)) * (1 + Math.abs(bank) * 1.2) - 0.7,
        0,
        1
      );
      // tuż nad ziemią efekt przygasa (efekt przypowierzchniowy)
      if (altAGL < 25) vortex *= clamp(altAGL / 25, 0, 1);
    }

    if (vortex > 0.05) {
      for (let i = 0; i < 2; i++) {
        toWorld(_v1, anchors.tips[i]);
        wingRibbons[i].push(_v1.x, _v1.y, _v1.z, vortex * 0.75, anchors.wingMinSeg);
      }
    }
    for (const r of wingRibbons) r.update(d, _camPos.x, _camPos.y, _camPos.z);

    /* ---------- 2. SMUGI KONDENSACYJNE ---------- */
    if (quality.contrails) {
      let trail = 0;
      if (!onGround && flight.position && flight.position.y > CONTRAIL_MIN_ALT) {
        const alt = clamp((flight.position.y - CONTRAIL_MIN_ALT) / CONTRAIL_FADE_BAND, 0, 1);
        trail = alt * clamp(0.3 + spool * 0.8, 0, 1);
      }
      const n = Math.min(anchors.nozzles.length, contrails.length);
      if (trail > 0.04) {
        for (let i = 0; i < n; i++) {
          toWorld(_v1, anchors.nozzles[i]);
          contrails[i].push(_v1.x, _v1.y, _v1.z, trail * 0.8, anchors.contrailMinSeg);
        }
      }
      for (const r of contrails) r.update(d, _camPos.x, _camPos.y, _camPos.z);
    }

    /* ---------- 4. KURZ PRZY KOŁOWANIU ---------- */
    if (quality.dust && onGround && speed > DUST_MIN_SPEED) emitTaxiDust(d, speed);
    particles.update(d);

    /* ---------- 5. REFLEKTORY LĄDOWANIA ---------- */
    const lightsOn = night && !!flight.gearDown;
    for (const c of cones) c.visible = lightsOn;
    if (lightsOn) {
      // snop gaśnie wysoko — bez mgły nie ma czego oświetlać
      matCone.opacity = 0.38 * clamp(1 - altAGL / (LIGHT_POOL_MAX_AGL * 2.5), 0.25, 1);

      // plama na terenie przed samolotem
      const ahead = clamp(60 + altAGL * 1.6, 60, 320);
      const px = follow.position.x + _fwd.x * ahead;
      const pz = follow.position.z + _fwd.z * ahead;
      const gy = terrainHeight(px, pz);
      const fade = clamp(1 - altAGL / LIGHT_POOL_MAX_AGL, 0, 1);
      if (fade > 0.02) {
        lightPool.position.set(px, gy + 0.6, pz);
        lightPool.scale.setScalar(anchors.poolRadius * (0.6 + altAGL / 260));
        matPool.opacity = 0.5 * fade * fade;
        lightPool.visible = true;
      } else {
        lightPool.visible = false;
      }
    } else {
      lightPool.visible = false;
    }

    /* ---------- 6. STROBOSKOPY I LAMPA PRZECIWKOLIZYJNA ---------- */
    const ts = time % STROBE_PERIOD;
    const flash = ts < STROBE_ON || (ts > STROBE_GAP && ts < STROBE_GAP + STROBE_ON);
    const haloMul = night && quality.halo ? 2.1 : 1;
    const strobeScale = anchors.strobeSize * haloMul;
    for (const s of strobes) {
      s.visible = flash;
      if (flash) s.scale.set(strobeScale, strobeScale, 1);
    }
    matStrobe.opacity = night ? 1 : 0.85;

    if (beaconSprite) {
      const tb = (time % BEACON_PERIOD) / BEACON_PERIOD;
      const pulse = Math.pow(Math.max(0, Math.sin(tb * Math.PI)), 6);
      const bs = anchors.beaconSize * (1 + pulse * 0.8) * haloMul;
      beaconSprite.visible = pulse > 0.02;
      beaconSprite.scale.set(bs, bs, 1);
      matBeacon.opacity = clamp(pulse * (night ? 1 : 0.8), 0, 1);
    }

    /* ---------- 7. ŻAR SILNIKÓW ---------- */
    const heat = clamp((spool - 0.78) / 0.22, 0, 1);
    const glowOn = heat > 0.02;
    matEngineGlow.opacity = heat * 0.75;
    for (const g of engineGlows) {
      g.visible = glowOn;
      if (glowOn) {
        const s = anchors.glowSize * (0.6 + heat * 0.8);
        g.scale.set(s, s, 1);
      }
    }

    /* ---------- 8. DRGANIA PRZY PRZECIĄGNIĘCIU ---------- */
    let depth = 0;
    if (flight.stalled && !onGround) {
      depth = clamp(1 - (speed * speed) / (stallEff * stallEff), 0, 1);
    }
    // wygładzamy, żeby drgania narastały i opadały płynnie
    buffetAmount += (depth - buffetAmount) * clamp(d * 6, 0, 1);
    if (buffetGroup) {
      if (buffetAmount > 0.005) {
        const amp = buffetAmount * anchors.bodyLength * 0.006;
        buffetGroup.position.set(
          wobble(time * 2.3) * amp,
          wobble(time * 3.1 + 11) * amp * 1.4,
          0
        );
        buffetGroup.rotation.z = wobble(time * 1.9 + 5) * buffetAmount * 0.022;
        buffetGroup.rotation.x = wobble(time * 2.7 + 2) * buffetAmount * 0.012;
      } else if (buffetGroup.position.lengthSq() !== 0 || buffetGroup.rotation.z !== 0) {
        buffetGroup.position.set(0, 0, 0);
        buffetGroup.rotation.set(0, 0, 0);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /*  API                                                                */
  /* ------------------------------------------------------------------ */

  /** Noc: reflektory lądowania + halo wokół świateł. */
  function setNight(value) {
    night = !!value;
    if (!night) {
      for (const c of cones) c.visible = false;
      lightPool.visible = false;
      matPool.opacity = 0;
    }
  }

  /** 'low' | 'medium' | 'high' — 'low' wyłącza najdroższe efekty. */
  function setQuality(name) {
    const q = QUALITY[name];
    if (!q) return;
    quality = q;
    qualityName = name;
    applyQuality();
  }

  /** Czyści ślady (np. przy restarcie lotu), zachowując podpięty model. */
  function reset() {
    resetTrails();
    time = 0;
    noiseIdx = 0;
    if (buffetGroup) {
      buffetGroup.position.set(0, 0, 0);
      buffetGroup.rotation.set(0, 0, 0);
    }
  }

  /** Zwalnia wszystkie geometrie, materiały i tekstury modułu. */
  function dispose() {
    detachBuffet();
    clearAircraftObjects();

    for (const r of wingRibbons) {
      worldRoot.remove(r.mesh);
      r.dispose();
    }
    for (const r of contrails) {
      worldRoot.remove(r.mesh);
      r.dispose();
    }

    worldRoot.remove(particles.points);
    particles.dispose();

    worldRoot.remove(lightPool);
    poolGeo.dispose();

    for (const m of materials) m.dispose();
    glowTex.dispose();

    follow.clear();
    worldRoot.clear();
    scene.remove(follow);
    scene.remove(worldRoot);

    aircraft = null;
    spec = null;
    anchors = null;
  }

  // start: pełna jakość, dzień
  applyQuality();

  return {
    setAircraft,
    update,
    touchdown,
    setNight,
    setQuality,
    reset,
    dispose,
    get quality() {
      return qualityName;
    },
    get night() {
      return night;
    },
  };
}
