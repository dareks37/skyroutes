import { AIRPORTS } from './airports.js';

/* ---------- prosty, deterministyczny szum wartościowy ---------- */

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smoothstep01(x - xi);
  const v = smoothstep01(y - yi);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, octaves = 4) {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return smoothstep01(t);
}

/* ------------------------------------------------------------------ */
/*  UKSZTAŁTOWANIE TERENU — fragment Polski w skali odległości 1:3     */
/* ------------------------------------------------------------------ */

/**
 * Bok mapy. Musi objąć wszystkie lotniska z zapasem: najdalszy punkt od
 * środka to Gdańsk (z = −51,1 km), zaraz za nim Warszawa (x = +50,3 km).
 * Przy boku 130 km połowa wynosi 65 km, czyli ok. 14 km zapasu za
 * najdalszym lotniskiem — tyle, żeby nie było widać krawędzi świata
 * podczas podejścia.
 */
export const WORLD_SIZE = 130000;
export const SEA_LEVEL = 0;

/* ---------- projekcja: świat gry -> stopnie geograficzne ----------
 * Odwrotność wzorów użytych w airports.js. Potrzebna, żeby rozmieszczać
 * elementy krajobrazu (brzeg morza, Wisła) według prawdziwych współrzędnych,
 * a nie na oko. Skala 1:3 dotyczy wyłącznie odległości.            */
const PROJ_LON0 = 18.753241;
const PROJ_LAT0 = 52.988148;
const PROJ_MX = 68130 / 3; // metrów świata na stopień długości
const PROJ_MZ = 110400 / 3; // metrów świata na stopień szerokości

/** Przelicza stopnie geograficzne na współrzędne świata gry. */
export function geoToWorld(lat, lon) {
  return { x: (lon - PROJ_LON0) * PROJ_MX, z: -(lat - PROJ_LAT0) * PROJ_MZ };
}

/* ---------- linia brzegowa Bałtyku ----------
 * Brzeg biegnie z grubsza równoleżnikowo, a w okolicy Gdańska wcina się
 * w ląd Zatoką Gdańską. Modelujemy go jako „z brzegu w funkcji x”:
 * im mniejsze z, tym dalej na północ, więc morze jest tam, gdzie
 * z < zBrzegu(x).                                                   */
const COAST_BASE = geoToWorld(54.72, PROJ_LON0).z; // otwarte morze na zachodzie
const BAY_CENTER_X = geoToWorld(54.5, 18.75).x;    // oś Zatoki Gdańskiej

function coastZ(x) {
  // podstawowy przebieg brzegu + łagodne wygięcia
  let zc = COAST_BASE + (fbm(x / 26000 + 4.3, 0.37, 2) - 0.5) * 5200;

  // Zatoka Gdańska — wcięcie w ląd na wschód od Półwyspu Helskiego
  const dBay = (x - BAY_CENTER_X) / 17000;
  zc += Math.exp(-dBay * dBay) * 11500;

  return zc;
}

/**
 * Półwysep Helski — wąska mierzeja odcinająca zatokę od otwartego morza.
 * Zwraca 0..1: jak bardzo dany punkt leży na mierzei.
 */
function helSpit(x, z) {
  const start = geoToWorld(54.6, 18.46); // nasada półwyspu
  const t = (x - start.x) / 11000;       // wzdłuż osi, 0 = nasada
  if (t < -0.15 || t > 1.15) return 0;
  // oś półwyspu wygina się ku północnemu wschodowi
  const axisZ = start.z - t * 9200 - Math.sin(t * 2.1) * 1400;
  const width = 900 - t * 320;           // zwęża się ku końcówce
  const d = Math.abs(z - axisZ) / Math.max(260, width);
  return Math.max(0, 1 - d * d);
}

/* ---------- dolina Wisły ----------
 * Rzeka wchodzi na mapę od południowego wschodu, mija Warszawę i płynie
 * na północny zachód do ujścia pod Gdańskiem. Punkty węzłowe wzięte
 * z prawdziwych współrzędnych i przeliczone tą samą projekcją.       */
const VISTULA = [
  geoToWorld(51.60, 21.45), // powyżej Warszawy (Dęblin)
  geoToWorld(52.10, 21.10), // Warszawa od południa
  geoToWorld(52.25, 20.95), // Warszawa — most
  geoToWorld(52.45, 20.70), // ujście Narwi pod Modlinem
  geoToWorld(52.75, 19.05), // Płock
  geoToWorld(53.05, 18.60), // Toruń
  geoToWorld(53.50, 18.75), // Chełmno
  geoToWorld(54.10, 18.90), // Tczew
  geoToWorld(54.35, 18.95), // ujście
];

