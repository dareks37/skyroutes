/**
 * urban.js — ślady człowieka na mapie: miasta, wsie, drogi i światła.
 *
 * Mapa gry miała dotąd pola, lasy i wodę. Z 3000 m wyglądała jak pustkowie.
 * Ten moduł dokłada to, co w rzeczywistości widać z samolotu najpierw:
 * zwarte plamy zabudowy w miejscach prawdziwych miast, rozsiane przysiółki
 * i cienkie wstęgi dróg, które te miasta łączą.
 *
 * UŻYCIE (cały kontrakt modułu):
 *   import { createUrban } from './urban.js';
 *   const urban = createUrban(scene);
 *   urban.update(dt, cameraPosition);   // co klatkę
 *   urban.setNight(true);               // okna i latarnie
 *   urban.setQuality('low');            // telefon
 *   urban.dispose();
 *
 * KOSZT RYSOWANIA — TWARDE OGRANICZENIE: 4 drawcalle na całą zabudowę.
 *   1. budynki miejskie   (InstancedMesh, BoxGeometry)
 *   2. budynki wiejskie   (InstancedMesh, BoxGeometry, ten sam materiał)
 *   3. drogi              (InstancedMesh, płaski quad)
 *   4. latarnie           (InstancedMesh, płaski quad, tylko w nocy)
 * W trybie 'low' drogi i latarnie są wyłączone, więc zostają 2 drawcalle.
 *
 * DETERMINIZM: zero `Math.random()`. Każdy element wynika z ziarna i pozycji,
 * więc Warszawa po restarcie gry wygląda tak samo.
 *
 * ZEROWE ALOKACJE W PĘTLI KLATEK: wszystkie bufory powstają przy budowie puli
 * albo przy jednorazowej generacji danego miasta / odcinka drogi. `update()`
 * w stanie ustalonym wykonuje wyłącznie arytmetykę i kopiowanie liczb.
 *
 * NODE: moduł nie dotyka `document` ani `canvas` — tekstury okien i poświaty
 * powstają jako `DataTexture` z tablicy bajtów, więc import działa w testach.
 */

import * as THREE from 'three';
import { geoToWorld, terrainHeightMesh } from './terrain.js';
import { AIRPORTS } from './airports.js';

/* ------------------------------------------------------------------ */
/*  1. NARZĘDZIA DETERMINISTYCZNE                                      */
/* ------------------------------------------------------------------ */

/** Generator mulberry32 — ten sam, którego używa world.js dla roślinności. */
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
 * Ten sam generator, ale ze stanem w zmiennej modułu zamiast w domknięciu.
 * Potrzebny tam, gdzie losowanie dzieje się W PĘTLI KLATEK (kafle wsi,
 * doczytywanie miast): `makeRng` alokowałoby funkcję na każde wywołanie,
 * czyli kilka obiektów na klatkę do sprzątnięcia przez GC.
 * Stan zapisuje się i odtwarza przez `rndState` — generacja miasta rozciąga
 * się na wiele klatek i musi być wznawiana dokładnie tam, gdzie stanęła.
 */
let _rs = 0;

function seedRnd(seed) {
  _rs = seed >>> 0;
}

function rnd() {
  _rs = (_rs + 0x6d2b79f5) >>> 0;
  let t = _rs;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}

/** Szum wartościowy 0..1 — używany do nieregularnych obrysów i kierunków ulic. */
function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smoothstep01(x - xi);
  const fy = smoothstep01(y - yi);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

/**
 * Zapisuje macierz translacja × obrót wokół Y × skala wprost do bufora
 * instancji (kolumnowo, jak THREE.Matrix4). Pomija THREE.Object3D, więc
 * nie tworzy obiektów pośrednich — to jest powód, dla którego pakowanie
 * tysięcy budynków nie obciąża GC.
 */
function writeTRS(arr, off, x, y, z, ry, sx, sy, sz) {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  arr[off] = c * sx;
  arr[off + 1] = 0;
  arr[off + 2] = -s * sx;
  arr[off + 3] = 0;
  arr[off + 4] = 0;
  arr[off + 5] = sy;
  arr[off + 6] = 0;
  arr[off + 7] = 0;
  arr[off + 8] = s * sz;
  arr[off + 9] = 0;
  arr[off + 10] = c * sz;
  arr[off + 11] = 0;
  arr[off + 12] = x;
  arr[off + 13] = y;
  arr[off + 14] = z;
  arr[off + 15] = 1;
}

/**
 * Wypełnia zakres instancji „pustą" macierzą: zerowa skala, ale jedynka
 * w elements[15]. Macierz całkowicie zerowa dałaby w = 0 i śmieci w clip
 * space — world.js ostrzega przed tym w tym samym miejscu.
 */
function clearRange(arr, from, to) {
  for (let i = from; i < to; i++) {
    const o = i * 16;
    arr[o] = 0; arr[o + 1] = 0; arr[o + 2] = 0; arr[o + 3] = 0;
    arr[o + 4] = 0; arr[o + 5] = 0; arr[o + 6] = 0; arr[o + 7] = 0;
    arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = 0; arr[o + 11] = 0;
    arr[o + 12] = 0; arr[o + 13] = 0; arr[o + 14] = 0; arr[o + 15] = 1;
  }
}

/* ------------------------------------------------------------------ */
/*  2. STREFY ZAKAZANE: LOTNISKA I WODA                                */
/* ------------------------------------------------------------------ */

/** Minimalna wysokość terenu pod zabudową — poniżej to woda albo plaża. */
const MIN_LAND_H = 2;

/** Wysokość, od której uznajemy teren za pewny ląd (kotwica miasta). */
const ANCHOR_LAND_H = 5;

