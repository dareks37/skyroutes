/**
 * weather.js — pogoda i pora dnia jako NAKŁADKA na świat zbudowany w world.js.
 *
 * Moduł nic nie przepisuje: znajduje w scenie gotowe obiekty (kopułę nieba,
 * światła, mgłę, chmury, wodę, grupy lotnisk) i modyfikuje ich parametry.
 * Dokłada od siebie tylko to, czego w świecie nie ma: gwiazdy, światła
 * miasteczek, poświaty nad lotniskami, warstwę chmur i deszcz.
 *
 * Kontrakt:
 *   const weather = createWeather(scene, world);
 *   weather.setPreset('noc');
 *   weather.setWind({ directionDeg, speedMs, gusts });
 *   weather.randomWind(seed);
 *   weather.getWindAt(altitudeAGL)              -> { x, z, speed }
 *   weather.getCrosswindFor(headingDeg, altAGL) -> { headwind, crosswind }
 *   weather.update(dt, camera, flight, elapsed);
 *   weather.preset / weather.visibility / weather.describe() / weather.dispose();
 *
 * Układ świata (za airports.js): +X = wschód, -Z = północ, +Y = w górę.
 * Kurs w stopniach: 0 = północ, 90 = wschód; wektor = (sin h, 0, -cos h).
 *
 * Wydajność: gwiazdy = jeden Points, światła miast i poświaty = InstancedMesh,
 * deszcz = jeden LineSegments z przewijanym buforem. W pętli klatek nie ma
 * ani jednej alokacji i ani jednego wywołania Math.random().
 */

import * as THREE from 'three';
import { WORLD_SIZE, terrainHeight } from './terrain.js';
import { AIRPORTS } from './airports.js';

/* ------------------------------------------------------------------ */
/*  Stałe                                                              */
/* ------------------------------------------------------------------ */

const MS_TO_KT = 1.94384;

const SUN_DIST = 20000;      // odległość „słońca" od środka świata
const MIN_SUN_ELEV = 1.5;    // poniżej tego kąta światło kierunkowe świeciłoby od dołu
const TRANSITION = 2.0;      // czas płynnego przejścia między presetami [s]

/** FogExp2: dla gęstości FOG_K / widzialność mgła pochłania ~95 % na dystansie widzialności. */
const FOG_K = 1.73;

const WIND_REF_H = 10;       // wysokość odniesienia prędkości wiatru [m] (jak w METAR)
const WIND_EXP = 0.14;       // wykładnik profilu potęgowego warstwy przyziemnej
const WIND_MAX_FACTOR = 2.6; // sufit wzmocnienia wiatru z wysokością

const STAR_COUNT = 650;
const STAR_RADIUS = 30000;   // mniej niż camera.far (70 000) — inaczej gwiazdy by się obcięły

const CITY_CLUSTERS = 26;
const CITY_LIGHT_COUNT = 840;
const CITY_MIN_H = 5;        // nie stawiamy miasteczek w wodzie
const CITY_MAX_H = 400;      // ani wysoko w górach

const RAIN_COUNT = 900;
const RAIN_BOX = 70;         // połowa boku sześcianu deszczu wokół kamery [m]
const RAIN_STREAK_T = 0.25;  // długość kreski = prędkość * ten czas [s]

const OVERCAST_Y = 2800;
const OVERCAST_SIZE = 70000;

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                         */
/* ------------------------------------------------------------------ */

/** Deterministyczny RNG (mulberry32) — ten sam seed zawsze daje ten sam świat. */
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

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Canvas bywa niedostępny (testy w Node) — wtedy po prostu pracujemy bez tekstur. */
function newCanvas(w, h) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    return cv.getContext && cv.getContext('2d') ? cv : null;
  } catch (e) {
    return null;
  }
}