/** Odległość punktu od łamanej Wisły (w metrach) oraz postęp wzdłuż biegu. */
function vistulaDistance(x, z) {
  let best = Infinity;
  let bestT = 0;
  for (let i = 0; i < VISTULA.length - 1; i++) {
    const a = VISTULA[i];
    const b = VISTULA[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      bestT = (i + t) / (VISTULA.length - 1);
    }
  }
  return { d: best, t: bestT };
}

/* ---------- jeziora ---------- */
const LAKES = [
  { p: geoToWorld(52.46, 16.75), r: 1500, depth: 14 }, // Kierskie pod Poznaniem
  { p: geoToWorld(52.47, 21.02), r: 2600, depth: 11 }, // Zalew Zegrzyński
  { p: geoToWorld(54.03, 18.10), r: 1400, depth: 16 }, // jeziora kaszubskie
  { p: geoToWorld(53.72, 17.55), r: 1200, depth: 13 },
  { p: geoToWorld(53.60, 20.60), r: 1700, depth: 12 }, // pojezierze mazurskie
];

/**
 * Wysokość terenu w metrach dla punktu (x, z).
 *
 * Teren odwzorowuje realia: niziny 60-150 m, morenowe wzniesienia Kaszub
 * do ok. 300 m, obniżenie doliny Wisły i Bałtyk na północy. Nie ma tu gór —
 * trójkąt Gdańsk-Poznań-Warszawa to najbardziej płaski fragment Polski.
 * Lotniska są wypłaszczane na końcu, bo pas z jakimkolwiek nachyleniem
 * fizyka zaklasyfikowałaby jako zbocze i każde lądowanie byłoby katastrofą.
 */
export function terrainHeight(x, z) {
  /* --- tło: niziny z łagodną falą --- */
  let h = 72 + (fbm(x / 21000 + 11.3, z / 21000 - 4.1, 3) - 0.5) * 95;

  /* --- Pojezierze Kaszubskie i Wysoczyzna Gdańska --- */
  const kasz = geoToWorld(54.15, 18.05);
  const dk = Math.hypot((x - kasz.x) / 15500, (z - kasz.z) / 12500);
  h += Math.max(0, 1 - dk * dk) * 215 * (0.55 + fbm(x / 5200, z / 5200, 2) * 0.9);

  /* --- Pojezierze Mazurskie na północnym wschodzie --- */
  const maz = geoToWorld(53.75, 20.90);
  const dm = Math.hypot((x - maz.x) / 17000, (z - maz.z) / 13000);
  h += Math.max(0, 1 - dm * dm) * 95 * (0.6 + fbm(x / 6100 + 3.1, z / 6100, 2) * 0.8);

  /* --- faktura w średniej i drobnej skali --- */
  h += (fbm(x / 3400 - 2.1, z / 3400 + 7.4, 3) - 0.5) * 42;
  h += (fbm(x / 900, z / 900, 2) - 0.5) * 11;

  /* --- dolina Wisły: szerokie obniżenie wzdłuż biegu rzeki --- */
  const vis = vistulaDistance(x, z);
  if (vis.d < 9000) {
    const valley = 1 - smoothstep(1800, 9000, vis.d);
    // w dolnym biegu dolina schodzi praktycznie do poziomu morza
    const bedLevel = 58 * (1 - vis.t) + 2 * vis.t;
    h = h * (1 - valley) + bedLevel * valley;
    // samo koryto jeszcze niżej, żeby woda miała gdzie stanąć
    if (vis.d < 700) h -= (1 - vis.d / 700) * 9;
  }

  /* --- jeziora --- */
  for (const lake of LAKES) {
    const d = Math.hypot(x - lake.p.x, z - lake.p.z);
    if (d < lake.r * 1.8) {
      const t = 1 - smoothstep(lake.r * 0.7, lake.r * 1.8, d);
      h = h * (1 - t) + (-lake.depth) * t;
    }
  }

  /* --- Bałtyk --- */
  const zc = coastZ(x);
  if (z < zc + 2600) {
    // im dalej na północ od brzegu, tym głębiej; przy brzegu płycizna
    const sea = smoothstep(zc + 2600, zc - 7000, z);
    const depth = -6 - 150 * smoothstep(zc, zc - 26000, z);
    h = h * (1 - sea) + depth * sea;

    // Półwysep Helski wystaje ponad wodę
    const hel = helSpit(x, z);
    if (hel > 0) h = h * (1 - hel) + (3 + hel * 7) * hel;
  }

  /* --- wypłaszczenie wokół lotnisk (musi być ostatnie) --- */
  for (const ap of AIRPORTS) {
    const d = Math.hypot(x - ap.x, z - ap.z);
    const outer = ap.flatRadius * 2.6;
    if (d < outer) {
      const t = 1 - smoothstep(ap.flatRadius, outer, d);
      h = h * (1 - t) + ap.elevation * t;
    }
  }

  return h;
}