/**
 * Koła wolne od zabudowy wokół lotnisk. 1,3 × flatRadius — poza samym
 * płaskim talerzem lotniska zostaje jeszcze pas, w którym nie wyrośnie
 * blok w osi podejścia.
 */
const AIRPORT_BLOCK = AIRPORTS.map((ap) => ({
  x: ap.x,
  z: ap.z,
  r2: (ap.flatRadius * 1.3) * (ap.flatRadius * 1.3),
}));

function nearAirport(x, z) {
  for (let i = 0; i < AIRPORT_BLOCK.length; i++) {
    const ap = AIRPORT_BLOCK[i];
    const dx = x - ap.x;
    const dz = z - ap.z;
    if (dx * dx + dz * dz < ap.r2) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/*  3. MIASTA                                                          */
/* ------------------------------------------------------------------ */

/**
 * Ośrodki miejskie w prawdziwych współrzędnych geograficznych.
 *
 * Promień podany jest w METRACH ŚWIATA, a świat ma skalę 1:3 — dlatego
 * Warszawa o realnym promieniu zwartej zabudowy ~12 km dostaje 4,2 km.
 * Dzięki temu proporcja „miasto kontra odległość do sąsiada" zgadza się
 * z tym, co widać z kabiny.
 *
 * `tries` to liczba prób postawienia budynku, nie gwarantowana liczba
 * budynków: kandydaci na wodzie i w strefie lotniska odpadają.
 *
 * [nazwa, lat, lon, promień, próby, dominanty, typowa maks. wysokość]
 */
const CITY_DEFS = [
  ['Warszawa', 52.2297, 21.0122, 4200, 2600, 9, 34],
  ['Poznań', 52.4064, 16.9252, 3000, 1500, 6, 32],
  ['Gdańsk', 54.3520, 18.6466, 2600, 1150, 5, 32],
  ['Bydgoszcz', 53.1235, 18.0084, 2300, 900, 4, 30],
  ['Toruń', 53.0138, 18.5984, 1800, 660, 3, 28],
  ['Gdynia', 54.5189, 18.5305, 1700, 580, 3, 30],
  ['Olsztyn', 53.7784, 20.4801, 1600, 520, 3, 28],
  ['Elbląg', 54.1522, 19.4088, 1300, 350, 2, 26],
  ['Płock', 52.5463, 19.7065, 1300, 340, 2, 26],
  ['Włocławek', 52.6483, 19.0677, 1200, 310, 2, 26],
  ['Grudziądz', 53.4837, 18.7536, 1150, 280, 2, 25],
  ['Inowrocław', 52.7972, 18.2611, 1000, 230, 1, 24],
  ['Sopot', 54.4418, 18.5601, 900, 200, 1, 22],
  ['Ciechanów', 52.8815, 20.6189, 800, 165, 1, 22],
  ['Nowy Dwór Mazowiecki', 52.4311, 20.7175, 750, 140, 1, 20],
];

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const CITIES = CITY_DEFS.map((d, i) => {
  const p = geoToWorld(d[1], d[2]);
  return {
    name: d[0],
    lat: d[1],
    lon: d[2],
    x: p.x,
    z: p.z,
    ax: p.x, // kotwica — korygowana przez resolveAnchor (woda / lotnisko)
    az: p.z,
    radius: d[3],
    tries: d[4],
    dom: d[5],
    maxH: d[6],
    seed: (0x5ca1e5 ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0,
    // stan generacji (tworzony leniwie, gdy kamera się zbliży)
    rndState: 0,
    mat: null,
    col: null,
    i: 0,
    ready: 0,
    done: false,
    grid0: 0,
  };
});

/** Czy punkt leży w obrębie któregoś miasta (wsie tam nie wyrastają). */
function insideCity(x, z, k) {
  for (let i = 0; i < CITIES.length; i++) {
    const c = CITIES[i];
    const dx = x - c.ax;
    const dz = z - c.az;
    const r = c.radius * k;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

/**
 * Przesuwa centrum miasta na najbliższy sensowny grunt, jeśli prawdziwe
 * współrzędne wypadły na wodzie ALBO w strefie zamkniętej lotniska.
 *
 * Powód jest jeden, ale dotyczy obu przypadków: SKALA 1:3. Odległości są
 * trzykrotnie mniejsze, a lotniska i linia brzegowa zachowały rozmiar
 * rzeczywisty, więc:
 *   • terrain.js ŚWIADOMIE przesunął brzeg Bałtyku ~20 km na południe
 *     (COAST_BASE), żeby na mapie zostało widoczne morze — Gdynia i Sopot
 *     wpadły przez to do wody;
 *   • koło wolne od zabudowy wokół EPWA ma 4,7 km, a od Okęcia do centrum
 *     Warszawy jest w grze 2,6 km — miasto wyszłoby jako obwarzanek
 *     z dziurą w środku.
 * Zamiast ręcznych poprawek w tabeli szukamy gruntu spiralą. Pomiar:
 * Warszawa przesuwa się o 2,4 km, Bydgoszcz o 3,0 km, reszta o 0-1,8 km.
 */
function resolveAnchor(c) {
  c.ax = c.x;
  c.az = c.z;
  if (!nearAirport(c.x, c.z) && terrainHeightMesh(c.x, c.z) >= ANCHOR_LAND_H) return;
  for (let ring = 1; ring <= 10; ring++) {
    const rr = ring * 600;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + ring * 0.41;
      const x = c.x + Math.cos(a) * rr;
      const z = c.z + Math.sin(a) * rr;
      if (nearAirport(x, z)) continue;
      if (terrainHeightMesh(x, z) >= ANCHOR_LAND_H) {
        c.ax = x;
        c.az = z;
        return;
      }
    }
  }
}

let anchorsReady = false;

/**
 * Kotwice wszystkich miast liczymy RAZ, przed czymkolwiek innym: drogi
 * celują w `ax/az`, więc muszą znać ostateczne położenie centrum, zanim
 * powstanie pierwszy segment. 15 zapytań o teren — koszt pomijalny.
 */
function resolveAllAnchors() {
  if (anchorsReady) return;
  anchorsReady = true;
  for (let i = 0; i < CITIES.length; i++) resolveAnchor(CITIES[i]);
}

/**
 * Generuje porcję budynków miasta. Wywoływana przez kilka klatek, dopóki
 * `c.done` nie zrobi się prawdziwe — dzięki temu wlot w zasięg Warszawy
 * nie kosztuje jednej długiej klatki.
 *
 * KOLEJNOŚĆ MA ZNACZENIE: promień rośnie monotonicznie z indeksem, więc
 * pierwsze wpisy to ścisłe centrum. Tryb 'low' bierze prefiks tablicy
 * i dostaje zwarte śródmieście zamiast rozrzedzonych przedmieść.
 *
 * @returns {number} niewykorzystany budżet
 */
function genCityStep(c, budget) {
  if (c.done) return budget;
  if (!c.mat) {
    c.rndState = c.seed;
    c.mat = new Float32Array(c.tries * 16);
    c.col = new Float32Array(c.tries * 3);
    c.i = 0;
    c.ready = 0;
    // bazowy kierunek siatki ulic — każde miasto ma własny
    c.grid0 = valueNoise(c.ax * 0.00013 + 5.5, c.az * 0.00013 - 2.2) * Math.PI;
  }
  seedRnd(c.rndState); // wznowienie dokładnie w miejscu przerwania
  while (c.i < c.tries && budget > 0) {
    const i = c.i++;
    budget--;

    const u = (i + 0.5) / c.tries;
    const isDom = i < c.dom;
    // złoty kąt rozkłada kolejne budynki równomiernie po wszystkich
    // kierunkach, więc prefiks tablicy nigdy nie jest jednostronny
    const ang = i * GOLDEN_ANGLE + (rnd() - 0.5) * 0.8;
    // obrys miasta nie jest kołem: płaty wzdłuż dolin i wylotówek
    const lobe = 0.58 + 0.62 * valueNoise(Math.cos(ang) * 2.4 + c.seed * 1e-7, Math.sin(ang) * 2.4);
    let r = c.radius * lobe * Math.pow(u, 0.62);
    if (isDom) r = c.radius * 0.18 * rnd();

    const x = c.ax + Math.cos(ang) * r;
    const z = c.az + Math.sin(ang) * r;
    if (nearAirport(x, z)) continue;
    const h = terrainHeightMesh(x, z);
    if (h < MIN_LAND_H) continue;

    // wysokość: wysoko w centrum, 6 m na obrzeżach
    const core = 1 - Math.min(1, r / c.radius);
    let hgt = 6 + Math.pow(core, 1.5) * (c.maxH - 6) * (0.5 + 0.8 * rnd());
    if (hgt > c.maxH) hgt = c.maxH;
    if (hgt < 6) hgt = 6;
    // dominanty: wieżowiec, komin elektrociepłowni, wieża kościoła.
    // Wychodzą poza zakres 6-35 m celowo — bez nich sylwetka miasta
    // z 10 km jest płaska i nie da się odczytać, gdzie jest centrum.
    if (isDom) hgt = c.maxH + 12 + rnd() * c.maxH * 1.2;

    const fw = 9 + rnd() * 12 + hgt * 0.2;
    const fd = fw * (0.6 + rnd() * 0.75);

    // kwartały: kierunek elewacji jest wspólny dla sąsiadów (siatka ulic)
    const dq = Math.floor(valueNoise(x / 850 + 31.7, z / 850 - 12.4) * 8) * (Math.PI / 8);
    const ry = c.grid0 + dq + (rnd() - 0.5) * 0.1;

    const o = c.ready * 16;
    writeTRS(c.mat, o, x, h - 0.4, z, ry, fw, hgt, fd);

    // tynk: od szarego betonu po ciepły beż, rzadziej ceglasty
    const base = 0.46 + rnd() * 0.36;
    const warm = rnd();
    const co = c.ready * 3;
    c.col[co] = base * (0.96 + warm * 0.12);
    c.col[co + 1] = base * (0.95 + warm * 0.04);
    c.col[co + 2] = base * (0.98 - warm * 0.2);
    c.ready++;
  }
  c.rndState = _rs;
  if (c.i >= c.tries) c.done = true;
  return budget;
}

/* ------------------------------------------------------------------ */
/*  4. SIEĆ DRÓG                                                       */
/* ------------------------------------------------------------------ */

const ROAD_STEP = 140; // długość jednego segmentu wstęgi [m]
const ROAD_CHUNK = 32; // ile segmentów tworzy jednostkę strumieniowania (~4,5 km)
const LAMP_EVERY = 5; // co ile segmentów stoi latarnia

/**
 * Graf połączeń: każde miasto do trzech najbliższych sąsiadów, bez duplikatów.
 * To nie jest przebieg dróg krajowych — ma być sensowna sieć, w której
 * z powietrza widać, że miasta są ze sobą połączone.
 */
function buildEdges() {
  const edges = [];
  const seen = new Set();
  const n = CITIES.length;
  const idx = [];
  for (let i = 0; i < n; i++) {
    idx.length = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = CITIES[j].x - CITIES[i].x;
      const dz = CITIES[j].z - CITIES[i].z;
      idx.push({ j, d: dx * dx + dz * dz });
    }
    idx.sort((a, b) => a.d - b.d);
    for (let k = 0; k < 3 && k < idx.length; k++) {
      const j = idx[k].j;
      const key = i < j ? i * 1000 + j : j * 1000 + i;
      if (seen.has(key)) continue;
      seen.add(key);
      const A = CITIES[i];
      const B = CITIES[j];
      const dx = B.x - A.x;
      const dz = B.z - A.z;
      const len = Math.hypot(dx, dz);
      const rng = makeRng((0x20ad0000 ^ key) >>> 0);
      edges.push({
        a: i,
        b: j,
        len,
        // szersza wstęga między dużymi ośrodkami (droga ekspresowa)
        width: 11 + Math.min(10, (A.radius + B.radius) / 520),
        amp: (rng() - 0.5) * 2 * Math.min(2600, len * 0.07),
        wig: Math.min(900, len * 0.03),
        ns: rng() * 100,
        nSeg: Math.max(2, Math.ceil(len / ROAD_STEP)),
        mat: null,
        lamp: null,
        lampAt: null,
        n: 0,
        ln: 0,
        i: 0,
        done: false,
        chunks: null,
      });
    }
  }
  return edges;
}

const EDGES = buildEdges();

/** Punkt na łuku drogi dla parametru t ∈ <0,1>; wynik do out[0], out[1]. */
function roadPoint(e, t, out) {
  const A = CITIES[e.a];
  const B = CITIES[e.b];
  const dx = B.ax - A.ax;
  const dz = B.az - A.az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len;
  const nz = dx / len;
  const off = Math.sin(Math.PI * t) * e.amp + (valueNoise(t * 7.3 + e.ns, 3.1) - 0.5) * e.wig;
  out[0] = A.ax + dx * t + nx * off;
  out[1] = A.az + dz * t + nz * off;
}

const _p0 = [0, 0];
const _p1 = [0, 0];

/**
 * Generuje porcję segmentów drogi. Segment leżący na wodzie albo w strefie
 * lotniska jest pomijany — w tym miejscu droga po prostu się urywa, co
 * z 3000 m czyta się jak most albo obwodnica.
 */
function genEdgeStep(e, budget) {
  if (e.done) return budget;
  if (!e.mat) {
    e.mat = new Float32Array(e.nSeg * 16);
    e.lamp = new Float32Array((Math.ceil(e.nSeg / LAMP_EVERY) + 1) * 16);
    e.lampAt = new Int32Array(e.nSeg + 1);
    e.n = 0;
    e.ln = 0;
    e.i = 0;
  }
  while (e.i < e.nSeg && budget > 0) {
    const i = e.i++;
    budget--;
    const t0 = i / e.nSeg;
    const t1 = (i + 1) / e.nSeg;
    roadPoint(e, t0, _p0);
    roadPoint(e, t1, _p1);
    const x0 = _p0[0], z0 = _p0[1], x1 = _p1[0], z1 = _p1[1];
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    if (nearAirport(mx, mz)) continue;
    const h0 = terrainHeightMesh(x0, z0);
    const h1 = terrainHeightMesh(x1, z1);
    if (h0 < MIN_LAND_H || h1 < MIN_LAND_H) continue;

    const sdx = x1 - x0;
    const sdz = z1 - z0;
    const slen = Math.hypot(sdx, sdz) || 1;
    // lokalne +Z quada ma pokrywać się z kierunkiem jazdy
    const ry = Math.atan2(sdx, sdz);
    const y = (h0 + h1) * 0.5 + 1.1;
    writeTRS(e.mat, e.n * 16, mx, y, mz, ry, e.width, 1, slen * 1.18);

    if (i % LAMP_EVERY === 0) {
      // latarnia nieco z boku jezdni, jako plama światła na ziemi
      const ox = Math.cos(ry) * (e.width * 0.55);
      const oz = -Math.sin(ry) * (e.width * 0.55);
      writeTRS(e.lamp, e.ln * 16, mx + ox, y + 0.5, mz + oz, 0, 26, 1, 26);
      e.ln++;
    }
    e.n++;
    e.lampAt[e.n] = e.ln;
  }
  if (e.i >= e.nSeg) {
    e.done = true;
    buildEdgeChunks(e);
  }
  return budget;
}

/** Tnie gotowy odcinek na kawałki ~4,5 km — to jednostka strumieniowania. */
function buildEdgeChunks(e) {
  e.chunks = [];
  for (let s = 0; s < e.n; s += ROAD_CHUNK) {
    const len = Math.min(ROAD_CHUNK, e.n - s);
    let sx = 0;
    let sz = 0;
    for (let k = 0; k < len; k++) {
      sx += e.mat[(s + k) * 16 + 12];
      sz += e.mat[(s + k) * 16 + 14];
    }
    const ls = e.lampAt[s];
    const le = e.lampAt[s + len];
    e.chunks.push({ e, start: s, len, lampStart: ls, lampLen: le - ls, x: sx / len, z: sz / len });
  }
}

/* ------------------------------------------------------------------ */
/*  5. TEKSTURY (bez canvas — działa w Node)                           */
/* ------------------------------------------------------------------ */

/**
 * Siatka świecących okien jako mapa emisji. W dzień materiał ma `emissive`
 * czarne, więc tekstura nic nie kosztuje; w nocy zapala się ciepło.
 */
function makeWindowTexture() {
  const S = 32;
  const CELL = 8;
  const data = new Uint8Array(S * S * 4);
  const rng = makeRng(0x5ea17c);
  const lit = new Float32Array((S / CELL) * (S / CELL));
  for (let i = 0; i < lit.length; i++) lit[i] = rng() < 0.55 ? 0.55 + rng() * 0.45 : 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gx = (x / CELL) | 0;
      const gy = (y / CELL) | 0;
      const ix = x % CELL;
      const iy = y % CELL;
      const inWin = ix >= 2 && ix <= 5 && iy >= 2 && iy <= 6;
      const v = inWin ? lit[gy * (S / CELL) + gx] : 0;
      const o = (y * S + x) * 4;
      data[o] = Math.round(255 * v);
      data[o + 1] = Math.round(216 * v);
      data[o + 2] = Math.round(150 * v);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Miękka plama światła latarni — promieniowy zanik alfa. */
function makeGlowTexture() {
  const S = 32;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S - 0.5;
      const dy = (y + 0.5) / S - 0.5;
      const d = Math.min(1, Math.hypot(dx, dy) * 2);
      const a = Math.pow(1 - d, 2.2);
      const o = (y * S + x) * 4;
      data[o] = 255;
      data[o + 1] = 226;
      data[o + 2] = 176;
      data[o + 3] = Math.round(255 * a);
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ */
/*  6. USTAWIENIA JAKOŚCI                                              */
/* ------------------------------------------------------------------ */

/**
 * `range` to promień strumieniowania. Z 3000 m widać kilkadziesiąt km,
 * stąd 28 km na 'high'. 'low' tnie realnie: połowa zasięgu, piąta część
 * instancji, zero dróg i latarni (czyli 2 drawcalle zamiast 4).
 */
const QUALITY = {
  low: {
    range: 14000,
    cityCap: 1400,
    cityFrac: 0.45,
    vCell: 1800, vGrid: 9, vPer: 6,
    roads: false, roadCap: 1, lampCap: 1,
    genCity: 260, genRoad: 0, genTiles: 2,
  },
  medium: {
    range: 22000,
    cityCap: 3600,
    cityFrac: 0.75,
    vCell: 1800, vGrid: 11, vPer: 9,
    roads: true, roadCap: 1500, lampCap: 320,
    genCity: 380, genRoad: 200, genTiles: 3,
  },
  high: {
    range: 28000,
    cityCap: 7000,
    cityFrac: 1,
    vCell: 1800, vGrid: 15, vPer: 11,
    roads: true, roadCap: 2600, lampCap: 540,
    genCity: 450, genRoad: 260, genTiles: 4,
  },
};

export { QUALITY as URBAN_QUALITY };

/* ------------------------------------------------------------------ */
/*  7. MODUŁ                                                           */
/* ------------------------------------------------------------------ */

/**
 * @param {THREE.Scene} scene
 * @param {{ quality?: 'low'|'medium'|'high', night?: boolean }} [options]
 */
export function createUrban(scene, options) {
  resolveAllAnchors();

  const group = new THREE.Group();
  group.name = 'urban';
  scene.add(group);

  /* --- współdzielone zasoby (nie zmieniają się przy zmianie jakości) --- */
  const winTex = makeWindowTexture();
  const glowTex = makeGlowTexture();

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  boxGeo.translate(0, 0.5, 0); // origin w podstawie — skala Y = wysokość budynku

  const quadGeo = new THREE.PlaneGeometry(1, 1);
  quadGeo.rotateX(-Math.PI / 2); // leży na ziemi, długość wzdłuż lokalnego Z

  // JEDEN materiał dla zabudowy miejskiej i wiejskiej: kolor różnicuje
  // instanceColor, więc noc przełącza się w jednym miejscu.
  const matBuilding = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0x000000,
    emissiveMap: winTex,
    flatShading: true,
  });
  const matRoad = new THREE.MeshLambertMaterial({
    color: 0x2f3034,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const matLamp = new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  let q = QUALITY.high;
  let night = false;

  /** @type {THREE.InstancedMesh} */ let cityMesh = null;
  /** @type {THREE.InstancedMesh} */ let villageMesh = null;
  /** @type {THREE.InstancedMesh} */ let roadMesh = null;
  /** @type {THREE.InstancedMesh} */ let lampMesh = null;

  /* ---------- stan strumieniowania (bufory preallokowane) ---------- */
  const order = new Int32Array(CITIES.length);
  const odist = new Float32Array(CITIES.length);
  let packedMask = -1; // bitowa maska spakowanych miast — wymusza repack

  const MAX_CHUNKS = 1024;
  const chunkList = new Array(MAX_CHUNKS);
  let chunkCount = 0;
  const corder = new Int32Array(MAX_CHUNKS);
  const cdist = new Float32Array(MAX_CHUNKS);
  let roadPackX = Infinity;
  let roadPackZ = Infinity;
  let roadDirty = true;

  /* ---------- pole wsi: toroidalne kafle, jak drzewa w world.js ---------- */
  let vCellX = null;
  let vCellZ = null;
  let vFill = null; // ile instancji trzyma każdy slot — tylko do statystyk
  let vUsed = 0;
  let vCenterX = 0x7fffffff;
  let vCenterZ = 0x7fffffff;
  let vQueue = 0;
  let vOrder = null;

  /** Kolejność odświeżania kafli: od środka pola na zewnątrz. */
  function buildVillageOrder() {
    const r = (q.vGrid - 1) / 2;
    const list = [];
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        list.push({ dx, dz, d2: dx * dx + dz * dz });
      }
    }
    list.sort((a, b) => a.d2 - b.d2);
    vOrder = list;
  }

  /**
   * Wypełnia jeden kafel wsi. Przysiółek to skupisko 4-14 chałup ustawionych
   * wzdłuż jednej osi (droga przez wieś) — stąd ulicówki, a nie kropki.
   *
   * ⚠ ZAWARTOŚĆ KAFLA ZALEŻY WYŁĄCZNIE OD (cx, cz) — nigdy od jego położenia
   * względem kamery. To nie jest kosmetyka, tylko warunek poprawności pola
   * toroidalnego: kafel jest wypełniany RAZ, gdy wchodzi na KRAWĘDŹ pola,
   * i nie jest przeliczany, kiedy dryfuje do środka. Gdyby gęstość gasła
   * przy krawędzi (klasyczne wygaszanie „żeby nie było widać okręgu"), każdy
   * kafel zapamiętałby na zawsze zerową gęstość z chwili wejścia i po minucie
   * lotu pole byłoby puste. Zmierzone na pierwszej wersji: 347 chałup na
   * starcie, 0 po 600 klatkach.
   *
   * Brak wygaszania nie szkodzi: wieś wchodzi do pola 13 km od kamery, gdzie
   * chałupa ma poniżej dwóch pikseli.
   */
  function fillVillageCell(cx, cz) {
    const per = q.vPer;
    const slot = mod(cx, q.vGrid) * q.vGrid + mod(cz, q.vGrid);
    const base = slot * per;
    const arr = villageMesh.instanceMatrix.array;
    const carr = villageMesh.instanceColor.array;
    seedRnd(0xb105a ^ (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)));
    const ox = cx * q.vCell;
    const oz = cz * q.vCell;

    let n = 0;
    const clusters = rnd() < 0.42 ? (rnd() < 0.22 ? 2 : 1) : 0;
    for (let c = 0; c < clusters && n < per; c++) {
      const px = ox + (rnd() - 0.5) * q.vCell * 0.85;
      const pz = oz + (rnd() - 0.5) * q.vCell * 0.85;
      const axis = rnd() * Math.PI * 2;
      const k = 4 + Math.floor(rnd() * 10);
      if (insideCity(px, pz, 1.12)) continue;
      if (nearAirport(px, pz)) continue;
      if (terrainHeightMesh(px, pz) < MIN_LAND_H + 2) continue;
      const ca = Math.cos(axis);
      const sa = Math.sin(axis);
      for (let j = 0; j < k && n < per; j++) {
        const along = (rnd() - 0.5) * 320;
        const side = (rnd() < 0.5 ? -1 : 1) * (26 + rnd() * 48);
        const x = px + ca * along - sa * side;
        const z = pz + sa * along + ca * side;
        if (nearAirport(x, z)) continue;
        const h = terrainHeightMesh(x, z);
        if (h < MIN_LAND_H) continue;
        const hgt = 5 + rnd() * 6;
        writeTRS(
          arr, (base + n) * 16,
          x, h - 0.3, z,
          axis + (rnd() - 0.5) * 0.25,
          8 + rnd() * 10, hgt, 7 + rnd() * 8
        );
        const b = 0.5 + rnd() * 0.33;
        const co = (base + n) * 3;
        carr[co] = b * 1.02;
        carr[co + 1] = b * 0.97;
        carr[co + 2] = b * 0.86;
        n++;
      }
    }
    clearRange(arr, base + n, base + per);
    vUsed += n - vFill[slot];
    vFill[slot] = n;
    vCellX[slot] = cx;
    vCellZ[slot] = cz;
    villageMesh.instanceMatrix.needsUpdate = true;
    villageMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Przemiata listę kafli RUCHEM CIĄGŁYM, bez zerowania kursora przy każdej
   * zmianie kafla centralnego.
   *
   * Pierwsza wersja resetowała kursor na 0 po każdym przekroczeniu granicy
   * kafla. Przy prędkości przelotowej kamera przekracza granicę co ~10 klatek,
   * czyli zanim kursor zdążył dojść do świeżo unieważnionego, DALEKIEGO rzędu
   * kafli — pole wsi wysychało w ciągu minuty lotu do zera. Przewijanie
   * kursora w kółko kosztuje tyle samo (pominięcie aktualnego kafla jest
   * darmowe), ale żaden kafel nie może już zostać pominięty w nieskończoność.
   */
  function updateVillages(camX, camZ) {
    const cx0 = Math.round(camX / q.vCell);
    const cz0 = Math.round(camZ / q.vCell);
    let budget = q.genTiles;
    if (cx0 !== vCenterX || cz0 !== vCenterZ) {
      const jump = Math.max(Math.abs(cx0 - vCenterX), Math.abs(cz0 - vCenterZ));
      vCenterX = cx0;
      vCenterZ = cz0;
      // skok większy niż całe pole (start lotu, zmiana lotniska) — budujemy
      // od razu, bo doczytywanie przez kilkadziesiąt klatek widać jako
      // wyrastanie wsi spod ziemi
      if (jump > q.vGrid) {
        vQueue = 0;
        budget = vOrder.length;
      }
    }
    let seen = 0;
    let done = 0;
    while (seen < vOrder.length && done < budget) {
      if (vQueue >= vOrder.length) vQueue = 0;
      const o = vOrder[vQueue++];
      seen++;
      const cx = vCenterX + o.dx;
      const cz = vCenterZ + o.dz;
      const slot = mod(cx, q.vGrid) * q.vGrid + mod(cz, q.vGrid);
      if (vCellX[slot] === cx && vCellZ[slot] === cz) continue;
      fillVillageCell(cx, cz);
      done++;
    }
  }

  /* ---------- pakowanie miast ---------- */

  function packCities(camX, camZ) {
    const cap = cityMesh.count;
    const arr = cityMesh.instanceMatrix.array;
    const carr = cityMesh.instanceColor.array;

    let m = 0;
    let mask = 0;
    for (let i = 0; i < CITIES.length; i++) {
      const c = CITIES[i];
      if (!c.done || c.ready === 0) continue;
      const dx = c.ax - camX;
      const dz = c.az - camZ;
      const d2 = dx * dx + dz * dz;
      // margines promienia miasta — Warszawa „wchodzi" gdy widać jej brzeg
      const lim = q.range + c.radius;
      if (d2 > lim * lim) continue;
      order[m] = i;
      odist[m] = d2;
      m++;
      mask |= 1 << i;
    }
    if (mask === packedMask) return;
    packedMask = mask;

    // sortowanie wstawianiem — m ≤ 15, zero alokacji
    for (let a = 1; a < m; a++) {
      const vi = order[a];
      const vd = odist[a];
      let b = a - 1;
      while (b >= 0 && odist[b] > vd) {
        order[b + 1] = order[b];
        odist[b + 1] = odist[b];
        b--;
      }
      order[b + 1] = vi;
      odist[b + 1] = vd;
    }

    let w = 0;
    for (let k = 0; k < m && w < cap; k++) {
      const c = CITIES[order[k]];
      let take = Math.ceil(c.ready * q.cityFrac);
      if (take > c.ready) take = c.ready;
      if (take > cap - w) take = cap - w;
      const src = c.mat;
      const scol = c.col;
      const dm = w * 16;
      const dc = w * 3;
      for (let t = 0; t < take * 16; t++) arr[dm + t] = src[t];
      for (let t = 0; t < take * 3; t++) carr[dc + t] = scol[t];
      w += take;
    }
    clearRange(arr, w, cap);
    cityMesh.instanceMatrix.needsUpdate = true;
    cityMesh.instanceColor.needsUpdate = true;
  }

  /* ---------- pakowanie dróg i latarni ---------- */

  function packRoads(camX, camZ) {
    if (!q.roads) return;
    const cap = roadMesh.count;
    const lcap = lampMesh.count;
    const arr = roadMesh.instanceMatrix.array;
    const larr = lampMesh.instanceMatrix.array;
    const r2 = q.range * q.range;

    let m = 0;
    for (let i = 0; i < chunkCount; i++) {
      const ch = chunkList[i];
      const dx = ch.x - camX;
      const dz = ch.z - camZ;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      corder[m] = i;
      cdist[m] = d2;
      m++;
    }
    for (let a = 1; a < m; a++) {
      const vi = corder[a];
      const vd = cdist[a];
      let b = a - 1;
      while (b >= 0 && cdist[b] > vd) {
        corder[b + 1] = corder[b];
        cdist[b + 1] = cdist[b];
        b--;
      }
      corder[b + 1] = vi;
      cdist[b + 1] = vd;
    }

    let w = 0;
    let lw = 0;
    for (let k = 0; k < m && w < cap; k++) {
      const ch = chunkList[corder[k]];
      let take = ch.len;
      if (take > cap - w) take = cap - w;
      const src = ch.e.mat;
      const so = ch.start * 16;
      const dm = w * 16;
      for (let t = 0; t < take * 16; t++) arr[dm + t] = src[so + t];
      w += take;

      let ltake = ch.lampLen;
      if (ltake > lcap - lw) ltake = lcap - lw;
      if (ltake > 0) {
        const lsrc = ch.e.lamp;
        const lso = ch.lampStart * 16;
        const ldm = lw * 16;
        for (let t = 0; t < ltake * 16; t++) larr[ldm + t] = lsrc[lso + t];
        lw += ltake;
      }
    }
    clearRange(arr, w, cap);
    clearRange(larr, lw, lcap);
    roadMesh.instanceMatrix.needsUpdate = true;
    lampMesh.instanceMatrix.needsUpdate = true;
  }

  /* ---------- budowa / przebudowa pul ---------- */

  function makeInstanced(geo, mat, count, name, withColor) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.name = name;
    m.frustumCulled = false; // instancje żyją wokół kamery
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    clearRange(m.instanceMatrix.array, 0, m.count);
    m.instanceMatrix.needsUpdate = true;
    if (withColor) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.count * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor.array.fill(1);
      m.instanceColor.needsUpdate = true;
    }
    group.add(m);
    return m;
  }

  function buildPools() {
    for (const m of [cityMesh, villageMesh, roadMesh, lampMesh]) {
      if (m) {
        group.remove(m);
        m.dispose();
      }
    }
    cityMesh = makeInstanced(boxGeo, matBuilding, q.cityCap, 'urban-city', true);
    villageMesh = makeInstanced(boxGeo, matBuilding, q.vGrid * q.vGrid * q.vPer, 'urban-village', true);
    roadMesh = makeInstanced(quadGeo, matRoad, q.roadCap, 'urban-roads', false);
    lampMesh = makeInstanced(quadGeo, matLamp, q.lampCap, 'urban-lamps', false);
    roadMesh.renderOrder = -1; // pod budynkami
    roadMesh.visible = q.roads;
    lampMesh.visible = q.roads && night;

    // EDGES i dane miast żyją na poziomie MODUŁU (druga instancja urban nie
    // liczy terenu po raz drugi). Dlatego przy każdej budowie pul zbieramy
    // kawałki dróg wygenerowane wcześniej — inaczej kolejny createUrban
    // zastałby wszystkie odcinki „done" i nie dodał ich do listy.
    chunkCount = 0;
    for (let i = 0; i < EDGES.length; i++) {
      const e = EDGES[i];
      if (!e.done || !e.chunks) continue;
      for (let k = 0; k < e.chunks.length && chunkCount < MAX_CHUNKS; k++) {
        chunkList[chunkCount++] = e.chunks[k];
      }
    }

    buildVillageOrder();
    vCellX = new Int32Array(q.vGrid * q.vGrid).fill(0x7fffffff);
    vCellZ = new Int32Array(q.vGrid * q.vGrid).fill(0x7fffffff);
    vFill = new Int32Array(q.vGrid * q.vGrid);
    vUsed = 0;
    vCenterX = 0x7fffffff;
    vCenterZ = 0x7fffffff;
    vQueue = 0;
    packedMask = -1;
    roadDirty = true;
    roadPackX = Infinity;
    roadPackZ = Infinity;
  }

  function applyNight() {
    if (night) {
      matBuilding.emissive.setRGB(1, 0.82, 0.5);
      matBuilding.emissiveIntensity = 1.35;
      matRoad.color.setHex(0x232428);
    } else {
      matBuilding.emissive.setRGB(0, 0, 0);
      matBuilding.emissiveIntensity = 1;
      matRoad.color.setHex(0x2f3034);
    }
    matBuilding.needsUpdate = true;
    if (lampMesh) lampMesh.visible = q.roads && night;
  }

  if (options && options.quality && QUALITY[options.quality]) q = QUALITY[options.quality];
  night = !!(options && options.night);
  buildPools();
  applyNight();

  /* ---------- pętla ---------- */

  let disposed = false;

  /**
   * @param {number} dt sekundy od poprzedniej klatki (nieużywane poza
   *        zabezpieczeniem przed wywołaniem bez argumentów)
   * @param {{x:number,y:number,z:number}} cameraPosition
   */
  function update(dt, cameraPosition) {
    if (disposed || !cameraPosition) return;
    const camX = cameraPosition.x;
    const camZ = cameraPosition.z;
    if (!Number.isFinite(camX) || !Number.isFinite(camZ)) return;

    /* 1. generacja miast w zasięgu + margines (zanim staną się widoczne) */
    let budget = q.genCity;
    const genLim = q.range + 7000;
    for (let i = 0; i < CITIES.length && budget > 0; i++) {
      const c = CITIES[i];
      if (c.done) continue;
      const dx = c.x - camX;
      const dz = c.z - camZ;
      const lim = genLim + c.radius;
      if (dx * dx + dz * dz > lim * lim) continue;
      budget = genCityStep(c, budget);
    }

    /* 2. generacja dróg */
    if (q.roads) {
      let rbudget = q.genRoad;
      for (let i = 0; i < EDGES.length && rbudget > 0; i++) {
        const e = EDGES[i];
        if (e.done) continue;
        // odległość kamery od odcinka miasto-miasto
        const A = CITIES[e.a];
        const B = CITIES[e.b];
        const ex = B.x - A.x;
        const ez = B.z - A.z;
        const l2 = ex * ex + ez * ez || 1;
        let t = ((camX - A.x) * ex + (camZ - A.z) * ez) / l2;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const qx = A.x + ex * t - camX;
        const qz = A.z + ez * t - camZ;
        const lim = genLim + Math.abs(e.amp) + e.wig;
        if (qx * qx + qz * qz > lim * lim) continue;
        rbudget = genEdgeStep(e, rbudget);
        if (e.done && e.chunks) {
          for (let k = 0; k < e.chunks.length && chunkCount < MAX_CHUNKS; k++) {
            chunkList[chunkCount++] = e.chunks[k];
          }
          roadDirty = true;
        }
      }
    }

    /* 3. pakowanie */
    packCities(camX, camZ);
    updateVillages(camX, camZ);
    if (q.roads) {
      const mdx = camX - roadPackX;
      const mdz = camZ - roadPackZ;
      if (roadDirty || mdx * mdx + mdz * mdz > 600 * 600) {
        roadPackX = camX;
        roadPackZ = camZ;
        roadDirty = false;
        packRoads(camX, camZ);
      }
    }
    void dt;
  }

  /** Zapala okna i latarnie (true) albo wraca do materiałów dziennych. */
  function setNight(value) {
    night = !!value;
    applyNight();
  }

  /** 'low' | 'medium' | 'high' — realnie zmienia zasięg i wielkość pul. */
  function setQuality(name) {
    const next = QUALITY[name];
    if (!next || next === q) return;
    q = next;
    buildPools();
    applyNight();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const m of [cityMesh, villageMesh, roadMesh, lampMesh]) {
      if (m) {
        group.remove(m);
        m.dispose();
      }
    }
    cityMesh = villageMesh = roadMesh = lampMesh = null;
    if (group.parent) group.parent.remove(group);
    boxGeo.dispose();
    quadGeo.dispose();
    matBuilding.dispose();
    matRoad.dispose();
    matLamp.dispose();
    winTex.dispose();
    glowTex.dispose();
  }

  /** Diagnostyka (HUD / testy): ile instancji i drawcalli naprawdę kosztuje. */
  function stats() {
    return {
      quality: q === QUALITY.low ? 'low' : q === QUALITY.medium ? 'medium' : 'high',
      range: q.range,
      city: cityMesh ? cityMesh.count : 0,
      village: villageMesh ? villageMesh.count : 0,
      villageUsed: vUsed,
      roads: roadMesh && roadMesh.visible ? roadMesh.count : 0,
      lamps: lampMesh && q.roads ? lampMesh.count : 0,
      drawcalls: q.roads ? (night ? 4 : 3) : 2,
      chunks: chunkCount,
    };
  }

  return { group, update, setNight, setQuality, dispose, stats, cities: CITIES };
}

export { CITIES as URBAN_CITIES };