/** Miękka, okrągła poświata — baza świateł miast i halo nad lotniskami. */
function makeGlowTexture(coreStop) {
  const S = 128;
  const cv = newCanvas(S, S);
  if (!cv) return null;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(coreStop, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Kafelkowalna tekstura zwartej warstwy chmur. Plamy rysujemy dziewięć razy,
 * przesunięte o ±S, więc brzegi obrazu się schodzą i nie widać szwów.
 */
function makeOvercastTexture() {
  const S = 256;
  const cv = newCanvas(S, S);
  if (!cv) return null;
  const g = cv.getContext('2d');

  g.fillStyle = 'rgba(255,255,255,0.58)';
  g.fillRect(0, 0, S, S);

  const rng = makeRng(0x0c10d);
  for (let i = 0; i < 110; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 12 + rng() * 40;
    const a = 0.05 + rng() * 0.16;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = x + dx * S;
        const cy = y + dy * S;
        if (cx < -r || cx > S + r || cy < -r || cy > S + r) continue;
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Presety pory dnia i pogody                                         */
/* ------------------------------------------------------------------ */

/**
 * Każdy preset to spójny zestaw: słońce (kąt, barwa, moc), światło nieba,
 * gradient kopuły, mgła/widzialność, barwa chmur i wody oraz domyślny wiatr.
 *   night  — ile świeci się świateł miast i halo nad lotniskami (0..1)
 *   stars  — widoczność gwiazd (0..1)
 *   overcast — krycie warstwy chmur nad głową (0..1)
 *   rain   — intensywność opadu (0..1)
 *   storm  — czy dopuszczamy błyskawice (0..1, interpolowane)
 */
const PRESETY = {
  swit: {
    label: 'Świt',
    sun: { elev: 4, azim: 95, color: 0xff9d5c, intensity: 0.8 },
    hemi: { sky: 0xffb98a, ground: 0x2b3340, intensity: 0.55 },
    amb: { color: 0xa9bcd8, intensity: 0.2 },
    sky: { top: 0x2a4a86, horizon: 0xffb27a, exponent: 0.46 },
    fog: 0xd9b394,
    visibility: 20000,
    cloud: { tint: 0xffc6a0, opacity: 0.86 },
    water: 0x37607f,
    night: 0.3,
    stars: 0.12,
    overcast: 0,
    rain: 0,
    storm: 0,
    wind: { speed: 3.0, gusts: 0.8 },
  },
  dzien: {
    label: 'Dzień',
    // wartości zgodne z domyślnym stanem world.js
    sun: { elev: 55, azim: 132, color: 0xfff0d8, intensity: 1.35 },
    hemi: { sky: 0xbcd6ea, ground: 0x3c4a33, intensity: 0.85 },
    amb: { color: 0xffffff, intensity: 0.18 },
    sky: { top: 0x1b4fa8, horizon: 0xbcd6ea, exponent: 0.62 },
    fog: 0xbcd6ea,
    // 51 km, nie 108 km: perspektywa powietrzna (blaknięcie dali) to główny
    // sygnał odległości dla oka. Przy 108 km mgła wychodzi tak rzadka, że
    // cofa korektę gęstości zrobioną w world.js i teren znów wygląda płasko.
    visibility: 51000,
    cloud: { tint: 0xffffff, opacity: 0.9 },
    water: 0x2f6f9e,
    night: 0,
    stars: 0,
    overcast: 0,
    rain: 0,
    storm: 0,
    wind: { speed: 5.0, gusts: 1.2 },
  },
  'zlota-godzina': {
    label: 'Złota godzina',
    sun: { elev: 8, azim: 255, color: 0xffb15e, intensity: 1.2 },
    hemi: { sky: 0xffcf9a, ground: 0x4a3c2a, intensity: 0.6 },
    amb: { color: 0xffd9b0, intensity: 0.16 },
    sky: { top: 0x2d5fa8, horizon: 0xffb066, exponent: 0.4 },
    fog: 0xf0b277,
    visibility: 45000,
    cloud: { tint: 0xffc98a, opacity: 0.9 },
    water: 0x3a5f7a,
    night: 0.05,
    stars: 0,
    overcast: 0,
    rain: 0,
    storm: 0,
    wind: { speed: 4.0, gusts: 1.0 },
  },
  zmierzch: {
    label: 'Zmierzch',
    sun: { elev: -3, azim: 272, color: 0x8f7fd0, intensity: 0.32 },
    hemi: { sky: 0x3a4d86, ground: 0x1b2030, intensity: 0.4 },
    amb: { color: 0x9aa8d8, intensity: 0.14 },
    sky: { top: 0x16204a, horizon: 0x7a4a7a, exponent: 0.5 },
    fog: 0x3d3a5c,
    visibility: 30000,
    cloud: { tint: 0x6a6a95, opacity: 0.8 },
    water: 0x24324f,
    night: 0.75,
    stars: 0.5,
    overcast: 0,
    rain: 0,
    storm: 0,
    wind: { speed: 4.5, gusts: 1.2 },
  },
  noc: {
    label: 'Noc',
    // „słońcem" jest tu księżyc: słabe, zimne światło z góry
    sun: { elev: 42, azim: 300, color: 0x9fb8ff, intensity: 0.2 },
    hemi: { sky: 0x16213d, ground: 0x0a0d14, intensity: 0.22 },
    amb: { color: 0x334466, intensity: 0.1 },
    sky: { top: 0x030711, horizon: 0x0c1830, exponent: 0.75 },
    fog: 0x08101f,
    visibility: 25000,
    cloud: { tint: 0x2a3550, opacity: 0.6 },
    water: 0x0d1a2b,
    night: 1,
    stars: 1,
    overcast: 0,
    rain: 0,
    storm: 0,
    wind: { speed: 3.5, gusts: 0.9 },
  },
  pochmurno: {
    label: 'Pochmurno',
    sun: { elev: 48, azim: 150, color: 0xc8cdd4, intensity: 0.5 },
    hemi: { sky: 0xb3bcc6, ground: 0x3a4238, intensity: 0.95 },
    amb: { color: 0xdfe6ee, intensity: 0.25 },
    sky: { top: 0x8a99a8, horizon: 0xb9c2c9, exponent: 0.8 },
    fog: 0xaab4bd,
    visibility: 14000,
    cloud: { tint: 0xb9c0c8, opacity: 0.95 },
    water: 0x3a5566,
    night: 0.1,
    stars: 0,
    overcast: 1,
    rain: 0.3,
    storm: 0,
    wind: { speed: 8.0, gusts: 2.5 },
  },
  mgla: {
    label: 'Mgła',
    sun: { elev: 30, azim: 120, color: 0xdfe4e6, intensity: 0.45 },
    hemi: { sky: 0xd4dadd, ground: 0x6a7069, intensity: 1.0 },
    amb: { color: 0xeef2f4, intensity: 0.35 },
    sky: { top: 0xb9c4c8, horizon: 0xd8dfe2, exponent: 0.9 },
    fog: 0xcfd7da,
    visibility: 1500,
    cloud: { tint: 0xd6dcdf, opacity: 0.9 },
    water: 0x6c8390,
    night: 0.15,
    stars: 0,
    overcast: 0.35,
    rain: 0,
    storm: 0,
    wind: { speed: 1.0, gusts: 0.2 },
  },
  burza: {
    label: 'Burza',
    sun: { elev: 35, azim: 200, color: 0x6e7786, intensity: 0.3 },
    hemi: { sky: 0x4a5360, ground: 0x1d2328, intensity: 0.45 },
    amb: { color: 0x7b8794, intensity: 0.16 },
    sky: { top: 0x1c2430, horizon: 0x4b5560, exponent: 0.7 },
    fog: 0x39414b,
    visibility: 3500,
    cloud: { tint: 0x59616c, opacity: 0.95 },
    water: 0x24333d,
    night: 0.45,
    stars: 0,
    overcast: 1,
    rain: 1,
    storm: 1,
    wind: { speed: 16.0, gusts: 7.0 },
  },
};

export const WEATHER_PRESETS = Object.keys(PRESETY);

/** Lista do zbudowania wyboru pogody w menu: [{ id, label }]. */
export const WEATHER_PRESET_LIST = WEATHER_PRESETS.map((id) => ({
  id,
  label: PRESETY[id].label,
}));

const DEFAULT_PRESET = 'dzien';

/* ------------------------------------------------------------------ */
/*  Stan interpolowany                                                 */
/* ------------------------------------------------------------------ */

function makeState() {
  return {
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunIntensity: 1,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 1,
    ambColor: new THREE.Color(),
    ambIntensity: 0.2,
    skyTop: new THREE.Color(),
    skyHorizon: new THREE.Color(),
    skyExponent: 0.62,
    fogColor: new THREE.Color(),
    invVis: 1 / 100000, // odwrotność widzialności — interpolacja w tej skali jest liniowa dla mgły
    cloudTint: new THREE.Color(),
    cloudOpacity: 0.9,
    waterColor: new THREE.Color(),
    night: 0,
    stars: 0,
    overcast: 0,
    rain: 0,
    storm: 0,
  };
}

/** Kierunek „ku słońcu" z kąta wzniesienia i azymutu (konwencja kursu). */
function dirFromAngles(elevDeg, azimDeg, out) {
  const e = THREE.MathUtils.degToRad(Math.max(elevDeg, MIN_SUN_ELEV));
  const a = THREE.MathUtils.degToRad(azimDeg);
  const c = Math.cos(e);
  return out.set(Math.sin(a) * c, Math.sin(e), -Math.cos(a) * c).normalize();
}

function stateFromPreset(p, out) {
  dirFromAngles(p.sun.elev, p.sun.azim, out.sunDir);
  out.sunColor.setHex(p.sun.color, THREE.SRGBColorSpace);
  out.sunIntensity = p.sun.intensity;
  out.hemiSky.setHex(p.hemi.sky, THREE.SRGBColorSpace);
  out.hemiGround.setHex(p.hemi.ground, THREE.SRGBColorSpace);
  out.hemiIntensity = p.hemi.intensity;
  out.ambColor.setHex(p.amb.color, THREE.SRGBColorSpace);
  out.ambIntensity = p.amb.intensity;
  out.skyTop.setHex(p.sky.top, THREE.SRGBColorSpace);
  out.skyHorizon.setHex(p.sky.horizon, THREE.SRGBColorSpace);
  out.skyExponent = p.sky.exponent;
  out.fogColor.setHex(p.fog, THREE.SRGBColorSpace);
  out.invVis = 1 / p.visibility;
  out.cloudTint.setHex(p.cloud.tint, THREE.SRGBColorSpace);
  out.cloudOpacity = p.cloud.opacity;
  out.waterColor.setHex(p.water, THREE.SRGBColorSpace);
  out.night = p.night;
  out.stars = p.stars;
  out.overcast = p.overcast;
  out.rain = p.rain;
  out.storm = p.storm;
  return out;
}

function copyState(dst, src) {
  dst.sunDir.copy(src.sunDir);
  dst.sunColor.copy(src.sunColor);
  dst.sunIntensity = src.sunIntensity;
  dst.hemiSky.copy(src.hemiSky);
  dst.hemiGround.copy(src.hemiGround);
  dst.hemiIntensity = src.hemiIntensity;
  dst.ambColor.copy(src.ambColor);
  dst.ambIntensity = src.ambIntensity;
  dst.skyTop.copy(src.skyTop);
  dst.skyHorizon.copy(src.skyHorizon);
  dst.skyExponent = src.skyExponent;
  dst.fogColor.copy(src.fogColor);
  dst.invVis = src.invVis;
  dst.cloudTint.copy(src.cloudTint);
  dst.cloudOpacity = src.cloudOpacity;
  dst.waterColor.copy(src.waterColor);
  dst.night = src.night;
  dst.stars = src.stars;
  dst.overcast = src.overcast;
  dst.rain = src.rain;
  dst.storm = src.storm;
  return dst;
}

function lerpState(out, a, b, t) {
  out.sunDir.copy(a.sunDir).lerp(b.sunDir, t);
  if (out.sunDir.lengthSq() < 1e-6) out.sunDir.copy(b.sunDir);
  out.sunDir.normalize();
  out.sunColor.lerpColors(a.sunColor, b.sunColor, t);
  out.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, t);
  out.hemiSky.lerpColors(a.hemiSky, b.hemiSky, t);
  out.hemiGround.lerpColors(a.hemiGround, b.hemiGround, t);
  out.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity, t);
  out.ambColor.lerpColors(a.ambColor, b.ambColor, t);
  out.ambIntensity = lerp(a.ambIntensity, b.ambIntensity, t);
  out.skyTop.lerpColors(a.skyTop, b.skyTop, t);
  out.skyHorizon.lerpColors(a.skyHorizon, b.skyHorizon, t);
  out.skyExponent = lerp(a.skyExponent, b.skyExponent, t);
  out.fogColor.lerpColors(a.fogColor, b.fogColor, t);
  out.invVis = lerp(a.invVis, b.invVis, t);
  out.cloudTint.lerpColors(a.cloudTint, b.cloudTint, t);
  out.cloudOpacity = lerp(a.cloudOpacity, b.cloudOpacity, t);
  out.waterColor.lerpColors(a.waterColor, b.waterColor, t);
  out.night = lerp(a.night, b.night, t);
  out.stars = lerp(a.stars, b.stars, t);
  out.overcast = lerp(a.overcast, b.overcast, t);
  out.rain = lerp(a.rain, b.rain, t);
  out.storm = lerp(a.storm, b.storm, t);
  return out;
}

/* ------------------------------------------------------------------ */
/*  Moduł pogody                                                       */
/* ------------------------------------------------------------------ */

/**
 * @param {THREE.Scene} scene  scena, w której stoi świat
 * @param {{sunLight: THREE.DirectionalLight}} world  obiekt zwrócony przez createWorld
 */
export function createWeather(scene, world) {
  /* ---------------- 1. odszukanie obiektów świata ---------------- */

  const refs = {
    sun: null,
    hemi: null,
    ambient: null,
    skyUniforms: null,
    clouds: null,
    water: null,
    airports: new Map(),
  };

  const missing = [];
  const apIds = new Set(AIRPORTS.map((a) => a.id));

  if (world && world.sunLight && world.sunLight.isDirectionalLight) {
    refs.sun = world.sunLight;
  }

  let skyMesh = null;
  if (scene && typeof scene.traverse === 'function') {
    scene.traverse((o) => {
      if (!refs.sun && o.isDirectionalLight) refs.sun = o;
      if (!refs.hemi && o.isHemisphereLight) refs.hemi = o;
      if (!refs.ambient && o.isAmbientLight) refs.ambient = o;
      if (!refs.clouds && o.name === 'clouds' && o.material) refs.clouds = o;
      if (!refs.water && o.name === 'water' && o.material) refs.water = o;
      if (!skyMesh && o.name === 'skyDome') skyMesh = o;
      if (o.isGroup && apIds.has(o.name) && !refs.airports.has(o.name)) {
        refs.airports.set(o.name, o);
      }
    });
    // zapasowo: kopuła rozpoznana po uniformach, gdyby zmieniła się jej nazwa
    if (!skyMesh) {
      scene.traverse((o) => {
        if (skyMesh || !o.material) return;
        const u = o.material.uniforms;
        if (u && u.topColor && u.horizonColor) skyMesh = o;
      });
    }
  } else {
    missing.push('scena (THREE.Scene)');
  }

  if (skyMesh && skyMesh.material && skyMesh.material.uniforms) {
    const u = skyMesh.material.uniforms;
    if (u.topColor && u.topColor.value && u.topColor.value.isColor &&
        u.horizonColor && u.horizonColor.value && u.horizonColor.value.isColor) {
      refs.skyUniforms = u;
    }
  }

  if (!refs.sun) missing.push('world.sunLight (DirectionalLight)');
  if (!refs.hemi) missing.push('HemisphereLight');
  if (!refs.ambient) missing.push('AmbientLight');
  if (!refs.skyUniforms) missing.push('uniformy kopuły nieba (topColor/horizonColor)');
  if (!refs.clouds) missing.push('InstancedMesh chmur o nazwie "clouds"');
  if (!refs.water) missing.push('mesh wody o nazwie "water"');
  for (const ap of AIRPORTS) {
    if (!refs.airports.has(ap.id)) missing.push(`grupa lotniska "${ap.id}"`);
  }

  if (missing.length) {
    console.warn(
      '[weather] Nie znaleziono w scenie: ' + missing.join(', ') +
      '. Te elementy pogody zostaną pominięte, reszta działa normalnie.'
    );
  }

  /* ---------------- 2. stan wyjściowy (do przywrócenia) ---------------- */

  const original = {
    sunPos: refs.sun ? refs.sun.position.clone() : null,
    sunColor: refs.sun ? refs.sun.color.clone() : null,
    sunIntensity: refs.sun ? refs.sun.intensity : 0,
    hemiSky: refs.hemi ? refs.hemi.color.clone() : null,
    hemiGround: refs.hemi ? refs.hemi.groundColor.clone() : null,
    hemiIntensity: refs.hemi ? refs.hemi.intensity : 0,
    ambColor: refs.ambient ? refs.ambient.color.clone() : null,
    ambIntensity: refs.ambient ? refs.ambient.intensity : 0,
    skyTop: refs.skyUniforms ? refs.skyUniforms.topColor.value.clone() : null,
    skyHorizon: refs.skyUniforms ? refs.skyUniforms.horizonColor.value.clone() : null,
    skyExponent:
      refs.skyUniforms && refs.skyUniforms.exponent ? refs.skyUniforms.exponent.value : null,
    fogColor: scene && scene.fog && scene.fog.color ? scene.fog.color.clone() : null,
    fogDensity: scene && scene.fog ? scene.fog.density : null,
    fogNear: scene && scene.fog ? scene.fog.near : null,
    fogFar: scene && scene.fog ? scene.fog.far : null,
    bg: scene && scene.background && scene.background.isColor ? scene.background.clone() : null,
    cloudTint: refs.clouds ? refs.clouds.material.color.clone() : null,
    cloudOpacity: refs.clouds ? refs.clouds.material.opacity : 0,
    waterColor: refs.water ? refs.water.material.color.clone() : null,
  };

  // tło sceny musi być kolorem, żeby dało się je przemalować
  const bgUsable = !!(scene && scene.background && scene.background.isColor);
  if (scene && !scene.background) {
    scene.background = new THREE.Color(0x000000);
  }
  const bgColor = scene && scene.background && scene.background.isColor ? scene.background : null;

  /* ---------------- 3. własne obiekty ---------------- */

  const root = new THREE.Group();
  root.name = 'weather';
  if (scene) scene.add(root);

  const owned = { geometries: [], materials: [], textures: [] };
  function own(obj) {
    if (!obj) return obj;
    if (obj.isBufferGeometry) owned.geometries.push(obj);
    else if (obj.isMaterial) owned.materials.push(obj);
    else if (obj.isTexture) owned.textures.push(obj);
    return obj;
  }

  const texGlowSoft = own(makeGlowTexture(0.18));
  const texGlowTight = own(makeGlowTexture(0.1));
  const texOvercast = own(makeOvercastTexture());

  /* --- 3a. gwiazdy: jeden Points na kopule, deterministycznie rozsiane --- */

  const starGeo = own(new THREE.BufferGeometry());
  {
    const pos = new Float32Array(STAR_COUNT * 3);
    const col = new Float32Array(STAR_COUNT * 3);
    const rng = makeRng(0x57a25);
    const c = new THREE.Color();
    for (let i = 0; i < STAR_COUNT; i++) {
      // rozkład równomierny po czaszy: y z pierwiastka, żeby nie zagęszczać zenitu
      const y = 0.03 + Math.sqrt(rng()) * 0.97;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = rng() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r * STAR_RADIUS;
      pos[i * 3 + 1] = y * STAR_RADIUS;
      pos[i * 3 + 2] = Math.sin(a) * r * STAR_RADIUS;

      // jasność i lekkie zabarwienie (niebieskawe / żółtawe) — zamiast zmiennego rozmiaru
      const br = 0.25 + Math.pow(rng(), 2.2) * 0.75;
      const warm = rng();
      c.setRGB(br * (0.85 + warm * 0.15), br * (0.9 + warm * 0.06), br * (1.0 - warm * 0.12));
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const starMat = own(new THREE.PointsMaterial({
    size: 2.4,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }));
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'weatherStars';
  stars.renderOrder = -999; // zaraz po kopule nieba (-1000), przed resztą sceny
  stars.frustumCulled = false;
  stars.visible = false;
  root.add(stars);

  /* --- 3b. światła miasteczek: InstancedMesh poziomych plamek w skupiskach --- */

  const cityGeo = own(new THREE.PlaneGeometry(1, 1));
  cityGeo.rotateX(-Math.PI / 2); // leżą płasko na terenie — widać je z góry
  const cityMat = own(new THREE.MeshBasicMaterial({
    map: texGlowSoft,
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false, // mgła przy addytywnym mieszaniu rozjaśniałaby zamiast przygaszać
    toneMapped: false,
    side: THREE.DoubleSide,
  }));
  const cityLights = new THREE.InstancedMesh(cityGeo, cityMat, CITY_LIGHT_COUNT);
  cityLights.name = 'weatherCityLights';
  cityLights.frustumCulled = false;
  cityLights.renderOrder = 4;
  cityLights.visible = false;
  buildCityLights(cityLights);
  root.add(cityLights);

  function buildCityLights(mesh) {
    const rng = makeRng(0xc17e5);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const half = WORLD_SIZE / 2 - 2500;

    // 1) centra skupisk — z dala od lotnisk, na terenie nadającym się pod zabudowę
    const centers = [];
    let guard = 0;
    while (centers.length < CITY_CLUSTERS && guard < CITY_CLUSTERS * 60) {
      guard++;
      const x = (rng() * 2 - 1) * half;
      const z = (rng() * 2 - 1) * half;
      const h = terrainHeight(x, z);
      if (h < CITY_MIN_H || h > CITY_MAX_H) continue;
      let tooClose = false;
      for (const ap of AIRPORTS) {
        if (Math.hypot(x - ap.x, z - ap.z) < ap.flatRadius * 1.6) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      // kilka dużych miast, reszta to wsie
      const big = rng() < 0.3;
      centers.push({
        x,
        z,
        spread: big ? 1600 + rng() * 2400 : 400 + rng() * 900,
        weight: big ? 3 + rng() * 4 : 1,
      });
    }

    if (!centers.length) centers.push({ x: 0, z: 0, spread: 1500, weight: 1 });

    let totalWeight = 0;
    for (const c of centers) totalWeight += c.weight;

    // 2) lampy: wybór skupiska wg wagi + odchyłka zbliżona do rozkładu normalnego
    let placed = 0;
    guard = 0;
    while (placed < CITY_LIGHT_COUNT && guard < CITY_LIGHT_COUNT * 20) {
      guard++;
      let pick = rng() * totalWeight;
      let c = centers[0];
      for (const cc of centers) {
        pick -= cc.weight;
        if (pick <= 0) {
          c = cc;
          break;
        }
      }
      const g1 = rng() + rng() + rng() - 1.5;
      const g2 = rng() + rng() + rng() - 1.5;
      const x = c.x + g1 * c.spread;
      const z = c.z + g2 * c.spread;
      const h = terrainHeight(x, z);
      if (h < CITY_MIN_H || h > CITY_MAX_H) continue;

      const size = 55 + rng() * 130;
      dummy.position.set(x, h + 14, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(size, 1, size);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);

      // ciepłe sodowe latarnie, trochę zimnych LED-ów, pojedyncze pomarańczowe
      const k = rng();
      if (k < 0.72) col.setRGB(1.0, 0.82, 0.52);
      else if (k < 0.93) col.setRGB(0.78, 0.88, 1.0);
      else col.setRGB(1.0, 0.56, 0.22);
      mesh.setColorAt(placed, col);
      placed++;
    }

    // niewykorzystane instancje chowamy poza mapą (zerowa skala psuje macierze)
    dummy.position.set(0, -100000, 0);
    dummy.scale.set(0.001, 0.001, 0.001);
    dummy.updateMatrix();
    for (let i = placed; i < CITY_LIGHT_COUNT; i++) mesh.setMatrixAt(i, dummy.matrix);

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.count = CITY_LIGHT_COUNT;
  }

  /* --- 3c. halo nad lotniskami: po 4 plamy na lotnisko, jeden drawcall --- */

  const haloGeo = own(new THREE.PlaneGeometry(1, 1));
  const haloMat = own(new THREE.MeshBasicMaterial({
    map: texGlowTight,
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  }));
  const HALO_PER_AP = 4;
  const haloCount = Math.max(1, AIRPORTS.length * HALO_PER_AP);
  const halos = new THREE.InstancedMesh(haloGeo, haloMat, haloCount);
  halos.name = 'weatherAirportHalo';
  halos.frustumCulled = false;
  halos.renderOrder = 5;
  halos.visible = false;
  // pionowe plamy trzeba obracać za kamerą — trzymamy ich opis w tablicy
  const haloBillboards = [];
  buildHalos();
  root.add(halos);

  function buildHalos() {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const pos = new THREE.Vector3();
    let i = 0;

    for (const ap of AIRPORTS) {
      // pozycję bierzemy z grupy znalezionej w scenie (world.js nadaje jej nazwę = ap.id),
      // a gdy jej nie ma — z danych lotniska
      const grp = refs.airports.get(ap.id);
      if (grp) {
        grp.updateWorldMatrix(true, false);
        grp.getWorldPosition(pos);
      } else {
        pos.set(ap.x, ap.elevation, ap.z);
      }

      const dirX = Math.sin(THREE.MathUtils.degToRad(ap.heading));
      const dirZ = -Math.cos(THREE.MathUtils.degToRad(ap.heading));
      const half = ap.runwayLength / 2;

      // 1) wielka poświata leżąca nad płytą — widoczna z góry
      dummy.position.set(pos.x, pos.y + 45, pos.z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(3000, 3000, 1);
      dummy.updateMatrix();
      halos.setMatrixAt(i, dummy.matrix);
      col.setRGB(1.0, 0.88, 0.62);
      halos.setColorAt(i, col);
      i++;

      // 2) pionowa łuna nad lotniskiem — widoczna z 20 km z poziomu lotu
      haloBillboards.push({ index: i, x: pos.x, y: pos.y + 260, z: pos.z, w: 3600, h: 1800 });
      dummy.position.set(pos.x, pos.y + 260, pos.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(3600, 1800, 1);
      dummy.updateMatrix();
      halos.setMatrixAt(i, dummy.matrix);
      col.setRGB(1.0, 0.84, 0.55);
      halos.setColorAt(i, col);
      i++;

      // 3) i 4) zielonkawe plamy nad progami — pokazują oś pasa z daleka
      for (const sign of [-1, 1]) {
        const tx = pos.x + dirX * (half + 350) * sign;
        const tz = pos.z + dirZ * (half + 350) * sign;
        dummy.position.set(tx, pos.y + 30, tz);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(900, 900, 1);
        dummy.updateMatrix();
        halos.setMatrixAt(i, dummy.matrix);
        col.setRGB(0.42, 1.0, 0.6);
        halos.setColorAt(i, col);
        i++;
      }
    }

    halos.count = Math.max(1, i);
    halos.instanceMatrix.needsUpdate = true;
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
  }

  /* --- 3d. warstwa chmur nad głową (pochmurno / burza / mgła) --- */

  const overcastGeo = own(new THREE.PlaneGeometry(1, 1));
  overcastGeo.rotateX(Math.PI / 2); // normalna w dół — patrzymy na nią od spodu
  const overcastMat = own(new THREE.MeshBasicMaterial({
    map: texOvercast,
    color: 0x9aa4ae,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const overcast = new THREE.Mesh(overcastGeo, overcastMat);
  overcast.name = 'weatherOvercast';
  overcast.scale.set(OVERCAST_SIZE, 1, OVERCAST_SIZE);
  overcast.position.y = OVERCAST_Y;
  overcast.renderOrder = 2;
  overcast.frustumCulled = false;
  overcast.visible = false;
  root.add(overcast);

  /* --- 3e. deszcz: jeden LineSegments w sześcianie wokół kamery --- */

  const rainGeo = own(new THREE.BufferGeometry());
  const rainPositions = new Float32Array(RAIN_COUNT * 2 * 3);
  const rainData = new Float32Array(RAIN_COUNT * 4); // x, y, z, prędkość opadania
  {
    const rng = makeRng(0x7a1e4);
    for (let i = 0; i < RAIN_COUNT; i++) {
      rainData[i * 4] = (rng() * 2 - 1) * RAIN_BOX;
      rainData[i * 4 + 1] = (rng() * 2 - 1) * RAIN_BOX;
      rainData[i * 4 + 2] = (rng() * 2 - 1) * RAIN_BOX;
      rainData[i * 4 + 3] = 14 + rng() * 10;
    }
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    rainGeo.setDrawRange(0, 0);
    // bufor i tak jest zawsze przy kamerze — wyłączamy culling i boundingSphere
    rainGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), RAIN_BOX * 2);
  }
  const rainMat = own(new THREE.LineBasicMaterial({
    color: 0xaec6d8,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false, // krople są w promieniu 70 m — mgła tylko by je niepotrzebnie zjadła
    toneMapped: false,
  }));
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.name = 'weatherRain';
  rain.frustumCulled = false;
  rain.renderOrder = 6;
  rain.visible = false;
  root.add(rain);

  /* ---------------- 4. wiatr ---------------- */

  const wind = {
    directionDeg: 270, // kierunek, Z KTÓREGO wieje (konwencja lotnicza)
    speedMs: 5,        // prędkość odniesienia na 10 m AGL
    gusts: 1.2,        // amplituda porywów [m/s]
  };

  // wynik getWindAt / getCrosswindFor jest współdzielony — patrz docs/integracja-weather.md
  const windOut = { x: 0, z: 0, speed: 0 };
  const crossOut = { headwind: 0, crosswind: 0 };
  const crossWindVec = { x: 0, z: 0, speed: 0 }; // bufor roboczy rozkładu na składowe

  let gustFactor = 0;   // -1..1, deterministyczna modulacja porywów
  let gustDirDeg = 0;   // chwilowa odchyłka kierunku [stopnie]

  /** Profil potęgowy warstwy przyziemnej: v(h) = v10 * (h/10)^0.14, z sufitem. */
  function windProfile(altitude) {
    const h = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
    if (h <= 0) return 0;
    return Math.min(WIND_MAX_FACTOR, Math.pow(h / WIND_REF_H, WIND_EXP));
  }

  /**
   * Wektor wiatru w układzie świata, gotowy do dodania do pozycji samolotu.
   * @param {number} altitude wysokość nad terenem [m]
   * @param {{x:number,z:number,speed:number}} [out] opcjonalny cel (unika współdzielenia)
   */
  function getWindAt(altitude, out) {
    const o = out || windOut;
    const speed = Math.max(0, wind.speedMs + gustFactor * wind.gusts) * windProfile(altitude);
    const dir = THREE.MathUtils.degToRad(wind.directionDeg + gustDirDeg);
    // wiatr „z 150°" płynie ku 330°: (-sin, +cos)
    o.x = -Math.sin(dir) * speed;
    o.z = Math.cos(dir) * speed;
    o.speed = speed;
    return o;
  }

  /**
   * Rozkład wiatru względem kursu.
   *   headwind  > 0 — wiatr czołowy, < 0 — tylny
   *   crosswind > 0 — znosi z prawej, < 0 — z lewej
   */
  function getCrosswindFor(headingDeg, altitude, out) {
    const o = out || crossOut;
    const w = getWindAt(altitude, crossWindVec);
    const h = THREE.MathUtils.degToRad(headingDeg || 0);
    const fx = Math.sin(h);
    const fz = -Math.cos(h);
    const rx = Math.cos(h);
    const rz = Math.sin(h);
    o.headwind = -(w.x * fx + w.z * fz);
    o.crosswind = -(w.x * rx + w.z * rz);
    return o;
  }

  function setWind(opts) {
    if (!opts) return getWind();
    if (Number.isFinite(opts.directionDeg)) {
      wind.directionDeg = ((opts.directionDeg % 360) + 360) % 360;
    }
    if (Number.isFinite(opts.speedMs)) wind.speedMs = Math.max(0, opts.speedMs);
    if (Number.isFinite(opts.gusts)) wind.gusts = Math.max(0, opts.gusts);
    return getWind();
  }

  function getWind() {
    return {
      directionDeg: wind.directionDeg,
      speedMs: wind.speedMs,
      gusts: wind.gusts,
    };
  }

  /** Losowy, ale powtarzalny wiatr — siła dobrana do aktualnego presetu. */
  function randomWind(seed) {
    const rng = makeRng(Number.isFinite(seed) ? Math.floor(seed) : 1);
    const base = (PRESETY[presetName] || PRESETY[DEFAULT_PRESET]).wind;
    rng(); // pierwsza wartość mulberry32 bywa skorelowana z seedem — pomijamy ją
    const dir = rng() * 360;
    const speed = base.speed * (0.55 + rng() * 1.0);
    const gustRatio = base.gusts / Math.max(0.001, base.speed);
    const gusts = speed * gustRatio * (0.6 + rng() * 0.8);
    return setWind({ directionDeg: dir, speedMs: speed, gusts });
  }

  /* ---------------- 5. błyskawice ---------------- */

  const STRIKES = (() => {
    const rng = makeRng(0xb13a5);
    const list = [];
    let t = 4;
    for (let i = 0; i < 48; i++) {
      list.push({
        t,
        dur: 0.06 + rng() * 0.06,     // 60-120 ms
        power: 0.55 + rng() * 0.75,
      });
      t += 7 + rng() * 15;            // kolejny rozbłysk co kilkanaście sekund
    }
    return { list, cycle: t };
  })();

  let strikeIdx = 0;
  let lastCycleT = 0;
  let flash = 0;

  function updateLightning(timeSec) {
    flash = 0;
    if (curS.storm < 0.05) return;

    const tc = timeSec % STRIKES.cycle;
    if (tc < lastCycleT) strikeIdx = 0; // początek nowego cyklu
    lastCycleT = tc;
    while (strikeIdx < STRIKES.list.length - 1 && STRIKES.list[strikeIdx].t + 1 < tc) strikeIdx++;

    // sprawdzamy bieżący i poprzedni rozbłysk (mogą się nakładać na granicy klatek)
    for (let k = Math.max(0, strikeIdx - 1); k <= strikeIdx; k++) {
      const s = STRIKES.list[k];
      const dts = tc - s.t;
      if (dts < 0 || dts > s.dur) continue;
      const u = dts / s.dur;
      // zanik z migotaniem — jedno uderzenie to kilka pulsów
      const env = (1 - u) * (0.55 + 0.45 * Math.abs(Math.sin(u * Math.PI * 3)));
      flash = Math.max(flash, s.power * env);
    }
    flash *= curS.storm;
  }

  /* ---------------- 6. stan presetów i interpolacja ---------------- */

  let presetName = DEFAULT_PRESET;
  const fromS = stateFromPreset(PRESETY[DEFAULT_PRESET], makeState());
  const toS = stateFromPreset(PRESETY[DEFAULT_PRESET], makeState());
  const curS = copyState(makeState(), toS);
  let blend = 1;

  const FLASH_COLOR = new THREE.Color(0xd7e6ff);
  const tmpVec = new THREE.Vector3();

  function setPreset(name) {
    const def = PRESETY[name];
    if (!def) {
      console.warn(`[weather] Nieznany preset "${name}" — zostaję przy "${presetName}".`);
      return presetName;
    }
    if (name === presetName && blend >= 1) return presetName;

    copyState(fromS, curS);
    stateFromPreset(def, toS);
    presetName = name;
    blend = 0;

    // wiatr: siła i porywy z presetu, kierunek zostaje taki, jaki był
    wind.speedMs = def.wind.speed;
    wind.gusts = def.wind.gusts;
    return presetName;
  }

  /* ---------------- 7. aplikacja stanu na świat ---------------- */

  function applyState() {
    if (refs.sun) {
      refs.sun.position.copy(curS.sunDir).multiplyScalar(SUN_DIST);
      refs.sun.color.copy(curS.sunColor);
      refs.sun.intensity = curS.sunIntensity + flash * 2.4;
      if (flash > 0) refs.sun.color.lerp(FLASH_COLOR, Math.min(0.85, flash));
    }

    if (refs.hemi) {
      refs.hemi.color.copy(curS.hemiSky);
      refs.hemi.groundColor.copy(curS.hemiGround);
      refs.hemi.intensity = curS.hemiIntensity + flash * 1.7;
      if (flash > 0) refs.hemi.color.lerp(FLASH_COLOR, Math.min(0.8, flash));
    }

    if (refs.ambient) {
      refs.ambient.color.copy(curS.ambColor);
      refs.ambient.intensity = curS.ambIntensity + flash * 0.9;
    }

    if (refs.skyUniforms) {
      refs.skyUniforms.topColor.value.copy(curS.skyTop);
      refs.skyUniforms.horizonColor.value.copy(curS.skyHorizon);
      if (refs.skyUniforms.exponent) refs.skyUniforms.exponent.value = curS.skyExponent;
      if (flash > 0) {
        const f = Math.min(0.5, flash * 0.5);
        refs.skyUniforms.topColor.value.lerp(FLASH_COLOR, f);
        refs.skyUniforms.horizonColor.value.lerp(FLASH_COLOR, f);
      }
    }

    if (scene && scene.fog) {
      if (scene.fog.color) {
        scene.fog.color.copy(curS.fogColor);
        if (flash > 0) scene.fog.color.lerp(FLASH_COLOR, Math.min(0.45, flash * 0.45));
      }
      if (scene.fog.isFogExp2) {
        scene.fog.density = FOG_K * curS.invVis;
      } else {
        // mgła liniowa — też obsłużona, gdyby world.js kiedyś ją podmienił
        const vis = 1 / curS.invVis;
        scene.fog.near = vis * 0.05;
        scene.fog.far = vis;
      }
    }

    if (bgColor) {
      bgColor.copy(curS.fogColor);
      if (flash > 0) bgColor.lerp(FLASH_COLOR, Math.min(0.45, flash * 0.45));
    }

    if (refs.clouds) {
      refs.clouds.material.color.copy(curS.cloudTint);
      refs.clouds.material.opacity = curS.cloudOpacity;
      if (flash > 0) refs.clouds.material.color.lerp(FLASH_COLOR, Math.min(0.9, flash));
    }

    if (refs.water) {
      refs.water.material.color.copy(curS.waterColor);
    }
  }

  /* ---------------- 8. aktualizacja własnych obiektów ---------------- */

  function updateStars(camera) {
    const a = curS.stars;
    stars.visible = a > 0.02;
    if (!stars.visible) return;
    starMat.opacity = a;
    if (camera) stars.position.copy(camera.position);
  }

  const haloDummy = new THREE.Object3D();

  function updateNightLights(camera) {
    const n = curS.night;

    cityLights.visible = n > 0.03;
    if (cityLights.visible) cityMat.opacity = Math.min(1, n * 0.95);

    halos.visible = n > 0.03;
    if (halos.visible) {
      haloMat.opacity = Math.min(1, n * 0.85);
      if (camera && haloBillboards.length) {
        // pionowe łuny obracamy wokół osi Y, żeby zawsze patrzyły na kamerę
        const cx = camera.position.x;
        const cz = camera.position.z;
        for (let i = 0; i < haloBillboards.length; i++) {
          const b = haloBillboards[i];
          haloDummy.position.set(b.x, b.y, b.z);
          haloDummy.rotation.set(0, Math.atan2(cx - b.x, cz - b.z), 0);
          haloDummy.scale.set(b.w, b.h, 1);
          haloDummy.updateMatrix();
          halos.setMatrixAt(b.index, haloDummy.matrix);
        }
        halos.instanceMatrix.needsUpdate = true;
      }
    }
  }

  function updateOvercast(dt, camera) {
    const o = curS.overcast;
    overcast.visible = o > 0.02;
    if (!overcast.visible) return;
    overcastMat.opacity = Math.min(0.97, o * 0.92);
    overcastMat.color.copy(curS.cloudTint);
    if (flash > 0) overcastMat.color.lerp(FLASH_COLOR, Math.min(0.9, flash));
    if (camera) {
      overcast.position.x = camera.position.x;
      overcast.position.z = camera.position.z;
    }
    if (overcastMat.map) {
      // warstwa płynie z wiatrem — ruch jest przeciwny do kierunku, z którego wieje
      overcastMat.map.offset.x = (overcastMat.map.offset.x + windOut.x * dt * 2e-5) % 1;
      overcastMat.map.offset.y = (overcastMat.map.offset.y - windOut.z * dt * 2e-5) % 1;
    }
  }

  function updateRain(dt, camera) {
    const amount = curS.rain;
    if (amount < 0.02 || !camera) {
      rain.visible = false;
      return;
    }
    rain.visible = true;
    rainMat.opacity = 0.14 + 0.46 * amount;
    rain.position.copy(camera.position);

    const active = Math.max(1, Math.round(RAIN_COUNT * Math.min(1, amount)));
    rainGeo.setDrawRange(0, active * 2);

    // znoszenie kropli = poziomy wiatr na wysokości kamery (windOut policzony w update)
    const vx = windOut.x * 0.6;
    const vz = windOut.z * 0.6;
    const span = RAIN_BOX * 2;

    for (let i = 0; i < active; i++) {
      const d = i * 4;
      let x = rainData[d] + vx * dt;
      let y = rainData[d + 1] - rainData[d + 3] * dt;
      let z = rainData[d + 2] + vz * dt;

      // przewijanie w sześcianie — bez alokacji i bez losowania
      if (y < -RAIN_BOX) y += span;
      else if (y > RAIN_BOX) y -= span;
      if (x > RAIN_BOX) x -= span;
      else if (x < -RAIN_BOX) x += span;
      if (z > RAIN_BOX) z -= span;
      else if (z < -RAIN_BOX) z += span;

      rainData[d] = x;
      rainData[d + 1] = y;
      rainData[d + 2] = z;

      const p = i * 6;
      rainPositions[p] = x;
      rainPositions[p + 1] = y;
      rainPositions[p + 2] = z;
      rainPositions[p + 3] = x + vx * RAIN_STREAK_T;
      rainPositions[p + 4] = y - rainData[d + 3] * RAIN_STREAK_T;
      rainPositions[p + 5] = z + vz * RAIN_STREAK_T;
    }
    rainGeo.attributes.position.needsUpdate = true;
  }

  /* ---------------- 9. pętla ---------------- */

  let time = 0;

  /**
   * @param {number} dt       czas klatki [s]
   * @param {THREE.Camera} camera
   * @param {object} flight   model lotu (opcjonalny — używany do wysokości AGL)
   * @param {number} elapsed  zegar świata [s]
   */
  function update(dt, camera, flight, elapsed) {
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    time = Number.isFinite(elapsed) ? elapsed : time + step;

    /* --- przejście między presetami --- */
    if (blend < 1) {
      blend = Math.min(1, blend + step / TRANSITION);
      lerpState(curS, fromS, toS, smoothstep01(blend));
      if (blend >= 1) copyState(curS, toS); // koniec przejścia — dokładnie wartości docelowe
    }

    /* --- porywy: suma sinusoid o niewspółmiernych okresach, zero losowania --- */
    gustFactor =
      0.55 * Math.sin(time * 0.1370) +
      0.30 * Math.sin(time * 0.3226 + 1.7) +
      0.15 * Math.sin(time * 0.0855 + 3.9);
    gustDirDeg = gustFactor * 9 * (wind.gusts / Math.max(1, wind.speedMs));

    /* --- błyskawice (zależą od curS.storm) --- */
    updateLightning(time);

    /* --- barwy, światła, mgła --- */
    applyState();

    /* --- wiatr na wysokości kamery: potrzebny deszczowi i warstwie chmur --- */
    let camAgl = 0;
    if (camera) {
      camAgl = Math.max(0, camera.position.y - terrainHeight(camera.position.x, camera.position.z));
    } else if (flight && flight.position) {
      camAgl = Math.max(0, flight.position.y - terrainHeight(flight.position.x, flight.position.z));
    }
    getWindAt(camAgl, windOut);

    /* --- własne obiekty --- */
    updateStars(camera);
    updateNightLights(camera);
    updateOvercast(step, camera);
    updateRain(step, camera);
  }

  /* ---------------- 10. opis dla gracza ---------------- */

  function describe() {
    const def = PRESETY[presetName] || PRESETY[DEFAULT_PRESET];
    const vis = 1 / curS.invVis;
    const visTxt = vis >= 10000
      ? `${Math.round(vis / 1000)} km`
      : `${(vis / 1000).toFixed(1).replace('.', ',')} km`;

    let windTxt;
    if (wind.speedMs < 0.6) {
      windTxt = 'bezwietrznie';
    } else {
      const kt = Math.round(wind.speedMs * MS_TO_KT);
      const dir = String(Math.round(wind.directionDeg) % 360).padStart(3, '0');
      windTxt = `wiatr ${dir}°/${kt} kt`;
      if (wind.gusts * MS_TO_KT > 3) {
        windTxt += ` z porywami do ${Math.round((wind.speedMs + wind.gusts) * MS_TO_KT)} kt`;
      }
    }

    return `${def.label}, ${windTxt}, widzialność ${visTxt}`;
  }

  /* ---------------- 11. sprzątanie ---------------- */

  function dispose() {
    // przywracamy świat do stanu sprzed włączenia pogody
    if (refs.sun && original.sunPos) {
      refs.sun.position.copy(original.sunPos);
      refs.sun.color.copy(original.sunColor);
      refs.sun.intensity = original.sunIntensity;
    }
    if (refs.hemi && original.hemiSky) {
      refs.hemi.color.copy(original.hemiSky);
      refs.hemi.groundColor.copy(original.hemiGround);
      refs.hemi.intensity = original.hemiIntensity;
    }
    if (refs.ambient && original.ambColor) {
      refs.ambient.color.copy(original.ambColor);
      refs.ambient.intensity = original.ambIntensity;
    }
    if (refs.skyUniforms && original.skyTop) {
      refs.skyUniforms.topColor.value.copy(original.skyTop);
      refs.skyUniforms.horizonColor.value.copy(original.skyHorizon);
      if (refs.skyUniforms.exponent && original.skyExponent !== null) {
        refs.skyUniforms.exponent.value = original.skyExponent;
      }
    }
    if (scene && scene.fog && original.fogColor) {
      scene.fog.color.copy(original.fogColor);
      if (scene.fog.isFogExp2 && original.fogDensity !== null) {
        scene.fog.density = original.fogDensity;
      } else if (original.fogNear !== null) {
        scene.fog.near = original.fogNear;
        scene.fog.far = original.fogFar;
      }
    }
    if (bgColor && original.bg) bgColor.copy(original.bg);
    else if (bgColor && !bgUsable && scene) scene.background = null;
    if (refs.clouds && original.cloudTint) {
      refs.clouds.material.color.copy(original.cloudTint);
      refs.clouds.material.opacity = original.cloudOpacity;
    }
    if (refs.water && original.waterColor) {
      refs.water.material.color.copy(original.waterColor);
    }

    root.clear();
    if (scene) scene.remove(root);

    for (const t of owned.textures) t.dispose();
    for (const m of owned.materials) m.dispose();
    for (const g of owned.geometries) g.dispose();
    owned.textures.length = 0;
    owned.materials.length = 0;
    owned.geometries.length = 0;
    refs.airports.clear();
  }

  /* ---------------- API ---------------- */

  // stan początkowy od razu nałożony na świat
  applyState();

  return {
    setPreset,
    setWind,
    getWind,
    randomWind,
    getWindAt,
    getCrosswindFor,
    windProfile,
    update,
    describe,
    dispose,
    presets: WEATHER_PRESET_LIST,

    /** Nazwa aktualnego presetu. */
    get preset() {
      return presetName;
    },
    /** Czytelna etykieta presetu (do menu / HUD). */
    get presetLabel() {
      return (PRESETY[presetName] || PRESETY[DEFAULT_PRESET]).label;
    },
    /** Widzialność w metrach (wartość bieżąca, w trakcie przejścia interpolowana). */
    get visibility() {
      return 1 / curS.invVis;
    },
    /** 0..1 — jak bardzo jest noc (przydatne do przygaszenia HUD). */
    get nightFactor() {
      return curS.night;
    },
    /** 0..1 — chwilowa jasność błyskawicy. */
    get flash() {
      return flash;
    },
    /** Kierunek wiatru (skąd wieje) w stopniach. */
    get windDirectionDeg() {
      return wind.directionDeg;
    },
    /** Prędkość odniesienia wiatru na 10 m AGL [m/s]. */
    get windSpeedMs() {
      return wind.speedMs;
    },
    /** Amplituda porywów [m/s]. */
    get windGusts() {
      return wind.gusts;
    },
  };
}