/* ---------- powierzchnia RENDEROWANA (siatka terenu) ---------- */

/**
 * Liczba segmentów siatki terenu na bok mapy.
 *
 * ⚠ UWAGA — MUSI być identyczna z `TERRAIN_SEGMENTS` w world.js (funkcja
 * `buildTerrain`). Jeżeli ktoś zmieni jedną z tych wartości bez drugiej,
 * fizyka znów zacznie liczyć inny teren niż ten, który widzi gracz, i samolot
 * będzie przenikał przez góry albo lewitował nad szczytami.
 *
 * Powód istnienia tej stałej: world.js buduje teren jako PlaneGeometry
 * o skończonej liczbie segmentów. Wysokości wierzchołków biorą się
 * z `terrainHeight()`, ale POMIĘDZY wierzchołkami renderowany jest płaski
 * trójkąt — nie gładka funkcja. Fizyka musi pytać dokładnie o ten trójkąt.
 */
export const TERRAIN_SEGMENTS = 320;

const TERRAIN_STEP = WORLD_SIZE / TERRAIN_SEGMENTS; // bok komórki ≈ 281 m
const TERRAIN_HALF = WORLD_SIZE / 2;
const VERTS_PER_ROW = TERRAIN_SEGMENTS + 1;

/**
 * Pamięć podręczna wysokości wierzchołków kraty. Kluczem jest indeks
 * wierzchołka (iz * VERTS_PER_ROW + ix), więc zbiór jest z natury ograniczony
 * do 321×321 ≈ 103 tys. wpisów — czyli tyle, ile liczy cała siatka terenu.
 * `terrainHeight()` to fbm z kilkoma oktawami, a kolizja wielopunktowa odpytuje
 * teren kilkanaście razy na krok fizyki — bez cache byłoby to zauważalnie drogie.
 */
const _vertexCache = new Map();
const VERTEX_CACHE_LIMIT = 150000; // bezpiecznik, gdyby ktoś podniósł segmenty

function vertexHeight(ix, iz) {
  const key = iz * VERTS_PER_ROW + ix;
  const cached = _vertexCache.get(key);
  if (cached !== undefined) return cached;
  const h = terrainHeight(-TERRAIN_HALF + ix * TERRAIN_STEP, -TERRAIN_HALF + iz * TERRAIN_STEP);
  if (_vertexCache.size >= VERTEX_CACHE_LIMIT) _vertexCache.clear();
  _vertexCache.set(key, h);
  return h;
}

/** Współrzędne komórki kraty + położenie wewnątrz niej dla punktu (x, z). */
function cellOf(x, z) {
  const gx = (x + TERRAIN_HALF) / TERRAIN_STEP;
  const gz = (z + TERRAIN_HALF) / TERRAIN_STEP;
  let ix = Math.floor(gx);
  let iz = Math.floor(gz);
  // poza mapą trzymamy się skrajnej komórki — teren nie „znika" za krawędzią
  if (ix < 0) ix = 0;
  else if (ix > TERRAIN_SEGMENTS - 1) ix = TERRAIN_SEGMENTS - 1;
  if (iz < 0) iz = 0;
  else if (iz > TERRAIN_SEGMENTS - 1) iz = TERRAIN_SEGMENTS - 1;
  return { ix, iz, fx: gx - ix, fz: gz - iz };
}

