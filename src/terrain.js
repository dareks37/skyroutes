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

/** Gładkie okno o zwartym nośniku: 1 w środku, 0 dla |d| >= r, zero pochodnej na brzegach. */
function bump(d, r) {
  const t = 1 - (d * d) / (r * r);
  return t <= 0 ? 0 : t * t;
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

/**
 * Liczba segmentów siatki terenu na bok mapy.
 *
 * ⚠ world.js buduje teren z tej samej stałej (import), więc fizyka i obraz
 * zawsze liczą ten sam trójkąt. Nie duplikować tej wartości w innych plikach.
 *
 * Powód istnienia tej stałej: world.js buduje teren jako PlaneGeometry
 * o skończonej liczbie segmentów. Wysokości wierzchołków biorą się
 * z `terrainHeight()`, ale POMIĘDZY wierzchołkami renderowany jest płaski
 * trójkąt — nie gładka funkcja. Fizyka musi pytać dokładnie o ten trójkąt.
 *
 * DOBÓR LICZBY: przy boku 90 km i 320 segmentach komórka miała 281 m.
 * Po powiększeniu mapy do 130 km te same 320 segmentów dawały 406 m — czyli
 * mniej niż próg Nyquista dla najdrobniejszej oktawy szumu (fala 900 m, więc
 * potrzeba ≤ 450 m). Detal zaczynał się zamieniać w przypadkowy szum
 * wierzchołków. 384 segmenty dają 339 m: znów jesteśmy pod progiem, a koszt
 * rośnie o 44 %, nie o 96 % jak przy pełnym powrocie do 290 m.
 *
 * Zmierzone (błąd = różnica między renderowaną ścianką a dokładnym terenem,
 * 60 tys. losowych punktów; czas = wyliczenie wysokości całej kraty, desktop):
 *   320 → 406 m, 204 800 trójkątów,  5,9 MB, 64 ms, błąd śr. 0,36 m / max 14,1 m
 *   384 → 339 m, 294 912 trójkątów,  8,5 MB, 88 ms, błąd śr. 0,27 m / max 13,2 m
 *   448 → 290 m, 401 408 trójkątów, 11,5 MB, 119 ms, błąd śr. 0,21 m / max 8,1 m
 * Na telefonie to jeden statyczny bufor i jedno wywołanie rysujące, więc koszt
 * widać w czasie ładowania, a nie w liczbie klatek. Dokładność KOLIZJI nie
 * zależy od tej liczby — fizyka pyta o tę samą ściankę, którą widzi gracz.
 */
export const TERRAIN_SEGMENTS = 384;

const TERRAIN_STEP = WORLD_SIZE / TERRAIN_SEGMENTS; // bok komórki ≈ 339 m
const TERRAIN_HALF = WORLD_SIZE / 2;
const VERTS_PER_ROW = TERRAIN_SEGMENTS + 1;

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
 * Brzeg biegnie z grubsza równoleżnikowo, a na wschód od mierzei wcina się
 * w ląd Zatoką Gdańską. Modelujemy go jako „z brzegu w funkcji x”: im mniejsze
 * z, tym dalej na północ, więc morze jest tam, gdzie z < coastZ(x).
 *
 * CELOWE ODSTĘPSTWO OD GEOGRAFII. Prawdziwy brzeg otwartego morza leży na
 * 54,72°N, czyli 63,7 km na północ od środka mapy — a mapa kończy się na
 * 65 km. Zostałby pasek wody szeroki na 1,3 km (1,8 % powierzchni) i żadnego
 * „otwartego Bałtyku” do oglądania. Dlatego linię brzegową przesuwamy na
 * południe, do ok. 54,51°N (56 km na północ od środka mapy), a wodę przy
 * samych lotniskach odsuwamy osobnym mechanizmem (SHORE_GUARDS niżej).
 */
const COAST_BASE = -56000;          // bazowa linia brzegowa otwartego morza
const COAST_NOISE_AMP = 2100;       // ± tyle faluje brzeg wzdłuż osi x
const BAY_CENTER_X = 6500;          // oś Zatoki Gdańskiej (ujście Wisły)
const BAY_RADIUS = 20000;           // zasięg wcięcia zatoki wzdłuż osi x
const BAY_DEPTH = 4500;             // jak głęboko zatoka wcina się w ląd

function coastZ(x) {
  // podstawowy przebieg brzegu + łagodne wygięcia
  let zc = COAST_BASE + (fbm(x / 26000 + 4.3, 0.37, 2) - 0.5) * 2 * COAST_NOISE_AMP;
  // Zatoka Gdańska — wcięcie w ląd na wschód od mierzei
  zc += bump(x - BAY_CENTER_X, BAY_RADIUS) * BAY_DEPTH;
  return zc;
}

/* ---------- przylądki: sucho wokół lotnisk ----------
 * Wymaganie: w promieniu 5 km od każdego lotniska nie ma wody. W skali 1:3
 * to wymaganie jest ostrzejsze, niż wygląda — EPOK (Gdynia-Oksywie) leży
 * w rzeczywistości 700 m od brzegu Zatoki Puckiej, a po przeskalowaniu
 * wypada 4,5 km NA PÓŁNOC od linii brzegowej, czyli domyślnie w wodzie.
 *
 * Zamiast wyginać całą linię brzegową (co przy EPOK — 6,4 km od północnej
 * krawędzi mapy — zalałoby albo osuszyło cały Bałtyk na tej długości
 * geograficznej), podnosimy teren tylko lokalnie: wokół każdego lotniska
 * powstaje przylądek suchego lądu. Dla Oksywia to zresztą trafne —
 * lotnisko naprawdę stoi na Kępie Oksywskiej wysuniętej w zatokę.
 *
 * Promień twardy jest minimalny (5,1 km), żeby nie zjadać morza bardziej,
 * niż każe wymaganie; dalej wpływ gaśnie i woda wraca na swoje miejsce.
 * To dlatego nad samą Gdynią Bałtyk zwęża się do ok. 1 km przed krawędzią
 * mapy — przy 5 km suchego lądu na północ od EPOK nie da się go zmieścić
 * więcej. Dalej na zachód i wschód morze ma już 8-13 km szerokości.
 */
const SHORE_HARD = 5100;  // do tego promienia teren na pewno jest nad wodą
const SHORE_FADE = 6400;  // tu wpływ przylądka już zanika
const SHORE_MIN_H = 5;    // wysokość wymuszanego lądu (nadmorska równina)

const SHORE_GUARDS = AIRPORTS.map((ap) => ({
  x: ap.x,
  z: ap.z,
  minX: ap.x - SHORE_FADE,
  maxX: ap.x + SHORE_FADE,
  minZ: ap.z - SHORE_FADE,
  maxZ: ap.z + SHORE_FADE,
}));
const SHORE_FADE2 = SHORE_FADE * SHORE_FADE;

/**
 * Mierzeja Helska — wąski wał piasku odcinający zatokę od otwartego morza.
 * Nasada przylega do brzegu, końcówka wygina się ku wschodowi i północy,
 * tak jak prawdziwy Hel (w skali 1:3 ma 13 km zamiast 35).
 *
 * Nasada leży 20 km na zachód od Gdyni, a nie tuż obok — inaczej mierzeja
 * wpadłaby w kopułę wypłaszczenia EPGD/EPOK (promień 6-8 km) i zamiast wału
 * nad wodą powstałby rów w sztucznie wypiętrzonym terenie.
 */
const HEL_BASE_X = -26000;
const HEL_BASE_Z = -55500;
const HEL_SPAN = 13000;

function helSpit(x, z) {
  const t = (x - HEL_BASE_X) / HEL_SPAN; // wzdłuż osi, 0 = nasada
  if (t < -0.15 || t > 1.15) return 0;
  const axisZ = HEL_BASE_Z - t * 5000 - Math.sin(t * 2.2) * 900;
  const width = 1200 - t * 700; // zwęża się ku końcówce
  const d = Math.abs(z - axisZ) / width;
  return d >= 1 ? 0 : 1 - d * d;
}

/* ---------- dolina Wisły ----------
 * Rzeka wchodzi na mapę od południowego wschodu, mija Warszawę i płynie
 * na północny zachód do ujścia w Zatoce Gdańskiej. Punkty węzłowe wzięte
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
  geoToWorld(54.45, 18.95), // ujście — już w strefie przybrzeżnej zatoki
];

/** Zasięg obniżenia doliny od osi rzeki (m) — poza nim Wisła nie wpływa na teren. */
const VALLEY_R = 9000;
const VALLEY_R2 = VALLEY_R * VALLEY_R;

/**
 * Odcinki Wisły policzone RAZ, razem z prostokątami otaczającymi.
 * Wersja naiwna liczyła dla każdego zapytania o teren rzut na wszystkie
 * osiem odcinków — a `terrainHeight()` jest wołane kilkanaście razy na krok
 * fizyki i 200 tys. razy przy budowie siatki. Prostokąt rozszerzony o VALLEY_R
 * odrzuca odcinek czterema porównaniami i nie gubi żadnego bliższego niż
 * VALLEY_R, bo taki punkt musi leżeć w tym prostokącie.
 */
const VISTULA_SEGS = [];
const VISTULA_BOX = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
for (let i = 0; i < VISTULA.length - 1; i++) {
  const a = VISTULA[i];
  const b = VISTULA[i + 1];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const seg = {
    ax: a.x,
    az: a.z,
    dx,
    dz,
    inv: len2 > 0 ? 1 / len2 : 0,
    t0: i / (VISTULA.length - 1),
    dt: 1 / (VISTULA.length - 1),
    minX: Math.min(a.x, b.x) - VALLEY_R,
    maxX: Math.max(a.x, b.x) + VALLEY_R,
    minZ: Math.min(a.z, b.z) - VALLEY_R,
    maxZ: Math.max(a.z, b.z) + VALLEY_R,
  };
  VISTULA_SEGS.push(seg);
  VISTULA_BOX.minX = Math.min(VISTULA_BOX.minX, seg.minX);
  VISTULA_BOX.maxX = Math.max(VISTULA_BOX.maxX, seg.maxX);
  VISTULA_BOX.minZ = Math.min(VISTULA_BOX.minZ, seg.minZ);
  VISTULA_BOX.maxZ = Math.max(VISTULA_BOX.maxZ, seg.maxZ);
}

/* ---------- wysoczyzny — środki liczone raz, poza gorącą pętlą ---------- */
const KASZUBY = geoToWorld(54.15, 18.05);
const MAZURY = geoToWorld(53.75, 20.90);

/* ---------- jeziora ---------- */
const LAKES = [
  { p: geoToWorld(52.46, 16.75), r: 1500, depth: 14 }, // Kierskie pod Poznaniem
  { p: geoToWorld(52.47, 21.02), r: 2600, depth: 11 }, // Zalew Zegrzyński
  { p: geoToWorld(54.03, 18.10), r: 1400, depth: 16 }, // jeziora kaszubskie
  { p: geoToWorld(53.72, 17.55), r: 1200, depth: 13 },
  { p: geoToWorld(53.60, 20.60), r: 1700, depth: 12 }, // pojezierze mazurskie
].map((l) => ({ x: l.p.x, z: l.p.z, inner: l.r * 0.7, outer: l.r * 1.8, outer2: (l.r * 1.8) ** 2, depth: l.depth }));

/* ---------- płyty lotnisk ----------
 * Pas startowy MUSI być idealnie poziomy: physics.js uznaje nachylenie
 * powyżej 6° za zbocze i melduje katastrofę, więc pochyły pas to lotnisko,
 * na którym nie da się wylądować.
 *
 * Trzy warunki, których pilnuje poniższa inicjalizacja:
 *  1. Rdzeń płyty (pełne wypłaszczenie) obejmuje CAŁY pas z zapasem na
 *     komórkę siatki. Wysokość renderowanego trójkąta bierze się z jego
 *     wierzchołków, a te leżą do 1,42 komórki od progu — gdyby choć jeden
 *     wypadł poza rdzeń, próg dostałby nachylenie.
 *  2. Rdzenie dwóch lotnisk nie zachodzą na siebie (inaczej nie wiadomo,
 *     która elewacja wygrywa).
 *  3. Rdzeń WYGRYWA z każdą strefą przejściową. Naiwne sumowanie po kolei
 *     („h = mieszaj(h, elewacja)” dla każdego lotniska z osobna) wystarczało
 *     przy trzech odległych lotniskach, ale Gdynia leży 7,5 km od Gdańska —
 *     jej strefa przejściowa sięgałaby progów EPGD i ściągała je o kilkanaście
 *     metrów w dół, czyli robiła z pasa równię pochyłą. Dlatego punkt wewnątrz
 *     rdzenia dostaje elewację najbliższego lotniska i koniec, a poza rdzeniem
 *     mieszamy elewacje z wagą t/(1−t), która rośnie do nieskończoności przy
 *     krawędzi rdzenia — dzięki temu przejście jest ciągłe.
 */
const PAD_MARGIN = TERRAIN_STEP * 1.5 + 150;
const PAD_OUTER_K = 2.6; // ile razy strefa przejściowa jest większa od rdzenia

const AIRPORT_PADS = (() => {
  const pads = AIRPORTS.map((ap) => ({
    x: ap.x,
    z: ap.z,
    e: ap.elevation,
    inner: Math.max(ap.flatRadius || 0, (ap.runwayLength || 0) / 2 + PAD_MARGIN),
  }));

  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      const d = Math.sqrt((pads[i].x - pads[j].x) ** 2 + (pads[i].z - pads[j].z) ** 2);
      const sum = pads[i].inner + pads[j].inner;
      // dwa lotniska bliżej niż suma rdzeni: ścieśniamy oba proporcjonalnie.
      // Przy sensownych danych to się nie zdarza (wymagałoby lotnisk w odległości
      // mniejszej niż ich własne pasy), ale lepiej mieć ciągły teren niż skok.
      if (sum > d) {
        const k = (d * 0.98) / sum;
        pads[i].inner *= k;
        pads[j].inner *= k;
      }
    }
  }

  for (const p of pads) {
    p.outer = p.inner * PAD_OUTER_K;
    p.outer2 = p.outer * p.outer;
    p.minX = p.x - p.outer;
    p.maxX = p.x + p.outer;
    p.minZ = p.z - p.outer;
    p.maxZ = p.z + p.outer;
  }
  return pads;
})();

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
  const kx = (x - KASZUBY.x) / 15500;
  const kz = (z - KASZUBY.z) / 12500;
  const dk2 = kx * kx + kz * kz;
  if (dk2 < 1) h += (1 - dk2) * 215 * (0.55 + fbm(x / 5200, z / 5200, 2) * 0.9);

  /* --- Pojezierze Mazurskie na północnym wschodzie --- */
  const mx = (x - MAZURY.x) / 17000;
  const mz = (z - MAZURY.z) / 13000;
  const dm2 = mx * mx + mz * mz;
  if (dm2 < 1) h += (1 - dm2) * 95 * (0.6 + fbm(x / 6100 + 3.1, z / 6100, 2) * 0.8);

  /* --- faktura w średniej i drobnej skali --- */
  h += (fbm(x / 3400 - 2.1, z / 3400 + 7.4, 3) - 0.5) * 42;
  h += (fbm(x / 900, z / 900, 2) - 0.5) * 11;

  /* --- dolina Wisły: szerokie obniżenie wzdłuż biegu rzeki --- */
  if (x > VISTULA_BOX.minX && x < VISTULA_BOX.maxX && z > VISTULA_BOX.minZ && z < VISTULA_BOX.maxZ) {
    let best2 = VALLEY_R2;
    let bestT = 0;
    for (const s of VISTULA_SEGS) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      let t = ((x - s.ax) * s.dx + (z - s.az) * s.dz) * s.inv;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = x - (s.ax + s.dx * t);
      const pz = z - (s.az + s.dz * t);
      const d2 = px * px + pz * pz;
      if (d2 < best2) {
        best2 = d2;
        bestT = s.t0 + s.dt * t;
      }
    }
    if (best2 < VALLEY_R2) {
      const d = Math.sqrt(best2);
      const valley = 1 - smoothstep(1800, VALLEY_R, d);
      // w dolnym biegu dolina schodzi praktycznie do poziomu morza
      const bedLevel = 58 * (1 - bestT) + 2 * bestT;
      h = h * (1 - valley) + bedLevel * valley;
      // samo koryto jeszcze niżej, żeby woda miała gdzie stanąć
      if (d < 700) h -= (1 - d / 700) * 9;
    }
  }

  /* --- jeziora --- */
  for (const lake of LAKES) {
    const dx = x - lake.x;
    const dz = z - lake.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < lake.outer2) {
      const t = 1 - smoothstep(lake.inner, lake.outer, Math.sqrt(d2));
      h = h * (1 - t) + -lake.depth * t;
    }
  }

  /* --- Bałtyk ---
   * `s` to odległość na północ od linii brzegowej: s = 0 to sama woda przy
   * plaży, s > 0 morze, s < 0 ląd. Profil jest liczony względem brzegu, więc
   * linia wody wypada DOKŁADNIE tam, gdzie coastZ() ją stawia (poprzednia
   * wersja mieszała ląd z głębią symetrycznie i woda pojawiała się dopiero
   * 5 km dalej na północ, niż wynikało ze wzoru).                         */
  const s = coastZ(x) - z;
  if (s > -4500) {
    const w = smoothstep(-4500, 500, s); // 0 = czysty ląd, 1 = czyste morze
    const sea =
      2 - 10 * smoothstep(0, 1200, s) - 140 * smoothstep(600, 24000, s);
    h = h * (1 - w) + sea * w;

    // mierzeja Helska wystaje ponad wodę
    const hel = helSpit(x, z);
    if (hel > 0) h = h * (1 - hel) + (3 + hel * 7) * hel;
  }

  /* --- przylądki wokół lotnisk: żadnej wody w promieniu 5 km --- */
  for (const g of SHORE_GUARDS) {
    if (x < g.minX || x > g.maxX || z < g.minZ || z > g.maxZ) continue;
    const dx = x - g.x;
    const dz = z - g.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= SHORE_FADE2) continue;
    const w = 1 - smoothstep(SHORE_HARD, SHORE_FADE, Math.sqrt(d2));
    const need = SHORE_MIN_H * w;
    if (h < need) h += (need - h) * w;
  }

  /* --- wypłaszczenie wokół lotnisk (musi być ostatnie) --- */
  let padT = 0;
  let padW = 0;
  let padWE = 0;
  let coreE = null;
  let coreD = Infinity;
  for (const p of AIRPORT_PADS) {
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= p.outer2) continue;
    const d = Math.sqrt(d2);
    if (d <= p.inner) {
      // wewnątrz rdzenia: teren jest dokładnie na elewacji lotniska
      if (d < coreD) {
        coreD = d;
        coreE = p.e;
      }
      continue;
    }
    const t = 1 - smoothstep(p.inner, p.outer, d);
    if (t <= 0) continue;
    if (t > padT) padT = t;
    // waga rośnie do nieskończoności przy krawędzi rdzenia, więc przejście
    // do płaskiej płyty jest ciągłe także tam, gdzie dwie strefy się nakładają
    const w = t / (1.000001 - t);
    padW += w;
    padWE += w * p.e;
  }
  if (coreE !== null) return coreE;
  if (padT > 0) h = h * (1 - padT) + (padWE / padW) * padT;

  return h;
}

/* ---------- powierzchnia RENDEROWANA (siatka terenu) ---------- */

/**
 * Pamięć podręczna wysokości wierzchołków kraty. Kluczem jest indeks
 * wierzchołka (iz * VERTS_PER_ROW + ix), więc zbiór jest z natury ograniczony
 * do rozmiaru siatki. `terrainHeight()` to fbm z kilkoma oktawami, a kolizja
 * wielopunktowa odpytuje teren kilkanaście razy na krok fizyki — bez cache
 * byłoby to zauważalnie drogie.
 *
 * Limit jest tylko bezpiecznikiem pamięci: w praktyce samolot odwiedza
 * ułamek kraty, a gdyby ktoś podniósł TERRAIN_SEGMENTS do absurdu, cache
 * po prostu zacznie się czyścić zamiast rosnąć bez końca.
 */
const _vertexCache = new Map();
const VERTEX_CACHE_LIMIT = Math.min(VERTS_PER_ROW * VERTS_PER_ROW, 160000);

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