/**
 * Wysokość POWIERZCHNI RENDEROWANEJ w punkcie (x, z) — dokładnie to, po czym
 * ślizga się wzrok gracza. Interpolacja po WŁAŚCIWYM trójkącie, nie biliniowa.
 *
 * Podział kwadratu w PlaneGeometry (three.js, `PlaneGeometry.js`):
 *   a = ix     + (seg+1) * iz
 *   b = ix     + (seg+1) * (iz+1)
 *   c = (ix+1) + (seg+1) * (iz+1)
 *   d = (ix+1) + (seg+1) * iz
 *   indices.push(a, b, d);  indices.push(b, c, d);
 * Przekątna łączy więc b = (ix, iz+1) z d = (ix+1, iz), czyli biegnie wzdłuż
 * linii fx + fz = 1 (antyprzekątna komórki).
 *   • trójkąt A = (a, b, d) zajmuje obszar fx + fz ≤ 1,
 *   • trójkąt B = (b, c, d) zajmuje obszar fx + fz ≥ 1.
 * Mapowanie indeksów na świat jest zgodne z `_vertexToWorld()` w world.js:
 * x rośnie z ix, z rośnie z iz (po `geo.rotateX(-PI/2)`).
 */
export function terrainHeightMesh(x, z) {
  const { ix, iz, fx, fz } = cellOf(x, z);
  const h00 = vertexHeight(ix, iz);
  const h10 = vertexHeight(ix + 1, iz);
  const h01 = vertexHeight(ix, iz + 1);
  if (fx + fz <= 1) {
    // trójkąt A — płaszczyzna przez (0,0), (0,1), (1,0)
    return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  }
  // trójkąt B — płaszczyzna przez (0,1), (1,1), (1,0)
  const h11 = vertexHeight(ix + 1, iz + 1);
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}

/**
 * Nachylenie renderowanej ścianki terenu pod punktem (x, z) — tangens kąta
 * (0 = płasko, 1 = 45°). Liczone z tego samego trójkąta, po którym interpoluje
 * `terrainHeightMesh`, więc jest DOKŁADNE, a nie przybliżone różnicami skończonymi.
 */
export function terrainSlopeMesh(x, z) {
  const { ix, iz, fx, fz } = cellOf(x, z);
  const h00 = vertexHeight(ix, iz);
  const h10 = vertexHeight(ix + 1, iz);
  const h01 = vertexHeight(ix, iz + 1);
  let dhdx;
  let dhdz;
  if (fx + fz <= 1) {
    dhdx = (h10 - h00) / TERRAIN_STEP;
    dhdz = (h01 - h00) / TERRAIN_STEP;
  } else {
    const h11 = vertexHeight(ix + 1, iz + 1);
    dhdx = (h11 - h01) / TERRAIN_STEP;
    dhdz = (h11 - h10) / TERRAIN_STEP;
  }
  return Math.hypot(dhdx, dhdz);
}

/**
 * Kolor terenu zależny od wysokości i nachylenia (zwraca [r,g,b] 0..1).
 *
 * Paleta polska: najwyższy punkt mapy leży poniżej 350 m, więc progi skał
 * i śniegu nie mają już zastosowania. Zamiast tego rozróżniamy to, co
 * naprawdę widać z powietrza nad nizinami: piaszczyste plaże, pola uprawne
 * w kilku odcieniach, łąki i ciemne kompleksy leśne. Lasy sadzimy wyżej
 * i na stromiźnie, bo tam rolnictwo nie sięga.
 */
export function terrainColor(h, slope) {
  let c;
  if (h < 0.5) c = [0.62, 0.60, 0.46];        // płycizna / dno
  else if (h < 6) c = [0.78, 0.73, 0.55];     // plaża, mierzeja
  else if (h < 70) c = [0.42, 0.50, 0.26];    // niziny: pola i łąki
  else if (h < 150) c = [0.36, 0.45, 0.23];   // wyżej: mozaika pól
  else if (h < 240) c = [0.28, 0.39, 0.21];   // pogranicze lasów
  else c = [0.21, 0.32, 0.17];                // zwarte kompleksy leśne

  // Strome zbocza (krawędzie dolin, skarpy morenowe) zostają zalesione
  // albo odsłonięte — w obu wypadkach ciemniejsze i bardziej szare.
  const steep = smoothstep(0.08, 0.3, slope);
  c = [
    c[0] * (1 - steep) + 0.30 * steep,
    c[1] * (1 - steep) + 0.33 * steep,
    c[2] * (1 - steep) + 0.22 * steep,
  ];

  return c;
}
