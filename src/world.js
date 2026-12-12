/**
 * world.js — budowa i animacja całego świata gry.
 *
 * Układ współrzędnych (zgodny z terrain.js / airports.js / physics.js):
 *   +X = wschód, -Z = północ, +Y = w górę. Wszystko w metrach.
 *   heading w stopniach: 0 = północ, 90 = wschód; wektor = (sin h, 0, -cos h).
 *
 * Kontrakt:
 *   const world = createWorld(scene);
 *   world.setDestination('ALP' | null);
 *   world.update(dt, aircraftPosition, camera, elapsed);
 *   world.sunLight  -> THREE.DirectionalLight
 *   world.dispose();
 *
 * Założenia wydajnościowe (gra ma chodzić na telefonie):
 *   - zero cieni (shadow maps), materiały Lambert/Basic zamiast Standard,
 *   - wszystko co powtarzalne (światła, chmury, drzewa, skały) na InstancedMesh,
 *   - teren to jedna siatka = jeden drawcall.
 */

import * as THREE from 'three';
import {
  WORLD_SIZE,
  SEA_LEVEL,
  TERRAIN_SEGMENTS,
  terrainHeight,
  terrainHeightMesh,
  terrainColor,
} from './terrain.js';
import { AIRPORTS, runwayLabel, headingToVector, runwayPoint } from './airports.js';
// Progi kątowe PAPI mają JEDNO źródło prawdy. Definiuje je approach.js (tam są
// opisane i tam korzysta z nich podgląd PAPI na wskaźniku ILS), a world.js —
// właściciel lamp 3D — importuje tę samą tablicę. Dzięki temu lampa na pasie
// i kratka na ekranie nigdy nie pokażą dwóch różnych rzeczy.
// (approach.js nie importuje world.js, więc cyklu nie ma.)
import { PAPI_ANGLES } from './approach.js';

/* ------------------------------------------------------------------ */
/*  Stałe konfiguracyjne                                               */
/* ------------------------------------------------------------------ */

// TERRAIN_SEGMENTS pochodzi z terrain.js — fizyka i siatka MUSZĄ mieć tę samą
// rozdzielczość (321x321 wierzchołków, ~205k trójkątów, 1 drawcall).
/**
 * Promień kopuły nieba. Celowo NIE zależy od WORLD_SIZE — kopuła jedzie razem
 * z kamerą i jest skalowana pod jej `far` (patrz update()), więc liczy się
 * wyłącznie relacja do far plane. Przy `depthTest: false` nic jej nie przesłoni
 * niezależnie od tego, jak duża będzie mapa.
 */
const SKY_RADIUS = 60000;
const SKY_TOP = 0x1b4fa8; // głęboki błękit zenitu
const SKY_HORIZON = 0xbcd6ea; // jasna mgiełka przy horyzoncie

/**
 * Mgła wykładnicza = perspektywa powietrzna. To główny sygnał odległości dla oka,
 * a przy okazji sygnał wysokości (im wyżej, tym dalej do ziemi, tym bardziej blaknie).
 * FogExp2: zanik = 1 - exp(-(d * gęstość)^2), czyli dla 0.000034:
 *   10 km -> 10 %, 20 km -> 34 %, 30 km -> 62 %, 45 km -> 87 % zmieszania z niebem.
 * Poprzednia wartość 0.000016 dawała na 20 km ledwie 10 % — dal praktycznie nie blakła.
 */
const FOG_DENSITY = 0.000034;

/**
 * Pierścień horyzontu — kolejne obręcze wyprowadzone poza mapę.
 * scale: mnożnik odległości od środka, k/add: wysokość = h_brzegu * k + add.
 * (Deklarowany przed wodą, bo to z niego wynika rozmiar tafli.)
 */
const SKIRT_RINGS = [
  { scale: 1.0, k: 1.0, add: 0 },
  { scale: 1.08, k: 0.88, add: -4 },
  { scale: 1.35, k: 0.4, add: -14 },
  { scale: 2.0, k: 0.05, add: -32 },
  { scale: 3.0, k: 0.0, add: -60 },
];

/** Jak daleko od środka mapy sięga najdalsza obręcz pierścienia (mnożnik WORLD_SIZE/2). */
const SKIRT_MAX_SCALE = SKIRT_RINGS.reduce((m, r) => Math.max(m, r.scale), 1);

/* --- woda ---------------------------------------------------------- */
/**
 * Bok tafli. Musi przykryć cały pierścień horyzontu, inaczej za krawędzią lądu
 * zrobiłaby się dziura. Połowa boku musi być >= SKIRT_MAX_SCALE * WORLD_SIZE/2,
 * stąd mnożnik SKIRT_MAX_SCALE z 7 % zapasu. Dla WORLD_SIZE = 90 km i obręczy
 * 3.0 daje to 288 km — dokładnie tyle, co poprzednia stała 3.2.
 * Liczymy z SKIRT_RINGS, żeby dołożenie obręczy albo zmiana rozmiaru mapy nie
 * wymagały pamiętania o drugiej liczbie.
 */
const WATER_SIZE = WORLD_SIZE * SKIRT_MAX_SCALE * 1.07;
/** Górny zakres mapy głębin [m]. Głębiej niż tyle i tak nie widać różnicy. */
const WATER_DEPTH_MAX = 24;
/** Dystans [m], na którym gasną drobne fale (anty-migotanie) i martwa fala. */
const WATER_DETAIL_FADE = 3200;
const WATER_SWELL_FADE = 26000;
/** Docelowe barwy domieszek (alokowane raz — w pętli tylko lerp). */
const SHALLOW_TINT = new THREE.Color(0x7fd6cf);
const FOAM_TINT = new THREE.Color(0xf4fbfd);

/**
 * Chmury. GĘSTOŚĆ jest stałą projektową (1 chmura na ~31 km² — da się między nie
 * wlecieć i nad nie wyjść), a LICZBA wynika z powierzchni mapy. Stała 260 pasowała
 * wyłącznie do mapy 90 x 90 km; przy 124 km niebo zrobiłoby się o 47 % puste.
 * Limity trzymają koszt w ryzach (1 drawcall, ale 1 macierz na chmurę na klatkę).
 */
const CLOUD_PER_KM2 = 1 / 31;
const CLOUD_COUNT = Math.round(
  Math.min(620, Math.max(120, ((WORLD_SIZE / 1000) * (WORLD_SIZE / 1000)) * CLOUD_PER_KM2))
);
const CLOUD_MIN_Y = 900;
const CLOUD_MAX_Y = 3800;
/**
 * Minimalny prześwit chmury nad terenem [m]. Wysokości CLOUD_MIN_Y / CLOUD_MAX_Y
 * są liczone od poziomu morza, więc na mapie z górami wyższymi niż 900 m chmura
 * wylosowana nisko wlazłaby w zbocze. Przy budowie podnosimy ją ponad teren.
 */
const CLOUD_MIN_CLEARANCE = 250;
const CLOUD_LOW_BIAS = 1.7; // wykładnik losowania wysokości: większość chmur w dolnym piętrze
const CLOUD_DRIFT = 7; // m/s — delikatny dryf na wschód

/** Wysokość słupa światła nad celem — ponad górne piętro chmur, żeby był widoczny. */
const PILLAR_HEIGHT = CLOUD_MAX_Y + 400;

/* --- faktura terenu ------------------------------------------------ */
const TERRAIN_DETAIL_SIZE = 256; // bok tekstury szumu w pikselach
const TERRAIN_DETAIL_REPEAT = 620; // powtórzeń na bok mapy -> kafel ok. 145 m
const TERRAIN_DETAIL_CONTRAST = 0.12; // +/- 12 % jasności, tekstura ma „migotać", nie rysować

/* --- roślinność i obiekty referencyjne ----------------------------- */
const SCATTER_MIN_H = 5; // nie sadzimy w wodzie / na plaży
const SCATTER_MAX_H = 900; // ani powyżej górnej granicy lasu
const TREELINE_FADE = 620; // od tej wysokości las rzednie aż do SCATTER_MAX_H

/**
 * Parametry pól rozsiewu (patrz createScatterField).
 * cell — bok kafla [m], grid — ile kafli na bok (nieparzyste), per — slotów na kafel.
 * Zasięg pola = cell * grid / 2 od kamery.
 */
const FIELD_CONIFER = { cell: 600, grid: 9, per: 150 }; // 12 150 slotów, zasięg 2.7 km
const FIELD_BROADLEAF = { cell: 600, grid: 9, per: 70 }; //  5 670 slotów, zasięg 2.7 km
const FIELD_BUSH = { cell: 600, grid: 5, per: 70 }; //  1 750 slotów, zasięg 1.5 km
const FIELD_ROCK = { cell: 600, grid: 9, per: 9 }; //    729 slotów, zasięg 2.7 km
const FIELD_FARM = { cell: 1800, grid: 9, per: 5 }; //    405 slotów, zasięg 8.1 km
const FIELD_MAST = { cell: 3000, grid: 7, per: 2 }; //     98 slotów, zasięg 10.5 km

const FIELD_BUDGET = 2; // ile kafli na pole wolno przeliczyć w jednej klatce
const SPAWN_TRIES = 3.4; // ile kandydatów na slot — gęsty las wypełnia kafel do pełna

/**
 * Strefy wolne wokół lotnisk — PROSTOKĄT wzdłuż pasa, nie koło.
 *
 * Poprzednio drzewa omijały koło o promieniu 1,4 * flatRadius, czyli ponad
 * 4 km od środka lotniska. Przy starcie i lądowaniu w kadrze nie było wtedy
 * ani jednego punktu odniesienia dla wysokości — a to właśnie tam są
 * najbardziej potrzebne. Teraz pusty zostaje tylko pas wraz ze światłami
 * podejścia i korytarzem wlotowym; po bokach rośnie las, jak na prawdziwym
 * lotnisku. Drzewa niczego nie zderzają (fizyka zna wyłącznie wysokość terenu),
 * więc jedyne ryzyko to zasłanianie podejścia — stąd zapasy w osi pasa.
 *
 * side  — połowa szerokości korytarza [m]
 * end   — ile metrów za progiem pasa korytarz jeszcze obowiązuje; liczone
 *         z zasięgu świateł podejścia (APPROACH_LIGHT_REACH) plus zapas, żeby
 *         skrócenie albo wydłużenie linii świateł nie wymagało drugiej edycji.
 */
/** Światła podejścia: tyle rzędów co APPROACH_LIGHT_SPACING metrów przed progiem. */
const APPROACH_LIGHT_ROWS = 15;
const APPROACH_LIGHT_SPACING = 60;
const APPROACH_LIGHT_REACH = APPROACH_LIGHT_ROWS * APPROACH_LIGHT_SPACING; // 900 m
const CLEAR_TREE = { side: 700, end: APPROACH_LIGHT_REACH + 500 };
const CLEAR_BUSH = { side: 480, end: APPROACH_LIGHT_REACH + 200 };
const CLEAR_ROCK = { side: 900, end: APPROACH_LIGHT_REACH + 700 };
const CLEAR_FARM = { side: 900, end: APPROACH_LIGHT_REACH + 600 };
const AP_CLEAR_MAST = 2.4; // maszt w strefie podejścia to zły pomysł — zostaje koło

/* --- PAPI (patrz sekcja 4b) ---------------------------------------- */
/** Odległość pierwszej lampy od KRAWĘDZI pasa [m] (ICAO Annex 14: ok. 15 m). */
const PAPI_EDGE_OFFSET = 15;
/** Rozstaw lamp w zespole [m]. */
const PAPI_SPACING = 9;
/** Zespół stoi na wysokości punktu przyziemienia — tyle metrów za progiem. */
const PAPI_AIM_OFFSET = 300;
/** Wysokość soczewki nad poziomem lotniska [m]. */
const PAPI_LAMP_HEIGHT = 2.1;
/** Rozmiar obudowy lampy [m] — ten sam rząd wielkości co reszta świateł pasa. */
const PAPI_BOX_SIZE = 4.2;
/** Połowa szerokości wiązki w poziomie [°] — poza nią lampy są dla nas zgaszone. */
const PAPI_BEAM_DEG = 15;
const PAPI_BEAM_TAN = Math.tan((PAPI_BEAM_DEG * Math.PI) / 180);
/** Zasięg, w którym w ogóle zapalamy lampy [m]. Cecha optyki, nie mapy. */
const PAPI_RANGE = 20000;
/** Rozmiar poświaty na ekranie [px] — stały, niezależny od odległości. */
const PAPI_GLOW_PX = 13;
const PAPI_COL_WHITE = 0xffffff;
const PAPI_COL_RED = 0xff3322;
/** Lampa poza wiązką: ciemna obudowa, zero poświaty (nie „kłamie" kolorem). */
const PAPI_COL_OFF = 0x33383d;

const SHADOW_MAX_AGL = 800; // powyżej tej wysokości nad terenem cień znika

/* ------------------------------------------------------------------ */
/*  Deterministyczny RNG (mulberry32) — scena identyczna po restarcie   */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/*  Drobne narzędzia matematyczne (lokalne — terrain.js ich nie oddaje) */
/* ------------------------------------------------------------------ */

function clamp01(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Hash w [0,1) dla pary liczb całkowitych — ten sam styl co w terrain.js. */
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Gładki szum wartościowy (jedna oktawa) — do wyznaczania „wysp lasu". */
function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** Hash periodyczny — kratka zawija się co `period`, więc tekstura nie ma szwów. */
function hashTiled(x, y, period) {
  const xi = ((x % period) + period) % period;
  const yi = ((y % period) + period) % period;
  return hash2(xi, yi);
}

/** Szum wartościowy zawijający się co `period` komórek. */
function tiledNoise(x, y, period) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hashTiled(xi, yi, period);
  const b = hashTiled(xi + 1, yi, period);
  const c = hashTiled(xi, yi + 1, period);
  const d = hashTiled(xi + 1, yi + 1, period);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

/* ------------------------------------------------------------------ */
/*  Mapowanie wierzchołka siatki terenu na współrzędne świata          */
/* ------------------------------------------------------------------ */

/**
 * PlaneGeometry(W, W, seg, seg) układa wierzchołki w XY, wiersz po wierszu:
 *   index = iy * (seg + 1) + ix
 *   px = -W/2 + ix * step
 *   py = +W/2 - iy * step
 * Po geometry.rotateX(-PI/2) punkt (px, py, 0) trafia na (px, 0, -py), czyli:
 *   x =  px = -W/2 + ix * step
 *   z = -py = -W/2 + iy * step
 * Dzięki temu oba indeksy rosną w tę samą stronę i mapowanie jest symetryczne.
 * Eksportowane, bo na tej samej funkcji opiera się weryfikacja zgodności
 * siatki z terrainHeight() używanym przez fizykę.
 */
export function _vertexToWorld(ix, iy, segments) {
  const step = WORLD_SIZE / segments;
  const half = WORLD_SIZE / 2;
  return { x: -half + ix * step, z: -half + iy * step };
}

/* ------------------------------------------------------------------ */
/*  Wysokość WIDOCZNEJ siatki terenu                                   */
/* ------------------------------------------------------------------ */

/**
 * terrainHeight() opisuje teren dokładnie, ale narysowana siatka próbkuje go
 * co 281 m i między wierzchołkami jest płaska. Różnica sięga kilku metrów
 * (zmierzone: średnio 1,7 m, maksymalnie 11,5 m) — dość, by drzewo postawione
 * „na terrainHeight" wisiało w powietrzu albo tonęło w zboczu.
 *
 * Dlatego wszystko, co ma dotykać ziemi (roślinność, zabudowa, cień samolotu),
 * ustawiamy na `terrainHeightMesh()` z terrain.js — wysokości TRÓJKĄTA,
 * po którym stoi. Ta sama funkcja obsługuje kolizje w physics.js, więc
 * świat widziany i świat dotykany to jedno i to samo.
 */

/* ------------------------------------------------------------------ */
/*  Tekstury proceduralne (canvas)                                     */
/* ------------------------------------------------------------------ */

function newCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

/** Miękka plama — baza dla „placków" chmur. */
function makeCloudTexture() {
  const S = 128;
  const cv = newCanvas(S, S);
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Faktura terenu — bezszwowy szum w skali ok. 0,6 m/piksel.
 *
 * Po co: trójkąt siatki terenu ma bok ~280 m, więc z 1000 m nie ma na ziemi
 * niczego, o co oko mogłoby „zaczepić" wzrok. Bez drobnych detali nie czuć
 * ani ruchu, ani wysokości. Tekstura jest celowo nijaka (kontrast ~12 %) —
 * ma dawać migotanie detalu, nie rysunek.
 *
 * Tekstura mnoży się w shaderze przez kolory wierzchołków, więc jej średnia
 * jasność przyciemniłaby teren. Zwracamy ją razem ze średnią, żeby materiał
 * mógł się o tyle samo rozjaśnić (patrz buildTerrain).
 *
 * Zostaje w przestrzeni liniowej (bez colorSpace = SRGB) — to dane o jasności,
 * nie barwa, więc średnia zachowuje się przewidywalnie.
 */
function makeTerrainDetailTexture() {
  const S = TERRAIN_DETAIL_SIZE;
  const cv = newCanvas(S, S);
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const data = img.data;

  // trzy oktawy o okresach 8/16/32 komórek na kafel — brak dużych plam,
  // więc powtarzalność kafla nie rzuca się w oczy z powietrza
  const octaves = [
    { period: 8, amp: 0.3 },
    { period: 16, amp: 0.38 },
    { period: 32, amp: 0.32 },
  ];

  let sum = 0;
  const values = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (const o of octaves) {
        v += o.amp * tiledNoise((x * o.period) / S, (y * o.period) / S, o.period);
      }
      // v jest w [0,1]; przesuwamy do [1 - k, 1]
      const lum = 1 - TERRAIN_DETAIL_CONTRAST * 2 * (1 - clamp01(v));
      values[y * S + x] = lum;
      sum += lum;
    }
  }

  for (let i = 0; i < values.length; i++) {
    const b = Math.round(clamp01(values[i]) * 255);
    data[i * 4] = b;
    data[i * 4 + 1] = b;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(TERRAIN_DETAIL_REPEAT, TERRAIN_DETAIL_REPEAT);
  tex.anisotropy = 8; // three przytnie do możliwości GPU — bez tego ziarno rozmazuje się ukośnie
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;

  return { tex, mean: sum / values.length };
}

/**
 * MAPA GŁĘBIN — jeden kanał (R8), siatka 321x321, czyli dokładnie wierzchołki
 * terenu. Zapisujemy znormalizowaną głębokość `clamp(-h, 0, WATER_DEPTH_MAX)`.
 *
 * Po co: shader wody nie ma jak zapytać o wysokość terenu, a bez tego nie da
 * się zrobić ani płycizn, ani — co ważniejsze — WYGASZENIA TAFLI NA BRZEGU.
 * To wygaszenie jest sednem naprawy migotania: tam, gdzie woda i teren są
 * nierozróżnialne dla bufora głębokości, woda ma po prostu zerową alfę,
 * więc nie ma czego migotać (szczegóły w docs/poprawa-grafiki.md).
 *
 * Koszt: 103 kB tekstury i zero dodatkowych wywołań terrainHeight() —
 * korzystamy z tablicy policzonej już przez buildTerrain().
 */
function makeSeaDepthTexture(heights, n) {
  const data = new Uint8Array(n * n);
  for (let i = 0; i < data.length; i++) {
    const d = -heights[i];
    data[i] = d <= 0 ? 0 : d >= WATER_DEPTH_MAX ? 255 : Math.round((d / WATER_DEPTH_MAX) * 255);
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1; // 321 nie dzieli się przez 4 — bez tego wiersze by się przesunęły
  tex.needsUpdate = true;
  return tex;
}

/* --- tekstura nawierzchni pasa: rozmiar i wzorzec proporcji ---
 *
 * Pomiar przed zmianą: 10 pasów = 10 tekstur 256x2048 RGBA = 26,7 MB z mipmapami.
 * Tekstury różniły się trzema rzeczami: numerami progów, ziarnem asfaltu
 * (losowanym z id lotniska) i przelicznikiem metry->piksele, bo malowanie było
 * skalowane do RZECZYWISTEJ długości i szerokości danego pasa.
 *
 * Dwie pierwsze różnice są bez znaczenia dla dzielenia (ziarno to szum), trzecia
 * blokowała je całkowicie — żadne dwa pasy w grze nie mają tych samych wymiarów.
 * Dlatego malowanie rysujemy w proporcjach WZORCOWEGO pasa 2500 x 45 m, przez co
 * zawartość tekstury zależy wyłącznie od pary numerów progów. Kreski na dłuższym
 * pasie rosną razem z nim (na 3690 m kreska osi ma 44 m zamiast 30 m) — różnicy
 * nie da się zauważyć bez miarki, a 10 tekstur schodzi do 8 (tyle jest unikalnych
 * par numerów na mapie).
 *
 * Wysokość 2048 -> 1024: wzdłuż pasa gęstość tekstury to i tak 0,41 px/m przy
 * 5,7 px/m w poprzek, czyli oś długa jest magnitudę rzadsza i z kabiny i tak
 * widać rozmycie. Numer progu zachowuje DOKŁADNIE ten sam kształt na ziemi
 * (spłaszczamy glif w canvasie — patrz drawNumber), traci tylko połowę tekseli
 * na tej samej, najrzadszej osi. Razem: 26,7 MB -> 10,7 MB.
 */
const RWY_TEX_W = 256;
const RWY_TEX_H = 1024;
const RWY_REF_LENGTH = 2500; // wzorcowy pas, do którego skalowane jest malowanie
const RWY_REF_WIDTH = 45;
/** Pierwotna wysokość tekstury — stąd biorą się proporcje numerów progów. */
const RWY_BASE_H = 2048;

/**
 * Nawierzchnia pasa startowego: asfalt, przerywana oś, progi „zebra",
 * punkty celowania i numery pasa na obu końcach.
 *
 * Orientacja: canvas rysujemy w układzie, w którym oś pionowa obrazu
 * odpowiada długości pasa. Po nałożeniu na geometrię (patrz groundPlane)
 * górny brzeg obrazu (v = 1) leży na progu w kierunku `heading`, a dolny
 * (v = 0) na progu przeciwnym.
 *
 * Argumentem jest OPIS POJEDYNCZEGO PASA z airportRunways(). Z całego opisu
 * liczy się już tylko para `labels` — reszta (wymiary, klucz) nie wpływa na
 * obraz, więc pasy o tych samych numerach progów dzielą jedną teksturę.
 * @param {{key: string, length: number, width: number, labels: string[]}} rwy
 */
function makeRunwayTexture(rwy) {
  const W = RWY_TEX_W;
  const H = RWY_TEX_H;
  const cv = newCanvas(W, H);
  const g = cv.getContext('2d');

  // metry -> piksele (proporcje pasa WZORCOWEGO, nie tego konkretnego)
  const mz = (m) => (m * H) / RWY_REF_LENGTH;
  const mx = (m) => (m * W) / RWY_REF_WIDTH;

  // --- asfalt + ziarno ---
  g.fillStyle = '#2f3337';
  g.fillRect(0, 0, W, H);
  // ziarno z numerów progów — ale tak, żeby pusta/nietypowa para
  // nie dała NaN (makeRng(NaN) zwraca same NaN-y i ziarno asfaltu znika)
  const idSeed = String((rwy.labels && rwy.labels.join('/')) || '')
    .split('')
    .reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const rng = makeRng(0xa5f0 + idSeed);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(rng() * W, rng() * H, 1 + rng() * 10, 1 + rng() * 10);
  }
  // ciemniejszy ślad opon wzdłuż osi
  g.fillStyle = 'rgba(0,0,0,0.12)';
  g.fillRect(W * 0.34, 0, W * 0.07, H);
  g.fillRect(W * 0.59, 0, W * 0.07, H);

  const white = '#eceff2';
  const thrLen = mz(55); // długość pól „zebry"
  const endMargin = mz(12);

  // --- linie krawędziowe ---
  g.fillStyle = white;
  const edgeW = Math.max(2, mx(1.0));
  g.fillRect(mx(2.5), thrLen, edgeW, H - 2 * thrLen);
  g.fillRect(W - mx(2.5) - edgeW, thrLen, edgeW, H - 2 * thrLen);

  // --- przerywana linia środkowa (30 m kreska / 20 m przerwa) ---
  const dashW = Math.max(2, mx(0.9));
  const dash = mz(30);
  const gap = mz(20);
  for (let y = thrLen + gap; y < H - thrLen - dash; y += dash + gap) {
    g.fillRect(W / 2 - dashW / 2, y, dashW, dash);
  }

  // --- progi: zebra na obu końcach ---
  const bars = 8;
  const barW = mx(1.8);
  const barGap = (W - bars * barW) / (bars + 1);
  for (let i = 0; i < bars; i++) {
    const x = barGap + i * (barW + barGap);
    g.fillStyle = white;
    g.fillRect(x, endMargin, barW, thrLen - endMargin * 1.2);
    g.fillRect(x, H - thrLen, barW, thrLen - endMargin * 1.2);
  }

  // --- punkty celowania (dwa grube prostokąty ~400 m od progu) ---
  const aimW = mx(6);
  const aimL = mz(45);
  for (const yTop of [mz(400), H - mz(400) - aimL]) {
    g.fillStyle = white;
    g.fillRect(W / 2 - mx(12) - aimW, yTop, aimW, aimL);
    g.fillRect(W / 2 + mx(12), yTop, aimW, aimL);
  }

  // --- numery pasa ---
  const drawNumber = (label, yCenter, flip) => {
    g.save();
    g.translate(W / 2, yCenter);
    if (flip) g.rotate(Math.PI);
    // Glif rysujemy w pełnej szerokości (jak dotąd), ale spłaszczony w osi
    // długości pasa — dzięki temu numer ma na ziemi dokładnie ten sam kształt
    // co przy teksturze 2048 px, mimo o połowę niższego canvasu.
    g.scale(1, H / RWY_BASE_H);
    g.fillStyle = white;
    g.font = `bold ${Math.round(W * 0.42)}px "Arial Narrow", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // lekkie rozstrzelenie cyfr, jak na prawdziwym pasie
    const chars = label.split('');
    const spacing = W * 0.3;
    chars.forEach((ch, i) => {
      g.fillText(ch, (i - (chars.length - 1) / 2) * spacing, 0);
    });
    g.restore();
  };
  // dół obrazu (v = 0) = próg, na który podchodzi się lecąc kursem `heading`
  drawNumber(rwy.labels[0], H - thrLen - mz(90), false);
  // góra obrazu (v = 1) = próg przeciwny, numer obrócony o 180°
  drawNumber(rwy.labels[1], thrLen + mz(90), true);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8; // three przytnie do możliwości GPU
  return tex;
}

/**
 * Materiał nawierzchni pasa — JEDEN na unikalną parę numerów progów.
 *
 * Cache siedzi w obiekcie `shared` (czyli żyje tyle, co jeden świat), a nie
 * w module: po `dispose()` tekstury są zwolnione i globalny cache oddawałby
 * martwe obiekty przy ponownym `createWorld`.
 */
function runwayMaterial(rwy, shared) {
  const key = (rwy.labels && rwy.labels.join('/')) || 'xx';
  let mat = shared.runwayMats.get(key);
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({ map: makeRunwayTexture(rwy) });
    shared.runwayMats.set(key, mat);
  }
  return mat;
}

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                         */
/* ------------------------------------------------------------------ */

/**
 * Poziomy prostokąt: `width` wzdłuż lokalnego X, `length` wzdłuż lokalnego Z.
 * Po rotateX(-PI/2) brzeg v = 1 tekstury leży po stronie -Z.
 */
function groundPlane(width, length) {
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/* ------------------------------------------------------------------ */
/*  1. NIEBO                                                           */
/* ------------------------------------------------------------------ */

/**
 * UWAGA DLA EDYTUJĄCYCH SHADERY W TYM PLIKU:
 * kod GLSL (tu i w buildWater) MUSI być czystym ASCII. GLSL ES 1.00 ogranicza
 * zbiór znaków źródła i część sterowników mobilnych odrzuca shader z polskimi
 * literami nawet w komentarzach. Wyjaśnienia trzymamy w komentarzach JS obok.
 * Drugi nawyk: `smoothstep(a, b, x)` wymaga a < b — przy a >= b wynik jest
 * wg specyfikacji NIEOKREŚLONY (na desktopie działa, na telefonie bywa, że nie).
 */
function buildSky() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      topColor: { value: new THREE.Color(SKY_TOP) },
      horizonColor: { value: new THREE.Color(SKY_HORIZON) },
      exponent: { value: 0.62 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <dithering_pars_fragment>
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform float exponent;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, exponent));
        // dim slightly below the horizon line
        col *= 1.0 - 0.10 * (1.0 - smoothstep(-0.22, 0.0, vDir.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <dithering_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    // gradient nieba to najgładsza powierzchnia w kadrze — na 8-bitowym wyjściu
    // widać na nim obręcze pasm (banding). Rozproszenie błędu kosztuje jedną
    // instrukcję na piksel i usuwa je całkowicie.
    dithering: true,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 24, 16), material);
  mesh.name = 'skyDome';
  mesh.renderOrder = -1000; // rysujemy jako pierwsze, reszta sceny idzie na wierzch
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  2. TEREN                                                           */
/* ------------------------------------------------------------------ */

function buildTerrain() {
  const seg = TERRAIN_SEGMENTS;
  const n = seg + 1;
  const step = WORLD_SIZE / seg;

  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2); // po obrocie: (px, py, 0) -> (px, 0, -py)

  // 1) wysokości dla całej siatki (indeks = iy * n + ix, zgodnie z PlaneGeometry)
  const heights = new Float32Array(n * n);
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const w = _vertexToWorld(ix, iy, seg);
      heights[iy * n + ix] = terrainHeight(w.x, w.z);
    }
  }

  // 2) wpisanie wysokości do atrybutu pozycji (modyfikujemy tylko Y)
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heights[i]);
  }
  pos.needsUpdate = true;

  // 3) kolory w wierzchołkach — nachylenie z różnic centralnych sąsiadów
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const i = iy * n + ix;
      const xl = heights[iy * n + Math.max(0, ix - 1)];
      const xr = heights[iy * n + Math.min(n - 1, ix + 1)];
      const zl = heights[Math.max(0, iy - 1) * n + ix];
      const zr = heights[Math.min(n - 1, iy + 1) * n + ix];
      const dx = (xr - xl) / (2 * step);
      const dz = (zr - zl) / (2 * step);
      const slope = Math.hypot(dx, dz);

      const c = terrainColor(heights[i], slope);
      // paleta w terrain.js jest podana „jak w sRGB" — konwertujemy do
      // przestrzeni roboczej, żeby kolory nie były wyblakłe.
      col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  // 4) faktura detalu — mnoży się przez kolory wierzchołków, więc teren
  //    rozjaśniamy o odwrotność jej średniej jasności (inaczej by pociemniał).
  const detail = makeTerrainDetailTexture();

  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    map: detail.tex,
  });
  mat.color.setScalar(1 / detail.mean);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  // `heights` wędruje dalej do mapy głębin wody i do pierścienia horyzontu —
  // obie rzeczy MUSZĄ opierać się na dokładnie tych samych liczbach co siatka,
  // inaczej linia brzegowa i szew na krawędzi mapy by się rozjechały.
  return { mesh, heights, n };
}

/* ------------------------------------------------------------------ */
/*  3. WODA                                                            */
/* ------------------------------------------------------------------ */

/**
 * WODA.
 *
 * Materiał to STANDARDOWY MeshPhongMaterial z dostrzyknięciem kodu przez
 * onBeforeCompile — świadoma decyzja zgodnościowa. weather.js co klatkę robi
 * `water.material.color.copy(...)`, a world.js ustawia `material.opacity`;
 * własny ShaderMaterial wymagałby podrabiania obu tych pól akcesorami.
 * Phong daje przy okazji odbicie zwierciadlane (Lambert go nie ma), czyli
 * błysk słońca na falach — za darmo, bo światło kierunkowe już jest.
 *
 * Co robi shader (wszystko per-piksel, geometria to nadal DWA trójkąty):
 *   1. fale — suma 5 fal kierunkowych z poprawną dyspersją w = sqrt(g*k);
 *      liczymy tylko GRADIENT, bo do normalnej nic więcej nie trzeba,
 *   2. wygaszanie detalu z odległością — bez niego drobne fale zamieniłyby się
 *      w dali w migotanie podpikselowe, czyli dokładnie w to, co naprawiamy,
 *   3. Fresnel — pionowo woda ciemna, pod kątem lustrzana (miesza się z barwą
 *      mgły, czyli automatycznie z aktualną pogodą),
 *   4. płycizny i piana z mapy głębin + WYGASZENIE ALFY NA BRZEGU.
 */
function buildWater(seaDepthTex, n, lowQuality) {
  const uniforms = {
    uTime: { value: 0 },
    uSeaDepth: { value: seaDepthTex },
    uSeaUv: { value: new THREE.Vector2(TERRAIN_SEGMENTS / (WORLD_SIZE * n), (TERRAIN_SEGMENTS * 0.5 + 0.5) / n) },
    uDepthMax: { value: WATER_DEPTH_MAX },
    uSky: { value: new THREE.Color(SKY_HORIZON) },
    uShallow: { value: new THREE.Color(0x4fa3b8) },
    uFoam: { value: new THREE.Color(0xeaf4f7) },
    uWaveFade: { value: new THREE.Vector2(WATER_DETAIL_FADE, WATER_SWELL_FADE) },
  };

  const mat = new THREE.MeshPhongMaterial({
    color: 0x2f6f9e, // kontrakt weather.js — nazwa i typ pola bez zmian
    specular: 0x8fa8bb,
    shininess: 90,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    dithering: true,
    // Przesuwa taflę o 16 najmłodszych bitów bufora w stronę kamery, czyli
    // dokładnie o szesnastokrotność pasma nierozróżnialności na danym dystansie
    // (obie wielkości skalują się jak z^2/near, więc zapas jest STAŁY).
    // Skutek uboczny — woda „wchodzi" o ułamek metra na plażę — jest niewidoczny,
    // bo tam alfa i tak jest wygaszona do zera przez mapę głębin.
    //
    // UWAGA: przy `logarithmicDepthBuffer: true` (main.js) shader zapisuje
    // gl_FragDepth, co wg specyfikacji ODRZUCA przesunięcie wielokąta — poniższe
    // jest wtedy martwe. Zostaje świadomie jako zabezpieczenie na wypadek
    // wyłączenia tamtej flagi na słabszych telefonach; nic nie kosztuje.
    polygonOffset: true,
    polygonOffsetFactor: 0,
    polygonOffsetUnits: -16,
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;'
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vWorldPos;
        uniform float uTime;
        uniform sampler2D uSeaDepth;
        uniform vec2 uSeaUv;
        uniform float uDepthMax;
        uniform vec3 uSky;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        uniform vec2 uWaveFade;

        // one directional wave; returns its contribution to the height
        // gradient d(h)/d(x,z); w = sqrt(g*k) is the gravity wave dispersion
        vec2 waveGrad( vec2 p, vec2 dir, float len, float steep, float t ) {
          float k = 6.2831853 / len;
          float w = sqrt( 9.81 * k );
          return dir * ( steep * cos( dot( p, dir * k ) + w * t ) );
        }
      `
      )
      .replace(
        '#include <specularmap_fragment>',
        /* glsl */ `
        #include <specularmap_fragment>

        vec2 wp = vWorldPos.xz;
        float camDist = length( vWorldPos - cameraPosition );

        // ripple fades out first (sub-pixel detail would alias), swell lasts
        float detailFade = 1.0 - smoothstep( uWaveFade.x * 0.25, uWaveFade.x, camDist );
        float swellFade  = 1.0 - smoothstep( uWaveFade.y * 0.3, uWaveFade.y, camDist );

        vec2 grad = vec2( 0.0 );
        grad += waveGrad( wp, vec2(  0.924,  0.383 ), 230.0, 0.045, uTime ) * swellFade;
        grad += waveGrad( wp, vec2( -0.423,  0.906 ),  97.0, 0.036, uTime ) * swellFade;
        grad += waveGrad( wp, vec2(  0.743, -0.669 ),  41.0, 0.030, uTime ) * detailFade;
        #ifndef WATER_LOW
          grad += waveGrad( wp, vec2( -0.866, -0.500 ),  19.0, 0.024, uTime ) * detailFade;
          grad += waveGrad( wp, vec2(  0.259,  0.966 ),   8.5, 0.016, uTime ) * detailFade;
        #endif

        vec3 waterNormal = normalize( vec3( -grad.x, 1.0, -grad.y ) );

        // sea depth map; outside the terrain grid assume deep water
        vec2 sg = wp * uSeaUv.x + uSeaUv.y;
        float inside = min( min( sg.x, sg.y ), min( 1.0 - sg.x, 1.0 - sg.y ) );
        float seaDepth = texture2D( uSeaDepth, clamp( sg, 0.0, 1.0 ) ).r * uDepthMax;
        seaDepth = mix( uDepthMax, seaDepth, smoothstep( 0.0, 0.015, inside ) );

        float shallow = 1.0 - smoothstep( 0.0, uDepthMax * 0.75, seaDepth );
        diffuseColor.rgb = mix( diffuseColor.rgb, uShallow, shallow * 0.7 );

        // THE z-fighting fix: fade the sheet out where the seabed meets it
        diffuseColor.a *= smoothstep( 0.0, 3.5, seaDepth );

        // sun glitter dies together with the ripples, else it turns to noise
        specularStrength *= 0.35 + 0.65 * detailFade;
      `
      )
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = waterNormal;'
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        #include <opaque_fragment>

        // Schlick Fresnel for n = 1.33: mirror at grazing, dark from above
        vec3 viewDir = normalize( cameraPosition - vWorldPos );
        float fres = 0.02 + 0.98 * pow( 1.0 - clamp( dot( waterNormal, viewDir ), 0.0, 1.0 ), 5.0 );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, uSky, fres * 0.78 );

        // surf line over the shallows, modulated so it is not a plain ring
        float crest = 0.55 + 0.45 * sin( dot( wp, vec2( 0.055, 0.041 ) ) + uTime * 0.9 );
        float foam = ( 1.0 - smoothstep( 0.8, 3.2, seaDepth ) ) * smoothstep( 0.15, 0.9, seaDepth ) * crest;
        gl_FragColor.rgb = mix( gl_FragColor.rgb, uFoam, foam * 0.55 );
        gl_FragColor.a = max( gl_FragColor.a, foam * 0.5 );
      `
      );
  };

  if (lowQuality) mat.defines = { WATER_LOW: '' };

  const mesh = new THREE.Mesh(groundPlane(WATER_SIZE, WATER_SIZE), mat);
  mesh.position.y = SEA_LEVEL;
  mesh.renderOrder = 1;
  mesh.name = 'water'; // UWAGA: nazwa jest kontraktem dla weather.js
  return { mesh, uniforms };
}

/* ------------------------------------------------------------------ */
/*  3b. PIERŚCIEŃ HORYZONTU (koniec świata)                            */
/* ------------------------------------------------------------------ */

/**
 * Mapa ma bok 90 km, a kamera widzi 70 km. Przy gęstości mgły odpowiadającej
 * najlepszej pogodzie (widzialność 51 km) na dystansie 45 km zostaje jeszcze
 * ~9,7 % kontrastu — czyli z powietrza WIDAĆ, gdzie kończy się teren:
 * prosta pozioma kreska, za którą zaczyna się sama woda.
 *
 * Pierścień to kilka „obręczy" kwadratowych wyprowadzonych na zewnątrz mapy.
 * Obręcz r = 1.0 ma DOKŁADNIE wysokości brzegowych wierzchołków siatki terenu
 * (ta sama tablica `heights`), więc szew jest szczelny; dalsze opadają pod
 * poziom morza, więc ląd po prostu przechodzi w ocean i ginie w mgle.
 *
 * To TYLKO dekoracja — fizyka nadal zna wyłącznie terrainHeightMesh()
 * z terrain.js i nic tu nie zmieniamy w jej źródle prawdy.
 */
function buildHorizonSkirt(heights, n) {
  const seg = n - 1;
  const half = WORLD_SIZE / 2;

  // obchód brzegu siatki zgodnie z ruchem wskazówek: 4 * seg punktów.
  // Zapisujemy też NACHYLENIE brzegowego wierzchołka — terrainColor() bierze
  // je pod uwagę (strome zbocza robią się skaliste), więc bez tego obręcz 0
  // mogłaby mieć inny kolor niż przylegający do niej trójkąt terenu.
  const step = WORLD_SIZE / seg;
  const border = [];
  const push = (ix, iy) => {
    const w = _vertexToWorld(ix, iy, seg);
    const xl = heights[iy * n + Math.max(0, ix - 1)];
    const xr = heights[iy * n + Math.min(n - 1, ix + 1)];
    const zl = heights[Math.max(0, iy - 1) * n + ix];
    const zr = heights[Math.min(n - 1, iy + 1) * n + ix];
    const slope = Math.hypot((xr - xl) / (2 * step), (zr - zl) / (2 * step));
    border.push({ x: w.x, z: w.z, h: heights[iy * n + ix], slope });
  };
  for (let ix = 0; ix < seg; ix++) push(ix, 0);
  for (let iy = 0; iy < seg; iy++) push(seg, iy);
  for (let ix = seg; ix > 0; ix--) push(ix, seg);
  for (let iy = seg; iy > 0; iy--) push(0, iy);

  const P = border.length; // 4 * seg = 1280
  const rings = SKIRT_RINGS;
  const R = rings.length;

  const pos = new Float32Array(P * R * 3);
  const col = new Float32Array(P * R * 3);
  const c = new THREE.Color();

  for (let r = 0; r < R; r++) {
    const ring = rings[r];
    for (let i = 0; i < P; i++) {
      const b = border[i];
      const h = r === 0 ? b.h : b.h * ring.k + ring.add;
      const o = (r * P + i) * 3;
      pos[o] = b.x * ring.scale;
      pos[o + 1] = h;
      pos[o + 2] = b.z * ring.scale;

      if (h < SEA_LEVEL) {
        c.setRGB(0.19, 0.24, 0.26, THREE.SRGBColorSpace); // dno — i tak pod wodą
      } else {
        // obręcz 0 dziedziczy nachylenie brzegu (szczelny szew barwy),
        // dalsze są coraz bardziej płaskie, bo to równina schodząca do morza
        const t = terrainColor(h, r === 0 ? b.slope : b.slope * ring.k);
        c.setRGB(t[0], t[1], t[2], THREE.SRGBColorSpace);
      }
      col[o] = c.r;
      col[o + 1] = c.g;
      col[o + 2] = c.b;
    }
  }

  const idx = [];
  for (let r = 0; r < R - 1; r++) {
    for (let i = 0; i < P; i++) {
      const j = (i + 1) % P;
      const a = r * P + i;
      const b = r * P + j;
      const d = (r + 1) * P + i;
      const e = (r + 1) * P + j;
      idx.push(a, d, b, b, d, e);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(
    geo,
    // flatShading jak w terenie — gdyby pierścień był cieniowany gładko,
    // na szwie widać by było przeskok z fasetek na gradient
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })
  );
  mesh.name = 'horizonSkirt';
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  4. LOTNISKA                                                        */
/* ------------------------------------------------------------------ */

/**
 * JAK JEST ZBUDOWANE LOTNISKO (i dlaczego akurat tak).
 *
 * Port lotniczy to kilkadziesiąt brył, ale telefon liczy DRAWCALLE, nie bryły.
 * Dlatego:
 *   • wszystko, co stoi nieruchomo i ma wspólny materiał, trafia do JEDNEGO
 *     scalonego mesha (makeBatch + mergeParts) — terminal, rękawy, hangary,
 *     wieża i zadaszenia to razem trzy–cztery drawcalle, nie trzydzieści;
 *   • wszystko, co powtarza się na WIELU lotniskach (słupki ogrodzenia,
 *     pojazdy obsługi, zaparkowane samoloty), trafia do jednego InstancedMesh
 *     na CAŁĄ mapę (buildAirportProps) — siedem lotnisk to nadal 3 drawcalle;
 *   • materiały i tekstury nawierzchni są wspólne (shared) — siedem lotnisk
 *     nie oznacza siedmiu kompletów materiałów.
 * Efekt: rozbudowane lotnisko rysuje się TANIEJ niż poprzednia wersja
 * z pudełkiem terminalu (ok. 12 drawcalli zamiast 20).
 *
 * UKŁAD LOKALNY GRUPY: grupa stoi w (ap.x, ap.elevation, ap.z) i jest obrócona
 * o -ap.heading wokół Y, więc -Z = kierunek kursu, +X = prawa strona kabiny,
 * +Y = wysokość nad lotniskiem.
 *   (sprawdzenie: R_y(-h) * (0,0,-1) = (sin h, 0, -cos h) = headingToVector(h))
 *
 * UKŁAD ZABUDOWY (s, d): s = wzdłuż osi pasa GŁÓWNEGO w kierunku kursu,
 * d = w bok, zawsze DODATNIE po stronie terminalu. Którą stroną jest „strona
 * terminalu", decyduje `side` (wybieramy wolną od pozostałych pasów) i jest
 * ono wliczone w px()/pz(), więc reszta kodu o lustrze nie musi wiedzieć.
 *
 * WIELE PASÓW: jeśli airports.js poda tablicę `ap.runways`, budujemy nawierzchnię
 * i światła dla KAŻDEGO pasa z tej tablicy. Gdy tablicy nie ma, powstaje
 * jednoelementowa lista z pól ap.heading / ap.runwayLength / ap.runwayWidth —
 * czyli dokładnie to, co było dotąd (patrz airportRunways).
 */

/** Oś obrotu wszystkich brył zabudowy — tylko yaw, nic się nie przewraca. */
const AP_AXIS_Y = new THREE.Vector3(0, 1, 0);

/* --- skala portu ---------------------------------------------------- */
/** Pas odniesienia [m]: przy takiej długości współczynnik wielkości = 1.0. */
const AP_REF_RUNWAY = 2500;
/** Wykładnik: Warszawa (3690 m) wychodzi ok. 1,9 raza większa od Gdyni (2500 m). */
const AP_SIZE_POW = 1.7;
const AP_SIZE_MIN = 0.85;
const AP_SIZE_MAX = 2.0;
/**
 * Ile metrów w bok od osi pasa wolno zabudować. Dalej zaczyna się las
 * (CLEAR_TREE.side), więc zabudowa poza tą granicą rosłaby wprost w drzewach.
 * Drugie ograniczenie to ap.flatRadius — poza nim teren przestaje być płaski.
 */
const AP_SIDE_LIMIT = CLEAR_TREE.side - 80;
const AP_FLAT_FRACTION = 0.22;

/* --- wysokości warstw nawierzchni ----------------------------------- */
/* Każda warstwa MUSI leżeć na innym poziomie: dwie współpłaszczyznowe
 * powierzchnie to gwarantowane migotanie niezależnie od precyzji bufora.
 * Pas startowy zostaje na niezmienionym 0.30 — podniesienie zatopiłoby koła
 * w asfalcie, bo fizyka stawia samolot na terrainHeightMesh, nie na tej siatce. */
const AP_Y_SKIRT = 0.06;
const AP_Y_PLAIN = 0.12;
const AP_Y_APRON = 0.18;
const AP_Y_TAXI = 0.24;
const AP_Y_LINK = 0.27;
/* Malowanie dróg kołowania (oś na zakrętach, holding point, litery) leży NAD
 * obiema warstwami nawierzchni i POD pasem — inaczej znikałoby pod asfaltem. */
const AP_Y_MARK = 0.295;
const AP_Y_RUNWAY = 0.3;

/* --- rozmiary powtarzalnych elementów ------------------------------- */
/** Szerokość jednego stanowiska postojowego [m] — mieści B737 / A320. */
const AP_STAND_WIDTH = 62;
/** Rozstaw słupków ogrodzenia [m]. Rzadziej = mniej instancji, a linia i tak czytelna. */
const AP_FENCE_STEP = 75;
const AP_FENCE_HEIGHT = 2.6;
/** Bok kafla tekstury drogi kołowania [m] — tyle metrów przypada na jeden powtórzony kafel. */
const AP_TAXI_TILE = 50;
/** Szerokość równoległej drogi kołowania [m]. */
const AP_TAXI_WIDTH = 25;
/** Odstęp łącznika od krawędzi pasa [m] — róg skośnego łącznika sięga dalej niż jego oś. */
const AP_LINK_GAP = 13;
/** Szerokość łącznika / drogi dojazdowej do stanowiska [m]. */
const AP_LINK_WIDTH = 20;
/** Szerokość drogi obwodowej płyty [m] — mija ją ciągnik, więc trochę szersza od łącznika. */
const AP_LANE_WIDTH = 24;
/**
 * Promień łuku na zakręcie drogi kołowania [m]. Samolot nie skręca pod 90°
 * w miejscu: koło przednie B737 ma kąt skrętu 78°, a baza 12,6 m, więc
 * najmniejszy promień osi to ok. 20 m. Bierzemy 45 m — tyle, ile ma typowy
 * łuk drogi kołowania kodu C, i tyle, żeby łuk był widoczny z powietrza.
 */
const AP_TURN_RADIUS = 45;
/** Co ile metrów niebieska lampa krawędziowa. RZADZIEJ niż 150 m świateł pasa. */
const AP_TAXI_LIGHT_STEP = 185;
const AP_TAXI_LIGHT_COLOR = 0x2a6cff;
/** Krok próbkowania osi trasy przy przycinaniu [m] — i zarazem margines cięcia. */
const AP_ROUTE_STEP = 4;
/** Długość wzoru „miejsce oczekiwania" wzdłuż drogi [m] (cztery poprzeczki). */
const AP_HOLD_LENGTH = 6;
/** Litery dróg kołowania. ICAO nie używa I, O ani X — mylą się z cyframi i z krzyżem. */
const AP_TAXI_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M'];

/* ------------------------------------------------------------------ */
/*  Poziomy szczegółowości lotnisk (LOD)                               */
/* ------------------------------------------------------------------ */
/*
 * SKĄD PROGI. Ekran 1080 px w pionie przy FOV 60° daje kąt na piksel
 * 1,047 rad / 1080 = 9,70e-4 rad. Element znika poniżej 2 px, czyli poniżej
 * 1,94e-3 rad. Dla bryły o wysokości S granica wypada na S / 1,94e-3 = 516 * S.
 * Dla płaskiej nawierzchni o głębokości D oglądanej z wysokości h widać tylko
 * jej skrót perspektywiczny D * h / R, więc granica to R = sqrt(516 * D * h);
 * za h bierzemy 1500 m — typowy pułap przelotu w tej grze.
 *
 *   rękaw 4 m ................ 2,1 km      pojazd 2,5 m ............ 1,3 km
 *   słupek ogrodzenia 2,6 m .. 1,3 km      lampa drogi koł. 1,2 m .. 0,6 km
 *   znak drogi kołowania 1,5 m 0,8 km      samolot na stanowisku 9 m 4,6 km
 *   hangar 18 m .............. 9,3 km      terminal 25 m ........... 12,9 km
 *   droga kołowania D=25 m ... 4,4 km      płyta postojowa D=200 m . 12,4 km
 *   parking D=60 m ........... 6,8 km      oznaczenia dróg D=1 m ... 0,6 km
 *
 * Najdalej widoczny szczegół to terminal (12,9 km) i płyta (12,4 km) — stąd
 * PRÓG BLISKI 15 km, z zapasem na kamerę zewnętrzną i mniejsze FOV.
 *
 *   trzon wieży 50-75 m ...... 26-39 km    pole wzlotów D=1000 m ... 27,8 km
 *   pas startowy D=2500 m .... 44 km
 *
 * Wszystko, co zostaje w warstwie średniej, schodzi poniżej 2 px najpóźniej
 * przy 44 km, a mgła (FogExp2 0,000034) miesza na 45 km już 87 % barwy z niebem
 * — stąd PRÓG DALEKI 45 km. Powyżej zostaje sama nawierzchnia pasa: z 45 km
 * to kreska 29 px długa i 0,5 px szeroka, czyli dokładnie to, co widać naprawdę.
 *
 * Światła pasa i podejścia zostają do 45 km mimo rozmiaru pojedynczej lampy
 * (3,2 m, geometrycznie 1,6 km): to źródła emisyjne, a cały ich układ ma 3,4 km
 * długości i jest głównym punktem odniesienia na prostej do lądowania.
 */
/** Włączenie szczegółów bliskich [m]. */
const LOD_NEAR_ON = 15000;
/** Wyłączenie szczegółów bliskich [m] — 10 % dalej, to jest histereza. */
const LOD_NEAR_OFF = 16500;
/** Włączenie warstwy średniej [m]. */
const LOD_MID_ON = 45000;
/** Wyłączenie warstwy średniej [m]. */
const LOD_MID_OFF = 49500;
/** Co ile sekund przeliczamy poziomy. 4 Hz = 62 m drogi przy 900 km/h. */
const LOD_INTERVAL = 0.25;
/** Meshe lotniska widoczne także ze średniego dystansu (reszta tylko z bliska). */
const LOD_MID_MESHES = new Set(['skirt', 'lights']);
/** Mesh z dwiema warstwami w jednym buforze (patrz makeBatch). */
const LOD_RANGED_MESH = 'buildings';
/** Pas i słup celu są widoczne ZAWSZE — pas to jedyny element poziomu dalekiego. */
const LOD_ALWAYS = /^(runway\d*|pillar)$/;
/** Wspólne pule instancji lotniskowych — drobiazgi wyłącznie z bliska. */
const LOD_PROP_KEYS = ['fence', 'vehicles', 'aircraft', 'taxiLights', 'taxiSigns'];

/**
 * Scalanie geometrii w jedną siatkę. Własna, dziesięciolinijkowa wersja zamiast
 * BufferGeometryUtils: wszystkie nasze bryły są indeksowane i mają dokładnie
 * trzy atrybuty (position, normal, uv), więc pełny scalacz z addons byłby
 * 1300 linijkami w paczce za nic.
 */
function mergeParts(list) {
  let vCount = 0;
  let iCount = 0;
  for (const g of list) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const position = new Float32Array(vCount * 3);
  const normal = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const index = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);

  let vo = 0;
  let io = 0;
  for (const g of list) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const t = g.attributes.uv;
    position.set(p.array.subarray(0, p.count * 3), vo * 3);
    if (n) normal.set(n.array.subarray(0, n.count * 3), vo * 3);
    if (t) uv.set(t.array.subarray(0, t.count * 2), vo * 2);
    if (g.index) {
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) index[io++] = gi[i] + vo;
    } else {
      for (let i = 0; i < p.count; i++) index[io++] = vo + i;
    }
    vo += p.count;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Zbiornik brył do scalenia. `add` kopiuje wzorzec (unit box, walec…),
 * `addOwn` przejmuje geometrię zrobioną na miejscu (np. płytę z własnym UV).
 * `build` oddaje jeden mesh i zwalnia wszystkie części składowe.
 *
 * DWIE WARSTWY SZCZEGÓŁOWOŚCI. Bryły dodane między `beginMid()` a `endMid()`
 * lądują na POCZĄTKU scalonego bufora indeksów, a ich łączna liczba indeksów
 * zapisuje się w `mesh.userData.lodMidCount`. Dzięki temu ten sam mesh można
 * narysować w całości z bliska i w wersji okrojonej ze średniego dystansu —
 * samym `geometry.setDrawRange(0, lodMidCount)`, bez drugiego drawcalla,
 * bez drugiej geometrii i bez przebudowy czegokolwiek w locie.
 */
function makeBatch() {
  const partsNear = [];
  const partsMid = [];
  let target = partsNear;
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  const place = (geo, x, y, z, ry, sx, sy, sz) => {
    pos.set(x, y, z);
    quat.setFromAxisAngle(AP_AXIS_Y, ry || 0);
    scl.set(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz);
    geo.applyMatrix4(mat.compose(pos, quat, scl));
    target.push(geo);
  };

  return {
    add(geo, x, y, z, ry, sx, sy, sz) {
      place(geo.clone(), x, y, z, ry, sx, sy, sz);
    },
    addOwn(geo, x, y, z, ry) {
      place(geo, x, y, z, ry, 1, 1, 1);
    },
    /** Od tego miejsca bryły idą do warstwy widocznej też ze średniego dystansu. */
    beginMid() {
      target = partsMid;
    },
    endMid() {
      target = partsNear;
    },
    get count() {
      return partsNear.length + partsMid.length;
    },
    build(material, name) {
      if (!partsNear.length && !partsMid.length) return null;
      // warstwa „mid" idzie pierwsza — drawRange(0, n) obcina resztę
      const all = partsMid.concat(partsNear);
      let midCount = 0;
      for (const g of partsMid) {
        midCount += g.index ? g.index.count : g.attributes.position.count;
      }
      const geo = mergeParts(all);
      for (const g of all) g.dispose();
      partsNear.length = 0;
      partsMid.length = 0;
      target = partsNear;
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = name;
      mesh.userData.lodMidCount = midCount;
      return mesh;
    },
  };
}

/** Przeskalowanie UV na miejscu — nawierzchnie tapetujemy powtarzalnym kaflem. */
function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Lista pasów w jednolitej postaci — JEDYNE miejsce, które wie o `ap.runways`.
 *
 * Tablicę `ap.runways` dopisuje do airports.js równoległa praca nad wieloma
 * pasami; dopóki jej nie ma (albo gdy jest niekompletna), działamy na starych
 * polach ap.heading / ap.runwayLength / ap.runwayWidth i lotnisko wygląda jak
 * dotąd. Każde pole jest sprawdzane osobno, więc częściowy wpis też nie boli.
 */
function airportRunways(ap) {
  const num = (v, fallback) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : fallback);
  const src = Array.isArray(ap.runways) && ap.runways.length ? ap.runways : [null];

  const list = src.map((r, i) => {
    const raw = r || {};
    const heading =
      typeof raw.heading === 'number' && isFinite(raw.heading) ? raw.heading : ap.heading;
    const designators = raw.designators || (r ? '' : ap.runwayDesignators);
    return {
      key: `${ap.id}-${i}`,
      heading,
      length: num(raw.length, ap.runwayLength),
      width: num(raw.width, ap.runwayWidth),
      offsetX: typeof raw.offsetX === 'number' && isFinite(raw.offsetX) ? raw.offsetX : 0,
      offsetZ: typeof raw.offsetZ === 'number' && isFinite(raw.offsetZ) ? raw.offsetZ : 0,
      primary: !!raw.primary,
      labels: runwayEndLabels(heading, designators),
    };
  });

  // pas główny na początek listy: ten z primary, a jak nikt się nie przyznaje —
  // najdłuższy. Wokół niego ustawiamy całą zabudowę i z niego liczymy skalę portu.
  let best = 0;
  for (let i = 1; i < list.length; i++) {
    const a = list[i];
    const b = list[best];
    if ((a.primary && !b.primary) || (a.primary === b.primary && a.length > b.length)) best = i;
  }
  if (best > 0) list.unshift(list.splice(best, 1)[0]);
  return list;
}

/**
 * Oznaczenia obu progów pasa. Gdy znamy `designators` („15/33"), przypisujemy
 * końce po kursie — numer pasa jest MAGNETYCZNY, a `heading` rzeczywisty,
 * więc arytmetyka z runwayLabel() potrafi się pomylić o jedną dziesiątkę.
 */
function runwayEndLabels(heading, designators) {
  const ends = String(designators || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (ends.length >= 2) {
    const h = ((heading % 360) + 360) % 360;
    const diff = (label) => {
      const deg = (parseInt(label, 10) || 36) * 10;
      let d = Math.abs((((deg % 360) + 360) % 360) - h);
      if (d > 180) d = 360 - d;
      return d;
    };
    return diff(ends[0]) <= diff(ends[1]) ? [ends[0], ends[1]] : [ends[1], ends[0]];
  }
  return [runwayLabel(heading), runwayLabel(heading + 180)];
}

/**
 * Nawierzchnia drogi kołowania: asfalt z żółtą linią osi. Jeden kafel = kwadrat
 * AP_TAXI_TILE metrów, powtarzany wzdłuż każdego odcinka (UV ustawia spanPave).
 * Tekstura jest JEDNA dla wszystkich lotnisk.
 */
function makeTaxiwayTexture() {
  const W = 64;
  const H = 128;
  const cv = newCanvas(W, H);
  const g = cv.getContext('2d');

  g.fillStyle = '#34383c';
  g.fillRect(0, 0, W, H);
  const rng = makeRng(0x7a81);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)';
    g.fillRect(rng() * W, rng() * H, 1 + rng() * 5, 1 + rng() * 5);
  }
  // szczeliny dylatacyjne w poprzek
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(0, H / 2 - 1, W, 1.5);

  // oś: ciągła żółta linia (ok. 1 m przy 25-metrowej drodze — celowo przesadzona,
  // bo prawdziwe 15 cm znika już z wysokości kilkudziesięciu metrów)
  g.fillStyle = '#e8c23a';
  g.fillRect(W / 2 - 1.5, 0, 3, H);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/* --- atlas oznaczeń dróg kołowania ----------------------------------
 * Wszystko, co MALOWANE i nie powtarza się kaflami, siedzi w JEDNEJ teksturze
 * 4x4: miejsce oczekiwania, lico znaku drogowskazowego, szarość słupka i dwanaście
 * liter dróg. Dzięki temu malowanie siedmiu lotnisk i wszystkie znaki na mapie
 * dzielą jeden materiał — lotnisko rośnie o JEDEN drawcall, a nie o jeden na wzór. */
const AP_MARK_COLS = 4;
const AP_MARK_ROWS = 4;
const AP_CELL_HOLD = 0; // poprzeczki miejsca oczekiwania
const AP_CELL_SIGN = 1; // czerwone lico znaku
const AP_CELL_POST = 2; // gładka szarość (słupek znaku, boki tablicy)
const AP_CELL_LETTER = 4; // od tego kafla idą litery z AP_TAXI_LETTERS

/**
 * Jeden kafel atlasu na całą geometrię: UV 0..1 zostaje wciśnięte w kafel `cell`.
 * Mały margines (half-texel) odcina sąsiednie kafle, żeby filtr nie zassał
 * żółci litery na skraj poprzeczki.
 */
function uvCell(geo, cell) {
  const col = cell % AP_MARK_COLS;
  const row = Math.floor(cell / AP_MARK_COLS); // liczony od GÓRY obrazu
  const inset = 0.012;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = inset + uv.getX(i) * (1 - 2 * inset);
    const v = inset + uv.getY(i) * (1 - 2 * inset);
    // flipY tekstury: v = 0 to DOLNY wiersz obrazu, stąd (ROWS - 1 - row)
    uv.setXY(i, (col + u) / AP_MARK_COLS, (AP_MARK_ROWS - 1 - row + v) / AP_MARK_ROWS);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Atlas malowania. Układ kafli (wiersze liczone od góry obrazu):
 *   0: miejsce oczekiwania | lico znaku | szarość słupka | zapas
 *   1-3: litery A B C D / E F G H / J K L M
 *
 * Litery są obrócone o 180°, bo kafel trafia na poziomy prostokąt ustawiony
 * wzdłuż drogi: jego +Z (kierunek jazdy) to v = 0, czyli DÓŁ obrazu, a prawa
 * ręka pilota to u = 0, czyli LEWA krawędź. Bez tego obrotu litera byłaby
 * widziana do góry nogami i w lustrze.
 */
function makeTaxiMarkTexture() {
  const CS = 128;
  const cv = newCanvas(CS * AP_MARK_COLS, CS * AP_MARK_ROWS);
  const g = cv.getContext('2d');
  const yellow = '#e8c23a';
  const at = (cell) => [(cell % AP_MARK_COLS) * CS, Math.floor(cell / AP_MARK_COLS) * CS];

  // tło całego atlasu = asfalt drogi kołowania (kafle „zapasowe" też są asfaltem)
  g.fillStyle = '#34383c';
  g.fillRect(0, 0, cv.width, cv.height);

  /* --- miejsce oczekiwania: dwie ciągłe (strona drogi) + dwie przerywane
   *     (strona pasa). ICAO Annex 14, wzór A. Strona pasa to v = 0, czyli DÓŁ. --- */
  {
    const [ox, oy] = at(AP_CELL_HOLD);
    g.fillStyle = yellow;
    for (const fy of [0.3, 0.41]) g.fillRect(ox, oy + fy * CS, CS, 5);
    for (const fy of [0.56, 0.67]) {
      for (let x = 2; x < CS - 4; x += 26) g.fillRect(ox + x, oy + fy * CS, 16, 5);
    }
  }

  /* --- lico znaku: czerwona tablica nakazu z białym napisem --- */
  {
    const [ox, oy] = at(AP_CELL_SIGN);
    g.fillStyle = '#a81f17';
    g.fillRect(ox, oy, CS, CS);
    g.fillStyle = '#ffffff';
    g.fillRect(ox + 6, oy + 6, CS - 12, 4);
    g.fillRect(ox + 6, oy + CS - 10, CS - 12, 4);
    g.fillRect(ox + 6, oy + 6, 4, CS - 12);
    g.fillRect(ox + CS - 10, oy + 6, 4, CS - 12);
    g.save();
    g.translate(ox + CS / 2, oy + CS / 2);
    g.fillStyle = '#ffffff';
    g.font = 'bold 54px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('RWY', 0, 0);
    g.restore();
  }

  /* --- gładka szarość na słupek i boki tablicy --- */
  {
    const [ox, oy] = at(AP_CELL_POST);
    g.fillStyle = '#8c939b';
    g.fillRect(ox, oy, CS, CS);
  }

  /* --- litery dróg: żółta na czarnym polu z żółtą obwódką --- */
  AP_TAXI_LETTERS.forEach((ch, i) => {
    const [ox, oy] = at(AP_CELL_LETTER + i);
    g.fillStyle = '#121416';
    g.fillRect(ox + 8, oy + 8, CS - 16, CS - 16);
    g.fillStyle = yellow;
    g.fillRect(ox + 8, oy + 8, CS - 16, 4);
    g.fillRect(ox + 8, oy + CS - 12, CS - 16, 4);
    g.fillRect(ox + 8, oy + 8, 4, CS - 16);
    g.fillRect(ox + CS - 12, oy + 8, 4, CS - 16);
    g.save();
    g.translate(ox + CS / 2, oy + CS / 2);
    g.rotate(Math.PI); // patrz opis nad funkcją
    g.fillStyle = yellow;
    g.font = 'bold 86px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(ch, 0, 0);
    g.restore();
  });

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Znak przy drodze kołowania: tablica na dwóch nóżkach, ok. 4,5 m szeroka.
 * Jedna geometria na CAŁĄ mapę (InstancedMesh), UV wpisane w atlas malowania,
 * więc znak i malowanie dzielą materiał.
 */
function makeTaxiSignGeometry() {
  const parts = [];
  const put = (geo, cell, x, y, z) => {
    uvCell(geo, cell);
    parts.push(geo.translate(x, y, z));
  };
  put(new THREE.BoxGeometry(4.6, 1.7, 0.28), AP_CELL_SIGN, 0, 2.1, 0);
  put(new THREE.BoxGeometry(0.22, 1.3, 0.22), AP_CELL_POST, -1.5, 0.65, 0);
  put(new THREE.BoxGeometry(0.22, 1.3, 0.22), AP_CELL_POST, 1.5, 0.65, 0);
  const geo = mergeParts(parts);
  for (const g of parts) g.dispose();
  return geo;
}

/* --- geometria tras kołowania --------------------------------------- */

/** Długość łamanej [m]. */
function polyLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return len;
}

/** Punkt i kierunek jazdy w odległości `dist` od początku łamanej. */
function polyAt(pts, dist) {
  let left = dist;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    if (seg <= 0.0001) continue;
    if (left <= seg || i === pts.length - 1) {
      const t = Math.min(1, left / seg);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / seg, dz: (b.z - a.z) / seg };
    }
    left -= seg;
  }
  return { x: pts[0].x, z: pts[0].z, dx: 0, dz: 1 };
}

/**
 * Zaokrąglenie narożników łamanej łukiem o promieniu `radius`.
 * Samolot nie obraca się w miejscu, więc każdy węzeł sieci dostaje łuk;
 * styczna t = R / tan(θ/2) przy kącie wewnętrznym θ, przycięta do połowy
 * krótszego ramienia, żeby dwa sąsiednie łuki nie wjechały na siebie.
 */
function roundCorners(pts, radius) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const l1 = Math.hypot(a.x - b.x, a.z - b.z) || 1;
    const l2 = Math.hypot(c.x - b.x, c.z - b.z) || 1;
    const v1x = (a.x - b.x) / l1;
    const v1z = (a.z - b.z) / l1;
    const v2x = (c.x - b.x) / l2;
    const v2z = (c.z - b.z) / l2;
    const ang = Math.acos(THREE.MathUtils.clamp(v1x * v2x + v1z * v2z, -1, 1));
    if (ang > Math.PI - 0.06 || ang < 0.06) {
      out.push(b); // prosto albo zawrót — nie ma czego zaokrąglać
      continue;
    }
    const tan = Math.tan(ang / 2);
    const t = Math.min(radius / tan, l1 * 0.5, l2 * 0.5);
    const r = t * tan;
    let mx = v1x + v2x;
    let mz = v1z + v2z;
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const cx = b.x + (mx * r) / Math.sin(ang / 2);
    const cz = b.z + (mz * r) / Math.sin(ang / 2);
    const a1 = Math.atan2(b.z + v1z * t - cz, b.x + v1x * t - cx);
    const a2 = Math.atan2(b.z + v2z * t - cz, b.x + v2x * t - cx);
    let da = a2 - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(Math.abs(da) / 0.3));
    for (let k = 0; k <= n; k++) {
      const an = a1 + (da * k) / n;
      out.push({ x: cx + Math.cos(an) * r, z: cz + Math.sin(an) * r });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Wstęga nawierzchni wzdłuż łamanej — JEDNA siatka na całą trasę z łukami.
 * Narożniki są zaciosane (miter), więc sąsiednie odcinki ani się nie rozchodzą,
 * ani nie zachodzą na siebie: dwie płaskie powierzchnie na tej samej wysokości
 * to migotanie, a dziura w zakręcie to dziura w asfalcie.
 * UV: u w poprzek, wyśrodkowane na 0,5 (tam tekstura ma żółtą oś), v wzdłuż.
 */
function ribbonGeo(pts, width, tile) {
  const n = pts.length;
  const hw = width / 2;
  const uHalf = (tile ? width / tile : 1) / 2;
  const pos = new Float32Array(n * 6);
  const nor = new Float32Array(n * 6);
  const uv = new Float32Array(n * 4);
  const idx = new Uint16Array((n - 1) * 6);
  let run = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[i > 0 ? i - 1 : 0];
    const b = pts[i < n - 1 ? i + 1 : n - 1];
    // kierunki obu ramion (na końcach łamanej oba są tym samym odcinkiem)
    const l1 = Math.hypot(p.x - a.x, p.z - a.z) || 1;
    const l2 = Math.hypot(b.x - p.x, b.z - p.z) || 1;
    const d1x = i > 0 ? (p.x - a.x) / l1 : (b.x - p.x) / l2;
    const d1z = i > 0 ? (p.z - a.z) / l1 : (b.z - p.z) / l2;
    const d2x = i < n - 1 ? (b.x - p.x) / l2 : d1x;
    const d2z = i < n - 1 ? (b.z - p.z) / l2 : d1z;
    // normalna w bok: dla kierunku (dx, dz) jest to (dz, -dx)
    let mx = d1z + d2z;
    let mz = -(d1x + d2x);
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    // wydłużenie zaciosu: im ostrzejszy zakręt, tym dalej wychodzi róg
    const off = hw / Math.max(0.4, mx * d1z - mz * d1x);
    if (i > 0) run += l1;
    const v = tile ? run / tile : run;

    const o = i * 6;
    pos[o] = p.x + mx * off;
    pos[o + 1] = 0;
    pos[o + 2] = p.z + mz * off;
    pos[o + 3] = p.x - mx * off;
    pos[o + 4] = 0;
    pos[o + 5] = p.z - mz * off;
    nor[o + 1] = 1;
    nor[o + 4] = 1;
    uv[i * 4] = 0.5 - uHalf;
    uv[i * 4 + 1] = v;
    uv[i * 4 + 2] = 0.5 + uHalf;
    uv[i * 4 + 3] = v;

    if (i < n - 1) {
      const q = i * 6;
      const k = i * 2;
      idx[q] = k;
      idx[q + 1] = k + 1;
      idx[q + 2] = k + 2;
      idx[q + 3] = k + 1;
      idx[q + 4] = k + 3;
      idx[q + 5] = k + 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/**
 * Nawierzchnia płyty postojowej z rysunkiem CZTERECH stanowisk: linia wprowadzająca,
 * poprzeczka zatrzymania, numer stanowiska i czerwona linia bezpieczeństwa.
 * Płyta tapetuje tę teksturę wzdłuż rzędu stanowisk (UV ustawia buildAirport),
 * więc numery idą 1,2,3,4,1,2,3,4… — z powietrza czyta się jak prawdziwy plan płyty,
 * a kosztuje jedną teksturę na całą mapę zamiast siedmiu.
 *
 * Oś pozioma obrazu = GŁĘBOKOŚĆ płyty (0 = droga kołowania, 1 = terminal),
 * oś pionowa = kolejne stanowiska.
 */
function makeApronTexture() {
  const W = 256;
  const H = 512; // 4 stanowiska po 128 px
  const cv = newCanvas(W, H);
  const g = cv.getContext('2d');

  g.fillStyle = '#63686d';
  g.fillRect(0, 0, W, H);
  const rng = makeRng(0x51c3);
  for (let i = 0; i < 700; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(rng() * W, rng() * H, 2 + rng() * 9, 2 + rng() * 9);
  }
  // siatka płyt betonowych
  g.fillStyle = 'rgba(0,0,0,0.13)';
  for (let x = 32; x < W; x += 32) g.fillRect(x, 0, 1, H);
  for (let y = 32; y < H; y += 32) g.fillRect(0, y, W, 1);

  const yellow = '#e8c23a';
  for (let i = 0; i < 4; i++) {
    const cy = i * 128 + 64;
    // linia wprowadzająca na stanowisko
    g.fillStyle = yellow;
    g.fillRect(0, cy - 2, 172, 4);
    // poprzeczka zatrzymania + jej ramiona
    g.fillRect(168, cy - 26, 5, 52);
    g.fillRect(150, cy - 14, 4, 28);
    // numer stanowiska
    g.save();
    g.translate(118, cy - 42);
    g.fillStyle = yellow;
    g.font = 'bold 34px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(i + 1), 0, 0);
    g.restore();
    // granica stanowiska
    g.fillStyle = 'rgba(232,194,58,0.55)';
    g.fillRect(0, i * 128 + 1, 190, 2);
  }
  // czerwona linia bezpieczeństwa przed terminalem
  g.fillStyle = '#c0392b';
  g.fillRect(205, 0, 4, H);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Zaparkowany samolot — PROSTA bryła (ok. 160 trójkątów), nie buildAircraftModel.
 * Model gracza ma kilka tysięcy trójkątów i własne materiały; dwadzieścia kopii
 * na siedmiu lotniskach kosztowałoby więcej niż cała reszta portu.
 * Nos skierowany w +Z geometrii, koła na y = 0, długość ok. 37 m, rozpiętość 34 m.
 */
function makeParkedAircraftGeometry() {
  const parts = [];
  const m = new THREE.Matrix4();
  const put = (geo, x, y, z, rx) => {
    m.identity();
    if (rx) m.makeRotationX(rx);
    m.setPosition(x, y, z);
    parts.push(geo.applyMatrix4(m));
  };

  const HALF = Math.PI / 2;
  put(new THREE.CylinderGeometry(1.9, 1.9, 28, 8), 0, 4.2, -1, HALF); // kadłub
  put(new THREE.ConeGeometry(1.9, 5, 8), 0, 4.2, 15.5, HALF); // nos
  put(new THREE.ConeGeometry(1.9, 6, 8), 0, 4.8, -18, -HALF); // stożek ogonowy
  put(new THREE.BoxGeometry(34, 0.7, 6), 0, 3.4, -2, 0); // skrzydła
  put(new THREE.BoxGeometry(12, 0.6, 3.5), 0, 5.8, -14.5, 0); // statecznik poziomy
  put(new THREE.BoxGeometry(0.7, 7, 7), 0, 8.6, -14.8, 0); // statecznik pionowy
  put(new THREE.CylinderGeometry(1.5, 1.4, 4.6, 8), -6.5, 2.3, 0.5, HALF); // silniki
  put(new THREE.CylinderGeometry(1.5, 1.4, 4.6, 8), 6.5, 2.3, 0.5, HALF);

  const geo = mergeParts(parts);
  for (const g of parts) g.dispose();
  return geo;
}

/**
 * Drobiazgi powtarzalne ze WSZYSTKICH lotnisk w trzech InstancedMesh.
 * Słupki ogrodzenia, pojazdy i zaparkowane samoloty z siedmiu portów to razem
 * 3 drawcalle na całą mapę (ok. 0,4 na lotnisko), a nie 3 na lotnisko.
 *
 * @param {{fence: Array, vehicles: Array, aircraft: Array}} props pozycje w układzie ŚWIATA
 * @returns {{meshes: THREE.InstancedMesh[], byKey: Object}} lista do sceny i dostęp po kluczu listy
 */
function buildAirportProps(props, shared) {
  const meshes = [];
  const byKey = {};
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const fill = (geo, material, list, name, key) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    mesh.name = name;
    mesh.frustumCulled = false;
    list.forEach((o, i) => {
      dummy.position.set(o.x, o.y, o.z);
      dummy.rotation.set(0, o.ry || 0, 0);
      dummy.scale.set(o.sx === undefined ? 1 : o.sx, o.sy === undefined ? 1 : o.sy, o.sz === undefined ? 1 : o.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.setHex(o.color === undefined ? 0xffffff : o.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // kopia wyjściowych macierzy — LOD zeruje skalę instancji odległych lotnisk
    // i musi mieć z czego je odtworzyć (patrz setPropsVisible w createWorld)
    mesh.userData.lodBase = mesh.instanceMatrix.array.slice();
    meshes.push(mesh);
    byKey[key] = mesh;
  };

  fill(new THREE.BoxGeometry(1, 1, 1), shared.matFence, props.fence, 'airportFence', 'fence');
  fill(new THREE.BoxGeometry(1, 1, 1), shared.matVehicle, props.vehicles, 'airportVehicles', 'vehicles');
  fill(makeParkedAircraftGeometry(), shared.matParked, props.aircraft, 'airportAircraft', 'aircraft');
  // niebieskie światła krawędziowe dróg kołowania i znaki przed pasem:
  // dwa drawcalle na CAŁĄ mapę, nie dwa na lotnisko
  fill(shared.geoLightBox, shared.matLights, props.taxiLights, 'taxiwayLights', 'taxiLights');
  fill(makeTaxiSignGeometry(), shared.matTaxiMark, props.taxiSigns, 'taxiwaySigns', 'taxiSigns');
  return { meshes, byKey };
}

/**
 * Rozdziela meshe lotniska na trzy koszyki LOD. Klasyfikacja idzie po NAZWACH
 * nadanych przy budowie, więc buildAirport nie musi o LOD wiedzieć.
 *
 * Grupa lotniska (`ap.id`) NIGDY nie jest chowana — szuka jej po nazwie
 * weather.js, a w środku siedzi słup celu, który ma świecić z całej mapy.
 */
function airportLodBuckets(grp) {
  const near = []; // tylko z bliska
  const mid = []; // z bliska i ze średniego dystansu
  const ranged = []; // jeden bufor, dwie warstwy — przełączane przez drawRange
  for (const o of grp.children) {
    if (!o.isMesh && !o.isInstancedMesh) continue;
    if (LOD_ALWAYS.test(o.name)) continue;
    if (LOD_MID_MESHES.has(o.name)) {
      mid.push(o);
    } else if (o.name === LOD_RANGED_MESH && o.userData.lodMidCount > 0) {
      ranged.push(o);
    } else {
      near.push(o);
    }
  }
  return { near, mid, ranged };
}

/**
 * Buduje jedną grupę na lotnisko.
 *
 * @param {object} ap    wpis z AIRPORTS
 * @param {object} shared wspólne geometrie i materiały (patrz createWorld)
 * @param {object} props  zbiorcze listy instancji (ogrodzenie, pojazdy, samoloty)
 */
function buildAirport(ap, shared, props) {
  const grp = new THREE.Group();
  grp.name = ap.id;
  grp.position.set(ap.x, ap.elevation, ap.z);
  grp.rotation.y = -THREE.MathUtils.degToRad(ap.heading);
  grp.updateMatrix();

  const rng = makeRng(
    0x5e00 +
      String(ap.id || '')
        .split('')
        .reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 11)
  );

  /* ---------- pasy startowe i ich układy lokalne ---------- */
  const runways = airportRunways(ap);
  const h0 = THREE.MathUtils.degToRad(ap.heading);
  const cosH = Math.cos(h0);
  const sinH = Math.sin(h0);

  const frames = runways.map((r) => {
    const dh = THREE.MathUtils.degToRad(r.heading - ap.heading);
    return {
      r,
      dh,
      // offsety podane są w metrach w układzie ŚWIATA — obracamy je do układu grupy
      cx: r.offsetX * cosH + r.offsetZ * sinH,
      cz: -r.offsetX * sinH + r.offsetZ * cosH,
      fx: Math.sin(dh), // wzdłuż kursu pasa
      fz: -Math.cos(dh),
      ex: Math.cos(dh), // w prawo od kursu pasa
      ez: Math.sin(dh),
    };
  });

  const F = frames[0]; // pas główny — wokół niego kręci się cała zabudowa
  const L = F.r.length;
  const W = F.r.width;

  /** Punkt (s, d) układu pasa głównego w lokalnych współrzędnych pasa `f`. */
  const rx = (f, s, d) => f.cx + s * f.fx + d * f.ex;
  const rz = (f, s, d) => f.cz + s * f.fz + d * f.ez;

  /* ---------- skala portu ---------- */
  const sizeK = THREE.MathUtils.clamp(
    Math.pow(L / AP_REF_RUNWAY, AP_SIZE_POW),
    AP_SIZE_MIN,
    AP_SIZE_MAX
  );
  const latMax = Math.min(AP_SIDE_LIMIT, (ap.flatRadius || 2500) * AP_FLAT_FRACTION);

  const dTaxi = W / 2 + 85; // oś równoległej drogi kołowania
  const dApron0 = dTaxi + AP_TAXI_WIDTH / 2 + 30; // bliższa krawędź płyty
  let apronDep = THREE.MathUtils.clamp(150 * Math.pow(sizeK, 0.8), 140, 230);
  let termDep = THREE.MathUtils.clamp(52 * sizeK, 48, 100);
  let parkDep = THREE.MathUtils.clamp(58 * sizeK, 55, 110);
  const GAP_BRIDGE = 10; // pas na rękawy między płytą a terminalem
  const GAP_ROAD = 26; // droga dojazdowa przed terminalem

  let far = dApron0 + apronDep + GAP_BRIDGE + termDep + GAP_ROAD + parkDep;
  if (far > latMax) {
    // port nie mieści się w płaskim terenie — ściskamy głębokości, nie długości
    const k = Math.max(0.45, (latMax - dApron0) / (far - dApron0));
    apronDep *= k;
    termDep *= k;
    parkDep *= k;
    far = dApron0 + apronDep + GAP_BRIDGE + termDep + GAP_ROAD + parkDep;
  }

  const dApron1 = dApron0 + apronDep; // krawędź płyty od strony terminalu
  const dTermMid = dApron1 + GAP_BRIDGE + termDep / 2;
  const dParkMid = dApron1 + GAP_BRIDGE + termDep + GAP_ROAD + parkDep / 2;

  /* ---------- gdzie zmieści się port ---------- */
  /* Zabudowa zajmuje pasmo d od drogi kołowania do parkingu. Przy lotnisku
   * z kilkoma pasami to pasmo potrafi iść wprost przez drugi pas startowy,
   * więc najpierw liczymy, które odcinki osi pasa głównego są przez niego
   * ZAJĘTE, a potem wybieramy stronę i miejsce z najdłuższym wolnym odcinkiem.
   * Przy jednym pasie nie ma czego blokować: wychodzi strona +1 i środek pasa,
   * czyli dokładnie to, co było dotąd. */
  const bandMin = dTaxi - 30;
  const bandMax = far + 25;

  /** Odcinki osi pasa głównego zajęte przez POZOSTAŁE pasy po stronie `sg`. */
  const blockedSpans = (sg) => {
    const spans = [];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      const half = f.r.length / 2 + 140; // zapas na strefy końcowe
      const halfW = f.r.width / 2 + 90; // zapas na pobocza i światła
      let lo = Infinity;
      let hi = -Infinity;
      for (let k = -24; k <= 24; k++) {
        for (const dd of [-halfW, 0, halfW]) {
          const x = rx(f, (half * k) / 24, dd);
          const z = rz(f, (half * k) / 24, dd);
          const s = (x - F.cx) * F.fx + (z - F.cz) * F.fz;
          const d = ((x - F.cx) * F.ex + (z - F.cz) * F.ez) * sg;
          if (d < bandMin - 120 || d > bandMax) continue;
          lo = Math.min(lo, s);
          hi = Math.max(hi, s);
        }
      }
      if (lo <= hi) spans.push([lo - 60, hi + 60]);
    }
    return spans;
  };

  /** Najdłuższy wolny odcinek osi pasa głównego po stronie `sg`. */
  const freeRun = (sg) => {
    const lim = L / 2 - 60;
    let parts = [[-lim, lim]];
    for (const span of blockedSpans(sg)) {
      const next = [];
      for (const seg of parts) {
        if (span[1] <= seg[0] || span[0] >= seg[1]) {
          next.push(seg);
          continue;
        }
        if (span[0] > seg[0]) next.push([seg[0], span[0]]);
        if (span[1] < seg[1]) next.push([span[1], seg[1]]);
      }
      parts = next;
    }
    let best = [0, 0];
    for (const seg of parts) if (seg[1] - seg[0] > best[1] - best[0]) best = seg;
    return best;
  };

  let side = 1;
  let run = freeRun(1);
  if (frames.length > 1) {
    const alt = freeRun(-1);
    if (alt[1] - alt[0] > run[1] - run[0] + 1) {
      side = -1;
      run = alt;
    }
  }
  const runLen = run[1] - run[0];
  const layoutS = (run[0] + run[1]) / 2; // środek zabudowy na osi pasa

  /** Punkt przy pasie: s = wzdłuż kursu od ŚRODKA PASA, d = w bok po stronie portu. */
  const px = (s, d) => rx(F, s, d * side);
  const pz = (s, d) => rz(F, s, d * side);
  /** Punkt zabudowy: s liczone od ŚRODKA PORTU (ten ucieka przed innymi pasami). */
  const qx = (s, d) => px(layoutS + s, d);
  const qz = (s, d) => pz(layoutS + s, d);
  /** Czy kawałek zabudowy [sA, sB] mieści się w wolnym odcinku osi? */
  const fitsRun = (sA, sB) => layoutS + sA >= run[0] - 1 && layoutS + sB <= run[1] + 1;

  const stands = THREE.MathUtils.clamp(
    Math.min(Math.round(4 * sizeK), Math.floor((runLen - 150) / AP_STAND_WIDTH)),
    3,
    10
  );
  const apronLen = stands * AP_STAND_WIDTH;
  const termLen = apronLen * 0.92;
  const termH = 15 + 7 * sizeK;

  /* ---------- wspólne wzorce brył (klonowane przez scalacz) ---------- */
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const unitTube = new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, true);
  // półwalec: oś wzdłuż lokalnego Z, sklepienie do góry (stąd theta od -PI/2)
  const unitArch = new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1, true, -Math.PI / 2, Math.PI).rotateX(
    -Math.PI / 2
  );
  const scrap = [unitBox, unitCyl, unitTube, unitArch];

  const bPave = makeBatch(); // drogi kołowania (tekstura z osią)
  const bMark = makeBatch(); // malowanie dróg: holding pointy i litery (atlas)
  const bPlain = makeBatch(); // beton bez rysunku: parking, place przed hangarami
  const bBuild = makeBatch(); // ściany budynków
  const bGlass = makeBatch(); // przeszklenia
  const bRoof = makeBatch(); // dachy, zadaszenia, łupiny hangarów
  const bMetal = makeBatch(); // maszty, wrota, przęsła ogrodzenia, rękawy

  /** Prostopadłościan rozpięty między dwoma punktami układu grupy. */
  const spanBox = (batch, geo, x1, z1, x2, z2, y, width, height) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz) || 0.01;
    batch.add(geo, (x1 + x2) / 2, y, (z1 + z2) / 2, Math.atan2(dx, dz), width, height, len);
  };

  /** Płyta nawierzchni między dwoma punktami, z kaflowaną teksturą. */
  const spanPave = (batch, x1, z1, x2, z2, y, width, tile) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz) || 0.01;
    const geo = groundPlane(width, len);
    if (tile) scaleUV(geo, width / tile, len / tile);
    batch.addOwn(geo, (x1 + x2) / 2, y, (z1 + z2) / 2, Math.atan2(dx, dz));
  };

  /* ---------- 1. trawiaste pole wzlotów ---------- */
  /* Obrys musi objąć WSZYSTKIE pasy i całą zabudowę — liczymy prostokąt
   * w układzie (s, d) pasa głównego. */
  let sMin = -L / 2 - 180;
  let sMax = L / 2 + 180;
  let dMin = -(W / 2 + 200);
  let dMax = far + 40;
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    const half = f.r.length / 2;
    const halfW = f.r.width / 2 + 60;
    for (const ss of [-half - 120, half + 120]) {
      for (const dd of [-halfW, halfW]) {
        const x = rx(f, ss, dd);
        const z = rz(f, ss, dd);
        const s = (x - F.cx) * F.fx + (z - F.cz) * F.fz;
        const d = ((x - F.cx) * F.ex + (z - F.cz) * F.ez) * side;
        sMin = Math.min(sMin, s);
        sMax = Math.max(sMax, s);
        dMin = Math.min(dMin, d);
        dMax = Math.max(dMax, d);
      }
    }
  }
  const skirt = new THREE.Mesh(groundPlane(dMax - dMin, sMax - sMin), shared.matSkirt);
  skirt.name = 'skirt';
  {
    const cs = (sMin + sMax) / 2;
    const cd = (dMin + dMax) / 2;
    skirt.position.set(px(cs, cd), AP_Y_SKIRT, pz(cs, cd));
    skirt.rotation.y = Math.atan2(px(1, 0) - px(0, 0), pz(1, 0) - pz(0, 0));
  }
  grp.add(skirt);

  /* ---------- 2. nawierzchnie pasów ---------- */
  frames.forEach((f, i) => {
    // materiał (i tekstura) wspólny dla wszystkich pasów o tej samej parze progów
    const mesh = new THREE.Mesh(groundPlane(f.r.width, f.r.length), runwayMaterial(f.r, shared));
    mesh.position.set(f.cx, AP_Y_RUNWAY, f.cz);
    mesh.rotation.y = -f.dh;
    mesh.name = i === 0 ? 'runway' : `runway${i}`;
    grp.add(mesh);
  });

  /* ---------- 3. sieć dróg kołowania ---------- */
  /* PEŁNA SIEĆ, a nie zarys: od każdego stanowiska na płycie da się dojechać
   * drogą obwodową płyty, drogą równoległą i łącznikiem do KAŻDEGO z czterech
   * (na Okęciu) progów, ani razu nie wjeżdżając na nawierzchnię pasa.
   *
   * Jak to jest zrobione:
   *   • trasa = łamana w układzie grupy; roundCorners() wstawia w każdy węzeł
   *     łuk (samolot nie obraca się pod 90° w miejscu), ribbonGeo() robi z niej
   *     JEDNĄ wstęgę asfaltu z żółtą osią pośrodku;
   *   • addRoute() przycina trasę do kawałków omijających: prostokąty WSZYSTKICH
   *     pasów (margines AP_LINK_GAP — róg nawierzchni zatrzymuje się 13 m przed
   *     krawędzią pasa), zabudowę i granicę wypłaszczenia terenu. Dzięki temu
   *     warunek „żadna droga nie nachodzi na pas" jest spełniony Z KONSTRUKCJI,
   *     a nie z dobrze dobranych liczb;
   *   • każdy koniec ucięty PASEM dostaje poprzeczny wzór miejsca oczekiwania
   *     (dwie ciągłe + dwie przerywane) i czerwony znak obok drogi — także tam,
   *     gdzie droga przechodzi NA DRUGĄ STRONĘ pasa (Okęcie: dojazd do 11/29
   *     przecina 15/33, dokładnie jak w rzeczywistości — przejazd z holding
   *     pointami po obu stronach, nawierzchnia pasa zostaje nieprzykryta);
   *   • nawierzchnie idą do wspólnego bPave (0 nowych drawcalli), malowanie do
   *     bMark (+1), światła i znaki do InstancedMesh WSPÓLNYCH dla całej mapy.
   *
   * Wszystkie odległości biorą się z szerokości/długości pasa i z `sizeK`. */
  const dLane = dApron0 - 16; // oś drogi obwodowej płyty
  const standS = (i) => -apronLen / 2 + (i + 0.5) * AP_STAND_WIDTH;
  const wPoint = new THREE.Vector3();

  /** Czy punkt leży na PŁASKIM rdzeniu terenu lotniska (dalej droga jedzie pod górę). */
  const onFlat = (x, z) => {
    wPoint.set(x, 0, z).applyMatrix4(grp.matrix);
    return Math.abs(terrainHeight(wPoint.x, wPoint.z) - ap.elevation) < 0.5;
  };

  /** Odległość punktu od PROSTOKĄTA nawierzchni pasa (0 = na pasie). */
  const runwayDist = (f, x, z) => {
    const dx = x - f.cx;
    const dz = z - f.cz;
    const a = Math.abs(dx * f.fx + dz * f.fz) - f.r.length / 2;
    const b = Math.abs(dx * f.ex + dz * f.ez) - f.r.width / 2;
    return Math.hypot(Math.max(a, 0), Math.max(b, 0));
  };

  /** Pasmo zajęte przez zabudowę (płyta, terminal, hangary, wieża, parking). */
  const builtHalfS = apronLen / 2 + 200 * sizeK;
  const inBuilt = (x, z, hw) => {
    const dx = x - F.cx;
    const dz = z - F.cz;
    const s = dx * F.fx + dz * F.fz;
    const d = (dx * F.ex + dz * F.ez) * side;
    return d + hw > dApron0 - 6 && d - hw < far + 20 && Math.abs(s - layoutS) < builtHalfS + hw;
  };

  /** 0 = wolno, 1 = pas startowy (tu stawiamy holding point), 2 = inna przeszkoda. */
  const blockedAt = (x, z, hw, avoidBuilt) => {
    for (const f of frames) if (runwayDist(f, x, z) <= hw + AP_LINK_GAP) return 1;
    if (avoidBuilt && inBuilt(x, z, hw)) return 2;
    return onFlat(x, z) ? 0 : 2;
  };

  // 'A' jest zarezerwowane dla drogi równoległej pasa głównego, reszta po kolei
  let letterNo = 1;
  const nextLetter = () => {
    const i = letterNo % AP_TAXI_LETTERS.length;
    letterNo++;
    return i;
  };

  /** Malowanie: prostokąt z jednym kaflem atlasu, osią +Z wzdłuż jazdy. */
  const markQuad = (x, z, ry, w, len, cell) => {
    bMark.addOwn(uvCell(groundPlane(w, len), cell), x, AP_Y_MARK, z, ry);
  };

  /** Najmniejsza odległość punktu od nawierzchni któregokolwiek pasa. */
  const nearestRunway = (x, z) => {
    let m = Infinity;
    for (const f of frames) m = Math.min(m, runwayDist(f, x, z));
    return m;
  };

  /** Miejsce oczekiwania + znak przy drodze, zwrócone w stronę pasa. */
  const holdPoint = (x, z, dx, dz, hw) => {
    const ry = Math.atan2(dx, dz); // +Z kafla = kierunek jazdy na pas
    markQuad(x - dx * AP_HOLD_LENGTH * 0.5, z - dz * AP_HOLD_LENGTH * 0.5, ry, hw * 2, AP_HOLD_LENGTH, AP_CELL_HOLD);
    // Znak stoi przy poprzeczce, ale cofnięty i po TEJ stronie drogi, która jest
    // dalej od pasa — przy łączniku skośnym „na wprost w bok" wypadłby bliżej
    // krawędzi niż sama nawierzchnia, a tam nic stać nie może.
    const bx = x - dx * (AP_HOLD_LENGTH + 8);
    const bz = z - dz * (AP_HOLD_LENGTH + 8);
    const off = hw + 8;
    let sx = bx + dz * off;
    let sz = bz - dx * off;
    if (nearestRunway(sx, sz) < nearestRunway(bx - dz * off, bz + dx * off)) {
      sx = bx - dz * off;
      sz = bz + dx * off;
    }
    if (nearestRunway(sx, sz) < AP_LINK_GAP) return;
    wPoint.set(sx, 0, sz).applyMatrix4(grp.matrix);
    props.taxiSigns.push({
      x: wPoint.x,
      y: wPoint.y,
      z: wPoint.z,
      ry: grp.rotation.y + Math.atan2(-dx, -dz), // lico w stronę nadjeżdżającego
    });
  };

  /** Gotowy kawałek trasy: nawierzchnia, światła krawędziowe, malowanie. */
  const emitPiece = (pts, hold, width, y, letter) => {
    const hw = width / 2;
    bPave.addOwn(ribbonGeo(pts, width, AP_TAXI_TILE), 0, y, 0, 0);
    const len = polyLength(pts);

    // niebieskie światła krawędziowe — rzadziej niż białe światła pasa
    const steps = Math.max(1, Math.round(len / AP_TAXI_LIGHT_STEP));
    for (let i = 0; i <= steps; i++) {
      const p = polyAt(pts, (i * len) / steps);
      for (const sg of [-1, 1]) {
        const lx = p.x + p.dz * sg * (hw + 4);
        const lz = p.z - p.dx * sg * (hw + 4);
        // lampa nie może stanąć bliżej pasa niż nawierzchnia, którą obrzeża
        if (nearestRunway(lx, lz) < AP_LINK_GAP) continue;
        wPoint.set(lx, 0, lz).applyMatrix4(grp.matrix);
        props.taxiLights.push({
          x: wPoint.x,
          y: wPoint.y + 0.9,
          z: wPoint.z,
          sx: 2.6,
          sy: 2.6,
          sz: 2.6,
          color: AP_TAXI_LIGHT_COLOR,
        });
      }
    }

    // litera drogi przy węźle (na początku kawałka, czytana w kierunku jazdy)
    if (letter !== null && len > 130) {
      const p = polyAt(pts, 40);
      markQuad(p.x, p.z, Math.atan2(p.dx, p.dz), Math.min(width * 0.6, 13), Math.min(width * 0.6, 13), AP_CELL_LETTER + letter);
    }

    // miejsca oczekiwania na końcach uciętych pasem
    if (hold[0]) {
      const p = polyAt(pts, 0);
      holdPoint(p.x, p.z, -p.dx, -p.dz, hw);
    }
    if (hold[1]) {
      const p = polyAt(pts, len);
      holdPoint(p.x, p.z, p.dx, p.dz, hw);
    }
  };

  /**
   * Trasa: zaokrągla narożniki, tnie na kawałki omijające pasy i przeszkody,
   * a każdy kawałek oddaje do emitPiece. Zwraca liczbę zbudowanych kawałków.
   */
  const addRoute = (raw, opt) => {
    const width = opt.width || AP_TAXI_WIDTH;
    const hw = width / 2;
    const avoidBuilt = opt.avoidBuilt !== false;
    const y = opt.y === undefined ? AP_Y_LINK : opt.y;
    const letter = opt.letter === undefined ? null : opt.letter;
    const pts = roundCorners(raw, opt.radius || AP_TURN_RADIUS);

    let cur = null;
    let hold0 = false;
    let built = 0;
    const flush = (holdEnd) => {
      if (cur && cur.length > 1 && polyLength(cur) > 14) {
        emitPiece(cur, [hold0, holdEnd], width, y, letter);
        built++;
      }
      cur = null;
    };

    let prev = pts[0];
    let prevB = blockedAt(prev.x, prev.z, hw, avoidBuilt);
    if (!prevB) cur = [prev];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / AP_ROUTE_STEP));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        const bl = blockedAt(p.x, p.z, hw, avoidBuilt);
        if (bl !== prevB) {
          if (bl) {
            if (cur) cur.push(prev);
            flush(bl === 1);
          } else {
            cur = [p];
            hold0 = prevB === 1;
          }
          prevB = bl;
        } else if (!bl && k === n) {
          cur.push(p);
        }
        prev = p;
      }
    }
    flush(false);
    return built;
  };

  /* --- 3a. droga równoległa wzdłuż KAŻDEGO pasa + łączniki do obu progów --- */
  const pt = (f, s, d) => ({ x: rx(f, s, d), z: rz(f, s, d) });
  const apronX = qx(0, (dApron0 + dApron1) / 2);
  const apronZ = qz(0, (dApron0 + dApron1) / 2);

  const nets = frames.map((f, i) => {
    const dPar = f.r.width / 2 + 85; // oś drogi w bezpiecznej odległości od krawędzi
    if (i === 0) return { f, sg: side, dPar };
    // dla pozostałych pasów wybieramy stronę: najpierw tę z dłuższym wolnym
    // odcinkiem, a przy remisie tę bliższą płyty (krótszy dojazd od stanowisk)
    const score = (sg) => {
      let ok = 0;
      for (let k = 0; k <= 16; k++) {
        const p = pt(f, f.r.length * (-0.48 + (0.96 * k) / 16), sg * dPar);
        if (!blockedAt(p.x, p.z, AP_TAXI_WIDTH / 2, true)) ok++;
      }
      return ok;
    };
    const plus = score(1);
    const minus = score(-1);
    let sg;
    if (plus !== minus) {
      sg = plus > minus ? 1 : -1;
    } else {
      const a = pt(f, 0, dPar);
      const b = pt(f, 0, -dPar);
      sg = Math.hypot(a.x - apronX, a.z - apronZ) <= Math.hypot(b.x - apronX, b.z - apronZ) ? 1 : -1;
    }
    return { f, sg, dPar };
  });

  for (const net of nets) {
    const { f, sg, dPar } = net;
    const half = f.r.length * 0.48;
    net.letter = net === nets[0] ? 0 : nextLetter();
    addRoute([pt(f, -half, sg * dPar), pt(f, half, sg * dPar)], {
      width: AP_TAXI_WIDTH,
      y: AP_Y_TAXI,
      letter: net.letter,
    });
    // łącznik do każdego z dwóch progów: dojazd po drodze równoległej, łuk,
    // wjazd prostopadły zakończony przed krawędzią pasa (przycina blockedAt)
    for (const t of [-1, 1]) {
      addRoute(
        [
          pt(f, t * (f.r.length / 2 - 30) - t * (AP_TURN_RADIUS + 80), sg * dPar),
          pt(f, t * (f.r.length / 2 - 30), sg * dPar),
          pt(f, t * (f.r.length / 2 - 30), 0),
        ],
        { width: AP_LINK_WIDTH, letter: nextLetter() }
      );
    }
  }

  // dwa łączniki skośne (45°) na pas główny — szybkie zejście po lądowaniu
  for (const t of [-1, 1]) {
    const s0 = t * L * 0.16; // punkt wjazdu na pas
    const s1 = s0 + t * dTaxi; // 45°: przesunięcie wzdłuż = odstęp w bok
    addRoute(
      [
        { x: px(s1 + t * (AP_TURN_RADIUS + 80), dTaxi), z: pz(s1 + t * (AP_TURN_RADIUS + 80), dTaxi) },
        { x: px(s1, dTaxi), z: pz(s1, dTaxi) },
        { x: px(s0, 0), z: pz(s0, 0) },
      ],
      { width: AP_LINK_WIDTH, letter: nextLetter() }
    );
  }

  /* --- 3b. dojazd od drogi równoległej pasa głównego do pozostałych pasów --- */
  for (let i = 1; i < nets.length; i++) {
    const { f, sg, dPar } = nets[i];
    const half = f.r.length * 0.48;
    let best = null;
    for (const t of [-1, 1]) {
      const p = pt(f, t * half, sg * dPar);
      const s = THREE.MathUtils.clamp((p.x - F.cx) * F.fx + (p.z - F.cz) * F.fz, -L * 0.48, L * 0.48);
      const dist = Math.hypot(px(s, dTaxi) - p.x, pz(s, dTaxi) - p.z);
      if (!best || dist < best.dist) best = { p, s, dist };
    }
    if (!best || best.dist < 30) continue;
    const dir = best.s < layoutS ? 1 : -1; // dojazd od strony zabudowy
    addRoute(
      [
        { x: px(best.s + dir * (AP_TURN_RADIUS + 90), dTaxi), z: pz(best.s + dir * (AP_TURN_RADIUS + 90), dTaxi) },
        { x: px(best.s, dTaxi), z: pz(best.s, dTaxi) },
        best.p,
      ],
      { width: AP_LINK_WIDTH, letter: nextLetter() }
    );
  }

  /* --- 3c. płyta: droga obwodowa, wyjazdy do drogi równoległej, wyjazdy ze stanowisk --- */
  addRoute(
    [
      { x: qx(-apronLen / 2 - 70, dLane), z: qz(-apronLen / 2 - 70, dLane) },
      { x: qx(apronLen / 2 + 70, dLane), z: qz(apronLen / 2 + 70, dLane) },
    ],
    { width: AP_LANE_WIDTH, y: AP_Y_TAXI, avoidBuilt: false, letter: nextLetter() }
  );
  for (const sgn of [-1, 1]) {
    const s = sgn * apronLen * 0.42;
    addRoute(
      [
        { x: qx(s, dLane + 8), z: qz(s, dLane + 8) },
        { x: qx(s, dTaxi), z: qz(s, dTaxi) },
        { x: qx(s + sgn * (AP_TURN_RADIUS + 100), dTaxi), z: qz(s + sgn * (AP_TURN_RADIUS + 100), dTaxi) },
      ],
      { width: AP_LINK_WIDTH, avoidBuilt: false, letter: nextLetter() }
    );
  }
  // wyjazd z każdego stanowiska: od nosa samolotu do drogi obwodowej
  for (let i = 0; i < stands; i++) {
    addRoute(
      [
        { x: qx(standS(i), dApron0 + 2), z: qz(standS(i), dApron0 + 2) },
        { x: qx(standS(i), dLane - 2), z: qz(standS(i), dLane - 2) },
      ],
      { width: AP_LINK_WIDTH - 2, avoidBuilt: false }
    );
  }

  /* ---------- 4. płyta postojowa ---------- */
  {
    const dMid = (dApron0 + dApron1) / 2;
    const geo = groundPlane(apronDep, apronLen);
    scaleUV(geo, 1, stands / 4);
    const x1 = qx(-apronLen / 2, dMid);
    const z1 = qz(-apronLen / 2, dMid);
    const x2 = qx(apronLen / 2, dMid);
    const z2 = qz(apronLen / 2, dMid);
    let ry = Math.atan2(x2 - x1, z2 - z1);
    // u tekstury ma rosnąć w stronę TERMINALU (tam jest poprzeczka zatrzymania);
    // lokalny +X płyty to (cos ry, -sin ry) — jeśli celuje w drugą stronę,
    // obracamy płytę o 180° (obrót, nie lustro: cyfry nie wyjdą odbite)
    const dirX = qx(0, 1) - qx(0, 0);
    const dirZ = qz(0, 1) - qz(0, 0);
    if (Math.cos(ry) * dirX - Math.sin(ry) * dirZ < 0) ry += Math.PI;
    const apron = new THREE.Mesh(geo, shared.matApron);
    apron.name = 'pavementApron';
    apron.position.set((x1 + x2) / 2, AP_Y_APRON, (z1 + z2) / 2);
    apron.rotation.y = ry;
    grp.add(apron);
  }

  /* ---------- 5. terminal z rękawami ---------- */
  const dTermFront = dTermMid - termDep / 2;
  // hala główna
  spanBox(
    bBuild,
    unitBox,
    qx(-termLen / 2, dTermMid),
    qz(-termLen / 2, dTermMid),
    qx(termLen / 2, dTermMid),
    qz(termLen / 2, dTermMid),
    termH / 2,
    termDep,
    termH
  );
  // pas przeszklenia od strony płyty i dach
  spanBox(
    bGlass,
    unitBox,
    qx(-termLen / 2, dTermFront - 0.4),
    qz(-termLen / 2, dTermFront - 0.4),
    qx(termLen / 2, dTermFront - 0.4),
    qz(termLen / 2, dTermFront - 0.4),
    termH * 0.62,
    1.6,
    termH * 0.46
  );
  spanBox(
    bGlass,
    unitBox,
    qx(-termLen / 2, dTermMid + termDep / 2 + 0.4),
    qz(-termLen / 2, dTermMid + termDep / 2 + 0.4),
    qx(termLen / 2, dTermMid + termDep / 2 + 0.4),
    qz(termLen / 2, dTermMid + termDep / 2 + 0.4),
    termH * 0.58,
    1.6,
    termH * 0.4
  );
  spanBox(
    bRoof,
    unitBox,
    qx(-termLen / 2 - 3, dTermMid),
    qz(-termLen / 2 - 3, dTermMid),
    qx(termLen / 2 + 3, dTermMid),
    qz(termLen / 2 + 3, dTermMid),
    termH + 1,
    termDep + 6,
    2.2
  );
  // maszynownia na dachu
  spanBox(
    bRoof,
    unitBox,
    qx(-termLen * 0.18, dTermMid + termDep * 0.2),
    qz(-termLen * 0.18, dTermMid + termDep * 0.2),
    qx(termLen * 0.18, dTermMid + termDep * 0.2),
    qz(termLen * 0.18, dTermMid + termDep * 0.2),
    termH + 4,
    termDep * 0.28,
    4
  );

  // zadaszenie przed wejściem (strona miasta)
  const canopyD = dTermMid + termDep / 2 + GAP_ROAD * 0.45;
  spanBox(
    bRoof,
    unitBox,
    qx(-termLen * 0.33, canopyD),
    qz(-termLen * 0.33, canopyD),
    qx(termLen * 0.33, canopyD),
    qz(termLen * 0.33, canopyD),
    8.4,
    GAP_ROAD * 0.9,
    1.2
  );
  for (let i = 0; i <= 5; i++) {
    const s = -termLen * 0.33 + (i * termLen * 0.66) / 5;
    bMetal.add(unitCyl, qx(s, canopyD + GAP_ROAD * 0.3), 4.2, qz(s, canopyD + GAP_ROAD * 0.3), 0, 0.8, 8.4, 0.8);
  }

  // skrzydła terminalu (niższe hale po obu końcach)
  for (const sign of [-1, 1]) {
    const s = sign * (termLen / 2 + termLen * 0.12);
    spanBox(
      bBuild,
      unitBox,
      qx(s - termLen * 0.12, dTermMid - termDep * 0.12),
      qz(s - termLen * 0.12, dTermMid - termDep * 0.12),
      qx(s + termLen * 0.12, dTermMid - termDep * 0.12),
      qz(s + termLen * 0.12, dTermMid - termDep * 0.12),
      termH * 0.33,
      termDep * 0.78,
      termH * 0.66
    );
  }

  /* --- rękawy: od terminalu do stanowisk --- */
  const bridgeCount = Math.min(stands, Math.max(2, Math.round(stands * 0.75)));
  const dNose = dApron1 - 34; // gdzie zatrzymuje się nos samolotu (standS — patrz sekcja 3)
  for (let i = 0; i < bridgeCount; i++) {
    const s0 = standS(i);
    const s1 = s0 + (i % 2 === 0 ? 7 : -7); // lekki wachlarz, jak na prawdziwej płycie
    // rotunda przy terminalu
    bMetal.add(unitCyl, qx(s0, dTermFront), 5.5, qz(s0, dTermFront), 0, 7, 11, 7);
    // tunel
    spanBox(
      bMetal,
      unitBox,
      qx(s0, dTermFront),
      qz(s0, dTermFront),
      qx(s1, dNose + 6),
      qz(s1, dNose + 6),
      9.2,
      4.4,
      3.8
    );
    // kabina na końcu + podpora
    bMetal.add(unitBox, qx(s1, dNose + 5), 8.6, qz(s1, dNose + 5), 0, 6.5, 4.6, 5);
    bMetal.add(unitCyl, qx(s1, dNose + 5), 3.4, qz(s1, dNose + 5), 0, 1.6, 6.8, 1.6);
  }

  /* ---------- 6. hangary ---------- */
  const hangarCount = sizeK > 1.35 ? 3 : 2;
  const hangDep = Math.min(apronDep * 0.8, 95);
  const hangLen = hangDep * 1.15;
  const hangH = 11 + 4 * sizeK; // ściana boczna; łupina dachu dokłada ok. 0,22 * rozpiętość
  for (let i = 0; i < hangarCount; i++) {
    const sgn = i === 2 ? 1 : -1;
    const slot = i === 2 ? 0 : i;
    const s = sgn * (apronLen / 2 + 70 + slot * (hangLen + 45) + hangLen / 2);
    const dMid = dApron0 + hangDep / 2 + 6;
    // hangar odpada, jeśli wyszedłby poza wolny odcinek osi (drugi pas startowy)
    if (!fitsRun(s - hangLen / 2 - 30, s + hangLen / 2 + 30)) continue;
    // ściany
    spanBox(
      bBuild,
      unitBox,
      qx(s - hangLen / 2, dMid),
      qz(s - hangLen / 2, dMid),
      qx(s + hangLen / 2, dMid),
      qz(s + hangLen / 2, dMid),
      hangH / 2,
      hangDep,
      hangH
    );
    // łupina dachu (półwalec wzdłuż osi hangaru)
    const ry = Math.atan2(qx(1, 0) - qx(0, 0), qz(1, 0) - qz(0, 0));
    bRoof.add(unitArch, qx(s, dMid), hangH, qz(s, dMid), ry, hangDep, hangDep * 0.44, hangLen);
    // wrota od strony płyty
    spanBox(
      bMetal,
      unitBox,
      qx(s - hangLen * 0.44, dMid - hangDep / 2 - 0.3),
      qz(s - hangLen * 0.44, dMid - hangDep / 2 - 0.3),
      qx(s + hangLen * 0.44, dMid - hangDep / 2 - 0.3),
      qz(s + hangLen * 0.44, dMid - hangDep / 2 - 0.3),
      hangH * 0.38,
      0.8,
      hangH * 0.76
    );
    // plac przed hangarem
    spanPave(
      bPlain,
      qx(s - hangLen / 2 - 10, dMid - hangDep / 2 - 45),
      qz(s - hangLen / 2 - 10, dMid - hangDep / 2 - 45),
      qx(s + hangLen / 2 + 10, dMid - hangDep / 2 - 45),
      qz(s + hangLen / 2 + 10, dMid - hangDep / 2 - 45),
      AP_Y_PLAIN,
      86,
      0
    );
  }

  /* ---------- 7. wieża kontroli lotów ---------- */
  // wieża staje za końcem płyty — a jak tam nie ma miejsca, to po drugiej stronie
  let towerS = apronLen / 2 + 48;
  if (!fitsRun(towerS - 40, towerS + 50)) towerS = -(apronLen / 2 + 48);
  if (!fitsRun(towerS - 50, towerS + 50)) towerS = apronLen / 2 + 48;
  const towerD = dApron1 + GAP_BRIDGE + termDep * 0.4;
  const towerX = qx(towerS, towerD);
  const towerZ = qz(towerS, towerD);
  const towerH = 30 + 22 * sizeK;
  const cabR = 7 + 2.2 * sizeK;
  // trzon lekko zbieżny (dwa segmenty — jeden walec nie ma zbieżności w klonie)
  //
  // JEDYNY fragment zabudowy, który przeżywa średni dystans: z 15-45 km trzon
  // ma 50-75 m wysokości, czyli 3-5 px na ekranie 1080p/60°, a kabina (9 m),
  // okapy (1,6 m) i maszty (0,6 m średnicy) schodzą poniżej 2 px już przy
  // 4,6 km. Trzon idzie więc do warstwy „mid" batcha budynków i rysuje się
  // tym samym drawcallem, tylko krótszym drawRange.
  bBuild.beginMid();
  bBuild.add(unitCyl, towerX, towerH * 0.3, towerZ, 0, cabR * 1.25, towerH * 0.6, cabR * 1.25);
  bBuild.add(unitCyl, towerX, towerH * 0.78, towerZ, 0, cabR * 0.95, towerH * 0.36, cabR * 0.95);
  bBuild.endMid();
  // przeszklona kabina + okap
  bGlass.add(unitTube, towerX, towerH + 4.5, towerZ, 0, cabR * 2, 9, cabR * 2);
  bRoof.add(unitCyl, towerX, towerH + 9.6, towerZ, 0, cabR * 2.4, 1.6, cabR * 2.4);
  bRoof.add(unitCyl, towerX, towerH - 0.4, towerZ, 0, cabR * 2.3, 1.2, cabR * 2.3);
  // maszty antenowe
  bMetal.add(unitCyl, towerX, towerH + 20, towerZ, 0, 0.6, 20, 0.6);
  bMetal.add(unitCyl, towerX + 4.5, towerH + 13, towerZ + 2.5, 0, 0.4, 7, 0.4);
  bMetal.add(unitCyl, towerX - 4.5, towerH + 13, towerZ - 2.5, 0, 0.4, 7, 0.4);
  // budynek techniczny u podnóża
  bBuild.add(unitBox, qx(towerS + 26, towerD), 4.5, qz(towerS + 26, towerD), 0, 26, 9, 22);

  const antennaTip = new THREE.Mesh(shared.geoLightSphere, shared.matLightRed);
  antennaTip.position.set(towerX, towerH + 31, towerZ);
  antennaTip.scale.setScalar(2.2);
  antennaTip.name = 'towerBeacon';
  grp.add(antennaTip);

  /* ---------- 8. parking i droga dojazdowa ---------- */
  {
    const parkLen = termLen * 0.78;
    spanPave(
      bPlain,
      qx(-parkLen / 2, dParkMid),
      qz(-parkLen / 2, dParkMid),
      qx(parkLen / 2, dParkMid),
      qz(parkLen / 2, dParkMid),
      AP_Y_PLAIN,
      parkDep,
      0
    );
    // droga dojazdowa — dokładnie pod zadaszeniem wejścia; dalej nie może iść,
    // bo zlałaby się w jednej płaszczyźnie z betonem parkingu (migotanie)
    const dRoad = canopyD;
    spanPave(
      bPlain,
      qx(-termLen * 0.62, dRoad),
      qz(-termLen * 0.62, dRoad),
      qx(termLen * 0.62, dRoad),
      qz(termLen * 0.62, dRoad),
      AP_Y_PLAIN,
      11,
      0
    );
  }

  /* ---------- 9. wiatrowskaz ---------- */
  const sockX = px(L * 0.12, -(W / 2 + 70));
  const sockZ = pz(L * 0.12, -(W / 2 + 70));
  bMetal.add(unitCyl, sockX, 7.5, sockZ, 0, 1.2, 15, 1.2);
  const sock = new THREE.Mesh(shared.geoWindsock, shared.matWindsock);
  sock.rotation.z = -Math.PI / 2; // oś stożka wzdłuż lokalnego +X
  sock.position.set(sockX + 7.5, 14.5, sockZ);
  sock.name = 'windsock';
  grp.add(sock);

  /* ---------- 10. ogrodzenie ---------- */
  /* Słupki idą do wspólnego InstancedMesh (świat), a dwa przęsła na każdy bok
   * do scalonego mesha metalu — z powietrza widać linię, z progu pasa płot. */
  const fMinS = sMin + 40;
  const fMaxS = sMax - 40;
  const fMinD = dMin + 40;
  const fMaxD = dMax - 20;
  const corners = [
    [fMinS, fMinD],
    [fMaxS, fMinD],
    [fMaxS, fMaxD],
    [fMinS, fMaxD],
  ];
  const wv = new THREE.Vector3();
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const ax = px(a[0], a[1]);
    const az = pz(a[0], a[1]);
    const bx = px(b[0], b[1]);
    const bz = pz(b[0], b[1]);
    const len = Math.hypot(bx - ax, bz - az);
    // przęsła
    spanBox(bMetal, unitBox, ax, az, bx, bz, AP_FENCE_HEIGHT - 0.25, 0.12, 0.22);
    spanBox(bMetal, unitBox, ax, az, bx, bz, AP_FENCE_HEIGHT * 0.5, 0.12, 0.18);
    // słupki
    const n = Math.max(2, Math.round(len / AP_FENCE_STEP));
    const ry = grp.rotation.y + Math.atan2(bx - ax, bz - az);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      wv.set(ax + (bx - ax) * t, AP_FENCE_HEIGHT / 2, az + (bz - az) * t).applyMatrix4(grp.matrix);
      props.fence.push({
        x: wv.x,
        y: wv.y,
        z: wv.z,
        ry,
        sx: 0.3,
        sy: AP_FENCE_HEIGHT,
        sz: 0.3,
        color: 0x9aa3ad,
      });
    }
  }

  /* ---------- 11. samoloty na stanowiskach i pojazdy obsługi ---------- */
  const pushWorld = (list, s, d, localRy, extra) => {
    wv.set(qx(s, d), 0, qz(s, d)).applyMatrix4(grp.matrix);
    list.push(
      Object.assign({ x: wv.x, y: wv.y + (extra.dy || 0), z: wv.z, ry: grp.rotation.y + localRy }, extra)
    );
  };
  // zwrot „nosem do terminalu" = kierunek rosnącego d (lokalnie i w świecie)
  const noseLocal = Math.atan2(qx(0, 1) - qx(0, 0), qz(0, 1) - qz(0, 0));
  const noseRy = noseLocal + grp.rotation.y;
  const tints = [0xffffff, 0xeef2f6, 0xdfe6ee, 0xf2ece2];
  for (let i = 0; i < stands; i++) {
    if (rng() > 0.68) continue; // część stanowisk pustych — lotnisko ma żyć, nie być pełne
    const s = standS(i);
    wv.set(qx(s, dNose - 18), 0, qz(s, dNose - 18)).applyMatrix4(grp.matrix);
    props.aircraft.push({
      x: wv.x,
      y: wv.y,
      z: wv.z,
      ry: noseRy,
      color: tints[(i + Math.abs(Math.round(ap.x))) & 3],
    });
    // obsługa przy samolocie: ciągnik, taśmociąg, autobus
    pushWorld(props.vehicles, s - 16, dNose - 40, noseLocal, { sx: 2.6, sy: 2.4, sz: 6, dy: 1.2, color: 0xf0c419 });
    pushWorld(props.vehicles, s + 14, dNose - 8, noseLocal, { sx: 2.4, sy: 2.2, sz: 5.4, dy: 1.1, color: 0xdfe3e8 });
    if (i % 2 === 0) {
      pushWorld(props.vehicles, s + 24, dNose - 30, noseLocal + 0.3, {
        sx: 2.8,
        sy: 3,
        sz: 11,
        dy: 1.5,
        color: 0x4a90d9,
      });
    }
  }
  // auta na parkingu — dwa rzędy
  {
    const parkLen = termLen * 0.78;
    const rows = 2;
    const perRow = Math.max(6, Math.round(parkLen / 14));
    const carCols = [0xd7dbe0, 0x2f3b4a, 0xa52f2f, 0x2f6b3a, 0xe8e2d4, 0x3c4b63];
    for (let r = 0; r < rows; r++) {
      const d = dParkMid + (r - 0.5) * parkDep * 0.42;
      for (let k = 0; k < perRow; k++) {
        if (rng() > 0.82) continue;
        const s = -parkLen / 2 + 7 + (k * (parkLen - 14)) / (perRow - 1);
        pushWorld(props.vehicles, s, d, noseLocal, {
          sx: 1.9,
          sy: 1.5,
          sz: 4.4,
          dy: 0.8,
          color: carCols[(k + r * 3) % carCols.length],
        });
      }
    }
  }

  /* ---------- 12. światła (wszystkie pasy w jednym InstancedMesh) ---------- */
  const defs = [];
  /** @param f układ pasa, s/d w jego własnych współrzędnych */
  const add = (f, s, d, y, color, size) => defs.push({ x: rx(f, s, d), z: rz(f, s, d), y, color, size });

  for (const f of frames) {
    const rl = f.r.length;
    const rw = f.r.width;

    // krawędziowe co ~150 m, białe
    // max(1, ...) — przy pasie krótszym niż 150 m dzielilibyśmy przez zero
    // i wszystkie światła krawędziowe wylądowałyby na NaN (niewidoczne instancje).
    const edgeSteps = Math.max(1, Math.floor(rl / 150));
    const edgeD = rw / 2 + 5;
    for (let i = 0; i <= edgeSteps; i++) {
      const s = -rl / 2 + (i * rl) / edgeSteps;
      add(f, s, -edgeD, 1.0, 0xfff4d6, 3.2);
      add(f, s, edgeD, 1.0, 0xfff4d6, 3.2);
    }

    // progi (zielone) i końce pasa (czerwone)
    const across = 8;
    for (let i = 0; i < across; i++) {
      const d = -rw / 2 + (i * rw) / (across - 1);
      add(f, -rl / 2, d, 1.0, 0x2ad46a, 3.0);
      add(f, rl / 2, d, 1.0, 0x2ad46a, 3.0);
      add(f, -rl / 2 - 28, d, 1.0, 0xff3322, 3.0);
      add(f, rl / 2 + 28, d, 1.0, 0xff3322, 3.0);
    }

    // światła podejścia: APPROACH_LIGHT_REACH metrów przed każdym progiem, w osi pasa
    const barRow = Math.max(1, Math.round(APPROACH_LIGHT_ROWS * 0.53)); // poprzeczka ~300 m przed progiem
    for (const sign of [-1, 1]) {
      for (let k = 1; k <= APPROACH_LIGHT_ROWS; k++) {
        const s = sign * (rl / 2 + k * APPROACH_LIGHT_SPACING);
        add(f, s, 0, 1.4, 0xffffff, 3.4);
        if (k === barRow) {
          for (const d of [-45, -22, 22, 45]) add(f, s, d, 1.4, 0xffffff, 3.2);
        }
      }
    }
  }

  // maszty oświetleniowe płyty: słup w metalu, lampa w tym samym meshu świateł
  for (let i = 0; i < 4; i++) {
    const s = -apronLen / 2 + (i * apronLen) / 3;
    const d = dApron1 - 6;
    const mx = qx(s, d);
    const mz = qz(s, d);
    bMetal.add(unitCyl, mx, 13, mz, 0, 1.3, 26, 1.3);
    bMetal.add(unitBox, mx, 26.6, mz, 0, 7, 1.4, 2.2);
    defs.push({ x: mx, z: mz, y: 27.4, color: 0xfff0c0, size: 4.2 });
  }

  /* --- PAPI NIE JEST TUTAJ ---
   * Do wersji z 11.12 stały tu cztery lampy na instancję wspólnego mesha, ze
   * stałym kolorem „2 białe + 2 czerwone". Obok nich approach.js stawiał drugi,
   * tym razem reagujący na kąt podejścia zestaw — gracz na finalnej widział dwa
   * zestawy po dwóch stronach pasa pokazujące RÓŻNE rzeczy.
   * Teraz PAPI jest JEDNO, zbudowane w buildPapi() dla wszystkich progów
   * wszystkich lotnisk i zapalane w updatePapiLights() z realnego kąta.
   * Nie może siedzieć w tym mesh'u, bo kolory w `defs` są wypalane raz.      */

  const lights = new THREE.InstancedMesh(shared.geoLightBox, shared.matLights, defs.length);
  lights.name = 'lights';
  lights.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  defs.forEach((o, i) => {
    dummy.position.set(o.x, o.y, o.z);
    dummy.scale.setScalar(o.size);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
    lights.setColorAt(i, tmpColor.setHex(o.color));
  });
  lights.instanceMatrix.needsUpdate = true;
  if (lights.instanceColor) lights.instanceColor.needsUpdate = true;
  grp.add(lights);

  /* ---------- 13. scalone meshe (jeden drawcall na materiał) ---------- */
  const merged = [
    bPave.build(shared.matTaxiway, 'pavementTaxi'),
    bMark.build(shared.matTaxiMark, 'taxiMarks'),
    bPlain.build(shared.matConcrete, 'pavementPlain'),
    bBuild.build(shared.matBuilding, 'buildings'),
    bGlass.build(shared.matGlass, 'glass'),
    bRoof.build(shared.matRoof, 'roofs'),
    bMetal.build(shared.matMetal, 'metal'),
  ];
  for (const m of merged) if (m) grp.add(m);
  for (const g of scrap) g.dispose();

  /* ---------- 14. słup światła nad celem (domyślnie wyłączony) ---------- */
  const pillarMat = new THREE.MeshBasicMaterial({
    color: ap.color,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const pillar = new THREE.Mesh(shared.geoPillar, pillarMat);
  // lokalnie nad środkiem pasa; środek walca = połowa jego wysokości,
  // żeby podstawa zawsze stała na poziomie lotniska
  pillar.position.set(0, PILLAR_HEIGHT / 2, 0);
  pillar.visible = false;
  pillar.renderOrder = 2;
  pillar.name = 'pillar';
  grp.add(pillar);

  return { group: grp, pillar, windsock: sock };
}

/* ------------------------------------------------------------------ */
/*  4b. PAPI — JEDYNY zestaw świateł ścieżki w grze                    */
/* ------------------------------------------------------------------ */

/**
 * PAPI dla KAŻDEGO progu KAŻDEGO lotniska, w jednym InstancedMesh (obudowy)
 * i jednym obiekcie Points (poświata widoczna z kilkunastu kilometrów).
 *
 * Dlaczego tutaj, a nie w approach.js:
 *   • PAPI to wyposażenie lotniska, dokładnie jak światła krawędziowe pasa —
 *     ma świecić zawsze, także na lotnisku, które nie jest celem lotu;
 *   • grupa approach.js znika po `setVisible(false)` (klawisz I chowa wskaźnik
 *     ILS) — razem z nią znikałyby lampy stojące fizycznie przy pasie;
 *   • approach.js obsługuje tylko JEDEN aktywny próg, więc pozostałe siedem
 *     progów na mapie zostawałoby bez PAPI albo ze świecącym na stałe kłamstwem.
 * Kąt liczymy identycznym wzorem co approach.js (kąt do PROGU, nie do punktu
 * przyziemienia), a progi kątowe pochodzą z jednej tablicy PAPI_ANGLES — dzięki
 * temu lampy na pasie i podgląd PAPI na wskaźniku zawsze pokazują to samo.
 *
 * Położenie: po LEWEJ stronie pasa patrząc z podchodzącego samolotu (ICAO),
 * PAPI_AIM_OFFSET metrów za progiem. Wszystko liczone z `AIRPORTS[]`
 * (runwayWidth, runwayLength, elevation, heading) — zero stałych zależnych
 * od obecnego kształtu mapy.
 *
 * @param {THREE.Texture} glowTex miękka plama (ta sama co chmury/cień)
 */
function buildPapi(shared, glowTex) {
  const units = []; // jeden wpis na PRÓG (4 lampy)
  const pts = [];

  for (const ap of AIRPORTS) {
    const half = ap.runwayLength / 2;
    for (const t of [-1, 1]) {
      // próg t = -1 przelatujemy lecąc kursem pasa, t = +1 kursem + 180
      const course = t < 0 ? ap.heading : ap.heading + 180;
      const dir = headingToVector(course); // kierunek lądowania
      const right = headingToVector(course + 90);
      const p = runwayPoint(ap, t);
      const base = pts.length / 3;

      for (let k = 0; k < 4; k++) {
        // i = 0 najbliżej pasa; minus = w LEWO od kierunku lądowania
        const side = -(ap.runwayWidth / 2 + PAPI_EDGE_OFFSET + k * PAPI_SPACING);
        // zespół nie może wyjść poza pas — AIM_OFFSET przycinamy do połowy długości
        const aim = Math.min(PAPI_AIM_OFFSET, half * 0.6);
        pts.push(
          p.x + dir.x * aim + right.x * side,
          ap.elevation + PAPI_LAMP_HEIGHT,
          p.z + dir.z * aim + right.z * side
        );
      }

      units.push({
        x: p.x,
        y: ap.elevation,
        z: p.z,
        dx: dir.x,
        dz: dir.z,
        rx: right.x,
        rz: right.z,
        base,
        lit: -2, // ile lamp świeci na biało; -1 = zgaszone, -2 = jeszcze nieustawione
      });
    }
  }

  const n = pts.length / 3;
  const positions = new Float32Array(pts);
  const colors = new Float32Array(n * 3);

  /* --- obudowy: jeden InstancedMesh na całą mapę (1 drawcall) --- */
  const mesh = new THREE.InstancedMesh(shared.geoLightBox, shared.matLights, Math.max(1, n));
  mesh.name = 'papi';
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    dummy.position.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(PAPI_BOX_SIZE);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, new THREE.Color(PAPI_COL_OFF));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  /* --- poświata: Points o stałym rozmiarze na ekranie (1 drawcall) ---
   * Odpowiednik sprite'ów z `sizeAttenuation: false`, których używał
   * approach.js, ale w jednym obiekcie zamiast ośmiu na próg. Barwa czarna
   * przy blendingu addytywnym = lampa niewidoczna, więc „zgaszone" nic nie
   * kosztuje i niczego nie rysuje. */
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  glowGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  glowGeo.computeBoundingSphere();
  const glowMat = new THREE.PointsMaterial({
    size: PAPI_GLOW_PX,
    sizeAttenuation: false,
    map: glowTex,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });
  const glow = new THREE.Points(glowGeo, glowMat);
  glow.name = 'papiGlow';
  glow.frustumCulled = false;
  glow.renderOrder = 3;

  const tmp = new THREE.Color();
  const colAttr = glowGeo.attributes.color;

  /**
   * Zapala lampy zgodnie z kątem, pod jakim obserwator widzi próg.
   * @param {number|null} ox obserwator (samolot, a w menu kamera)
   */
  function update(ox, oy, oz) {
    let changed = false;

    for (const u of units) {
      let white = -1; // -1 = poza wiązką / poza zasięgiem

      if (ox !== null) {
        const rx = ox - u.x;
        const rz = oz - u.z;
        const d = -(rx * u.dx + rz * u.dz); // dodatnie PRZED progiem
        if (d > 0 && d < PAPI_RANGE) {
          const lat = rx * u.rx + rz * u.rz;
          if (Math.abs(lat) < d * PAPI_BEAM_TAN) {
            // ten sam wzór co approach.js: kąt z pozycji obserwatora do PROGU
            const angle = (Math.atan2(oy - u.y, d) * 180) / Math.PI;
            white = 0;
            while (white < 4 && angle > PAPI_ANGLES[white]) white++;
          }
        }
      }

      if (u.lit === white) continue;
      u.lit = white;
      changed = true;

      for (let k = 0; k < 4; k++) {
        const i = u.base + k;
        const hex = white < 0 ? PAPI_COL_OFF : k < white ? PAPI_COL_WHITE : PAPI_COL_RED;
        mesh.setColorAt(i, tmp.setHex(hex));
        if (white < 0) {
          colors[i * 3] = 0;
          colors[i * 3 + 1] = 0;
          colors[i * 3 + 2] = 0;
        } else {
          colors[i * 3] = tmp.r;
          colors[i * 3 + 1] = tmp.g;
          colors[i * 3 + 2] = tmp.b;
        }
      }
    }

    if (changed) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      colAttr.needsUpdate = true;
    }
  }

  return { mesh, glow, units, update };
}

/* ------------------------------------------------------------------ */
/*  5. CHMURY                                                          */
/* ------------------------------------------------------------------ */

/** @param {THREE.Texture} tex miękka plama, współdzielona z PAPI i cieniem */
function buildClouds(tex) {
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, CLOUD_COUNT);
  mesh.name = 'clouds';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  const rng = makeRng(0xc10d5);
  const data = [];
  const half = WORLD_SIZE / 2;
  for (let i = 0; i < CLOUD_COUNT; i++) {
    const w = 700 + rng() * 2000;
    const cx = (rng() * 2 - 1) * half;
    // rozkład spłaszczony ku dołowi: gęste dolne piętro + rzadkie wysokie kłęby,
    // dzięki czemu „wyjście nad chmury" zdarza się w typowym locie
    const cy = CLOUD_MIN_Y + Math.pow(rng(), CLOUD_LOW_BIAS) * (CLOUD_MAX_Y - CLOUD_MIN_Y);
    const cz = (rng() * 2 - 1) * half;
    // Podniesienie ponad teren: CLOUD_MIN_Y jest liczone od poziomu morza,
    // a na mapie z górami wyższymi niż 900 m chmura wylosowana nisko tkwiłaby
    // w zboczu. Chmury dryfują wzdłuż +X i zawijają się przez całą mapę, więc
    // bierzemy maksimum terenu na CAŁYM pasie o tym z (co 2 km) — inaczej
    // gwarancja prześwitu przestawałaby obowiązywać po kilku minutach lotu.
    let ridge = -Infinity;
    for (let sx = -half; sx <= half; sx += 2000) {
      const h = terrainHeightMesh(sx, cz);
      if (h > ridge) ridge = h;
    }
    data.push({
      x: cx,
      y: Math.max(cy, ridge + CLOUD_MIN_CLEARANCE),
      z: cz,
      w,
      h: w * (0.26 + rng() * 0.16),
      // wysokość „placka" oglądanego z góry — chmura ma wtedy wyglądać na okrągłą
      top: w * (0.62 + rng() * 0.22),
      speed: 0.6 + rng() * 0.9,
    });
  }
  return { mesh, data };
}

/* ------------------------------------------------------------------ */
/*  6. ROŚLINNOŚĆ I OBIEKTY REFERENCYJNE                               */
/* ------------------------------------------------------------------ */

/**
 * Maska lasu — 0 na polach, 1 w środku kompleksu leśnego.
 * Dwie oktawy: duże „wyspy" (5,4 km) + poszarpanie brzegów (1,5 km).
 * Dzięki temu drzewa stoją w skupiskach, a nie w równej kratce po całej mapie.
 */
function forestMask(x, z) {
  const a = valueNoise(x / 5400 + 11.3, z / 5400 - 4.1);
  const b = valueNoise(x / 1500 - 2.7, z / 1500 + 8.9);
  return smoothstep(0.44, 0.63, a * 0.72 + b * 0.28);
}

/** Czy punkt leży w kole wokół lotniska (używane tylko dla masztów). */
function nearAirport(x, z, factor) {
  for (const ap of AIRPORTS) {
    if (Math.hypot(x - ap.x, z - ap.z) < ap.flatRadius * factor) return true;
  }
  return false;
}

/**
 * Lotniska w układzie „wzdłuż pasa / w poprzek pasa".
 * Wektor kursu = (sin h, -cos h), wektor w prawo = (cos h, sin h).
 * Liczone raz przy ładowaniu modułu — w pętli zostaje samo mnożenie.
 */
const RUNWAY_AXES = AIRPORTS.map((ap) => {
  const r = THREE.MathUtils.degToRad(ap.heading);
  return {
    x: ap.x,
    z: ap.z,
    fx: Math.sin(r),
    fz: -Math.cos(r),
    rx: Math.cos(r),
    rz: Math.sin(r),
    half: ap.runwayLength / 2,
  };
});

/** Czy punkt leży w korytarzu pasa startowego któregoś z lotnisk. */
function inRunwayZone(x, z, zone) {
  for (const ap of RUNWAY_AXES) {
    const dx = x - ap.x;
    const dz = z - ap.z;
    const across = dx * ap.rx + dz * ap.rz;
    if (across > zone.side || across < -zone.side) continue;
    const along = dx * ap.fx + dz * ap.fz;
    if (along < ap.half + zone.end && along > -(ap.half + zone.end)) return true;
  }
  return false;
}

/** Czy wysokość nadaje się pod roślinność (woda / plaża / granica lasu). */
function vegetationHeightMask(h) {
  if (h < SCATTER_MIN_H || h > SCATTER_MAX_H) return 0;
  return (
    smoothstep(SCATTER_MIN_H, SCATTER_MIN_H + 12, h) *
    (1 - smoothstep(TREELINE_FADE, SCATTER_MAX_H, h))
  );
}

/**
 * POLE ROZSIEWU — strumieniowanie instancji wokół kamery.
 *
 * Decyzja projektowa (było do wyboru: kafle jako osobne meshe albo jedna pula):
 * jedna pula instancji na całe pole, podzielona na sloty kafli, adresowana
 * toroidalnie: slot = (cx mod grid, cz mod grid). Zalety w porównaniu
 * z osobnym InstancedMesh na kafel:
 *   - stała liczba drawcalli (1 na pole) i stałe zużycie pamięci,
 *   - zero tworzenia/niszczenia obiektów w pętli gry (brak pracy dla GC),
 *   - przesunięcie kamery o jeden kafel unieważnia tylko brzegowy rząd kafli,
 *     a nie całe pole; przeliczamy je po FIELD_BUDGET kafli na klatkę.
 * Koszt: sloty w rzadkich kaflach (pola, woda) zostają puste — zapisujemy
 * w nich macierz zerową, czyli zdegenerowany trójkąt, który nie daje pikseli.
 *
 * @param {object} o
 * @param {THREE.InstancedMesh} o.mesh  pula instancji (count = grid² * per)
 * @param {number} o.cell   bok kafla [m]
 * @param {number} o.grid   ile kafli na bok (nieparzyste)
 * @param {number} o.per    ile slotów na kafel
 * @param {number} o.seed   ziarno RNG — ten sam kafel zawsze wygląda tak samo
 * @param {(d: THREE.Object3D, x: number, z: number, rng: () => number) => boolean} o.spawn
 *        wypełnia `d` i zwraca true, jeśli instancja ma powstać.
 *
 * ⚠ ZAWARTOŚĆ KAFLA ZALEŻY WYŁĄCZNIE OD (cx, cz) — nigdy od jego położenia
 * względem kamery. To warunek poprawności pola toroidalnego, nie kosmetyka:
 * kafel wchodzi do pola zawsze od KRAWĘDZI, jest wypełniany RAZ i nie jest
 * przeliczany, kiedy dryfuje do środka. Wcześniej `fillCell` dostawał tu wagę
 * wygaszania krawędziowego, więc każdy nowy kafel zapamiętywał na stałe
 * gęstość z chwili wejścia — bliską zeru — i mapa pustoszała w miarę lotu.
 * Zmierzone: po 200 klatkach lotu w polu zostawało 0-13 % drzew, 8 % głazów
 * i 23-50 % zabudowy w stosunku do tego samego miejsca zbudowanego od zera.
 * Wygaszanie krawędziowe robi teraz shader (patrz applyFieldEdgeFade).
 */
function createScatterField({ mesh, cell, grid, per, seed, spawn }) {
  const slots = grid * grid;
  const r = (grid - 1) / 2;
  const tries = Math.round(per * SPAWN_TRIES);
  const UNSET = 0x7fffffff;

  const cellX = new Int32Array(slots).fill(UNSET);
  const cellZ = new Int32Array(slots).fill(UNSET);

  // kolejność odświeżania kafli: od środka pola na zewnątrz
  const order = [];
  for (let dx = -r; dx <= r; dx++) {
    for (let dz = -r; dz <= r; dz++) {
      order.push({ dx, dz, d2: dx * dx + dz * dz });
    }
  }
  order.sort((a, b) => a.d2 - b.d2);

  const dummy = new THREE.Object3D();
  // „pusty slot" = zerowa skala, czyli zdegenerowany trójkąt bez pikseli.
  // Ustawiamy go od razu wszędzie, żeby przed pierwszym update() w buforze
  // nie siedziały same zera (macierz z w = 0 potrafi dać śmieci w clip space).
  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, zeroMatrix);
  mesh.instanceMatrix.needsUpdate = true;

  let centerX = UNSET;
  let centerZ = UNSET;
  let queue = 0; // pozycja w `order` — ile kafli już sprawdziliśmy po przesunięciu

  function fillCell(cx, cz) {
    const slot = mod(cx, grid) * grid + mod(cz, grid);
    const base = slot * per;
    const rng = makeRng(seed ^ (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)));
    const ox = cx * cell;
    const oz = cz * cell;

    let n = 0;
    for (let k = 0; k < tries && n < per; k++) {
      const x = ox + (rng() - 0.5) * cell;
      const z = oz + (rng() - 0.5) * cell;
      if (spawn(dummy, x, z, rng)) {
        dummy.updateMatrix();
        mesh.setMatrixAt(base + n, dummy.matrix);
        n++;
      }
    }
    for (let k = n; k < per; k++) mesh.setMatrixAt(base + k, zeroMatrix);

    cellX[slot] = cx;
    cellZ[slot] = cz;

    // wysyłamy na GPU tylko zmieniony fragment bufora (16 floatów na instancję)
    const attr = mesh.instanceMatrix;
    if (attr.updateRanges && attr.updateRanges.length > 48) {
      // za dużo rozłącznych zakresów — taniej przesłać całość
      attr.clearUpdateRanges();
    } else if (typeof attr.addUpdateRange === 'function') {
      attr.addUpdateRange(base * 16, per * 16);
    }
    attr.needsUpdate = true;
  }

  /** @param {number} camX @param {number} camZ */
  function update(camX, camZ) {
    const cx0 = Math.round(camX / cell);
    const cz0 = Math.round(camZ / cell);

    let budget = FIELD_BUDGET;
    if (cx0 !== centerX || cz0 !== centerZ) {
      const jump = Math.max(Math.abs(cx0 - centerX), Math.abs(cz0 - centerZ));
      centerX = cx0;
      centerZ = cz0;
      queue = 0;
      /**
       * SKOK POZYCJI (start lotu, zmiana lotniska) — pole budujemy od razu
       * w całości, bo doczytywanie po FIELD_BUDGET kafli na klatkę widać jako
       * wyrastanie lasu spod ziemi.
       *
       * Próg to JEDEN kafel, nie całe pole. Najmniejszy kafel ma bok 600 m,
       * a lot ciągły pokonuje w klatce kilka metrów — przeskok o dwa kafle
       * nie może więc pochodzić z lotu, tylko z teleportacji. Poprzedni próg
       * (`jump > grid`) przepuszczał skoki rzędu kilkunastu kilometrów —
       * czyli typową odległość między lotniskami: po zmianie lotniska
       * przepadało do 45 z 81 kafli i wracały przez ok. 40 klatek.
       */
      if (jump > 1) budget = slots;
    }

    let done = 0;
    while (queue < order.length && done < budget) {
      const o = order[queue++];
      const cx = centerX + o.dx;
      const cz = centerZ + o.dz;
      const slot = mod(cx, grid) * grid + mod(cz, grid);
      if (cellX[slot] === cx && cellZ[slot] === cz) continue; // kafel już aktualny
      fillCell(cx, cz);
      done++;
    }
  }

  return { update };
}

/**
 * WYGASZANIE GĘSTOŚCI PRZY KRAWĘDZI POLA — ROBIONE PRZY RYSOWANIU.
 *
 * Pole jest kwadratem kafli, więc bez wygaszania las kończyłby się prostą
 * krawędzią jadącą razem z kamerą (dla drzew 2,7 km, gdzie mgła wygasza
 * dopiero 1 % kontrastu — czyli krawędź doskonale widoczną).
 *
 * Wygaszania NIE WOLNO zapisać w kaflu: kafel wchodzi do pola od krawędzi
 * i nigdy nie jest przeliczany, więc zapamiętałby na stałe gęstość bliską
 * zeru (patrz komentarz przy createScatterField). Robi je więc shader —
 * co klatkę, z aktualnej odległości instancji od kamery:
 *
 *   waga = 1 - smoothstep(0.55 R, R, odległość)   (ten sam profil co dawniej)
 *   instancja ma stały klucz w [0,1) i znika, gdy klucz > waga
 *
 * Klucz pochodzi z numeru slotu (ciąg złotego podziału — równomierny, więc
 * w każdym kaflu zostaje dokładnie ułamek `waga` instancji). Sloty kafla są
 * wypełniane w kolejności losowania pozycji, czyli losowo względem geografii,
 * więc wybór „kluczy poniżej progu" to nieobciążony podzbiór losowy.
 * Instancja wygaszona dostaje zerowy rozmiar, czyli zdegenerowany trójkąt —
 * dokładnie to samo, co robił pusty slot.
 *
 * Koszt: kilka instrukcji na wierzchołek, zero drawcalli, zero pracy CPU,
 * zero dodatkowych atrybutów i bajtów pamięci.
 *
 * `gl_InstanceID` jest dostępne bez zastrzeżeń — three r171 kompiluje
 * wszystkie wbudowane materiały jako `#version 300 es`.
 * Kod GLSL musi być czystym ASCII (uzasadnienie przy buildSky).
 *
 * @param {THREE.Material} material materiał puli instancji
 * @param {number} radius promień pola [m] = grid * cell / 2
 */
function applyFieldEdgeFade(material, radius) {
  const uFieldFade = { value: new THREE.Vector2(radius * 0.55, radius) };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFieldFade = uFieldFade;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uFieldFade;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          // instanceMatrix[3] is the instance origin in local space
          vec3 fieldOrigin = ( modelMatrix * instanceMatrix[ 3 ] ).xyz;
          float fieldDist = length( fieldOrigin.xz - cameraPosition.xz );
          float fieldWeight = 1.0 - smoothstep( uFieldFade.x, uFieldFade.y, fieldDist );
          // stable per-slot key, golden ratio sequence (never exactly 0.0)
          float fieldKey = fract( ( float( gl_InstanceID ) + 0.5 ) * 0.6180339887 );
          transformed *= step( fieldKey, fieldWeight );
        #endif
        `
      );
  };
  // wszystkie pola wstrzykują identyczny kod i różnią się wyłącznie uniformem,
  // więc jeden klucz cache wystarczy: nie mnożymy skompilowanych programów,
  // a jednocześnie nie zderzamy się z materiałami bez wygaszania (klucz '')
  material.customProgramCacheKey = () => 'fieldEdgeFade';
}

/**
 * Buduje wszystkie pola rozsiewu: lasy iglaste i liściaste, zagajniki,
 * głazy oraz obiekty o znanej wielkości (zabudowania, maszty).
 * Te ostatnie są najtańszym sposobem na pokazanie skali — człowiek ocenia
 * wysokość, porównując to, co widzi, z przedmiotami o znanym rozmiarze.
 */
function buildVegetation() {
  const meshes = [];
  const fields = [];

  const addField = (mesh, cfg, seed, spawn) => {
    mesh.frustumCulled = false; // instancje żyją wokół kamery, bounding sphere i tak by nie ciął
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // promień pola = połowa jego boku; stąd zasięgi podane przy FIELD_*
    applyFieldEdgeFade(mesh.material, (cfg.grid * cfg.cell) / 2);
    meshes.push(mesh);
    fields.push(createScatterField({ mesh, cell: cfg.cell, grid: cfg.grid, per: cfg.per, seed, spawn }));
  };

  const capacity = (cfg) => cfg.grid * cfg.grid * cfg.per;

  /* --- drzewa iglaste: stożek bez denka (5 trójkątów) --- */
  // realna sosna/świerk: 18-34 m wysokości, korona 5-10 m średnicy
  const coneGeo = new THREE.ConeGeometry(1, 1, 5, 1, true);
  coneGeo.translate(0, 0.5, 0); // podstawa w y = 0
  const conifer = new THREE.InstancedMesh(
    coneGeo,
    new THREE.MeshLambertMaterial({ color: 0x2b4524, flatShading: true }),
    capacity(FIELD_CONIFER)
  );
  conifer.name = 'trees'; // UWAGA: nazwa jest kontraktem dla weather.js
  addField(conifer, FIELD_CONIFER, 0x7bee5, (d, x, z, rng) => {
    const mask = forestMask(x, z);
    if (mask <= 0.02 || rng() > mask) return false;
    if (inRunwayZone(x, z, CLEAR_TREE)) return false;
    const h = terrainHeightMesh(x, z);
    const hm = vegetationHeightMask(h);
    // iglaste wypierają liściaste wraz z wysokością
    if (hm <= 0 || rng() > hm * (0.35 + 0.65 * smoothstep(150, 520, h))) return false;
    const height = 18 + rng() * 16;
    const radius = 2.4 + rng() * 2.2;
    d.position.set(x, h - 0.5, z);
    d.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
    d.scale.set(radius, height, radius);
    return true;
  });

  /* --- drzewa liściaste: ośmiościan jako korona (8 trójkątów) --- */
  const ballGeo = new THREE.OctahedronGeometry(1, 0);
  ballGeo.scale(1, 0.85, 1);
  ballGeo.translate(0, 0.85, 0); // dolny wierzchołek tuż nad ziemią
  const broadleaf = new THREE.InstancedMesh(
    ballGeo,
    new THREE.MeshLambertMaterial({ color: 0x3f6b32, flatShading: true }),
    capacity(FIELD_BROADLEAF)
  );
  broadleaf.name = 'treesBroadleaf';
  addField(broadleaf, FIELD_BROADLEAF, 0x51eaf, (d, x, z, rng) => {
    // stała składowa 0.07 to pojedyncze drzewa na miedzach i przy drogach —
    // dzięki niej także nad otwartym polem oko ma do czego przyłożyć skalę
    // (ok. 35 drzew/km², czyli jedno co ~170 m)
    const mask = Math.max(forestMask(x, z), 0.07);
    if (mask <= 0.02 || rng() > mask) return false;
    if (inRunwayZone(x, z, CLEAR_TREE)) return false;
    const h = terrainHeightMesh(x, z);
    const hm = vegetationHeightMask(h);
    if (hm <= 0 || rng() > hm * (1 - 0.8 * smoothstep(200, 600, h))) return false;
    const height = 14 + rng() * 11; // 14-25 m
    const radius = 4 + rng() * 5; // korona 8-18 m średnicy
    d.position.set(x, h - 0.5, z);
    d.rotation.set(0, rng() * Math.PI * 2, 0);
    d.scale.set(radius, height / 1.7, radius);
    return true;
  });

  /* --- zagajniki i krzewy: tylko tuż pod samolotem, dla startu i lądowania --- */
  const bushGeo = new THREE.TetrahedronGeometry(1, 0);
  bushGeo.translate(0, 0.6, 0);
  const bushes = new THREE.InstancedMesh(
    bushGeo,
    new THREE.MeshLambertMaterial({ color: 0x4c6b36, flatShading: true }),
    capacity(FIELD_BUSH)
  );
  bushes.name = 'bushes';
  addField(bushes, FIELD_BUSH, 0xb0527, (d, x, z, rng) => {
    // krzewy rosną i w lesie, i na miedzach — stąd stała składowa
    const mask = 0.22 + forestMask(x, z) * 0.5;
    if (rng() > mask) return false;
    if (inRunwayZone(x, z, CLEAR_BUSH)) return false;
    const h = terrainHeightMesh(x, z);
    if (vegetationHeightMask(h) <= 0) return false;
    const s = 1.6 + rng() * 2.6; // krzak 2-5 m szerokości, 1-4 m wysokości
    d.position.set(x, h - 0.3, z);
    d.rotation.set(0, rng() * Math.PI * 2, 0);
    d.scale.set(s, s * (0.5 + rng() * 0.4), s);
    return true;
  });

  /* --- głazy: wysoko i tam, gdzie kończy się las --- */
  const rockGeo = new THREE.TetrahedronGeometry(1, 0);
  rockGeo.translate(0, 0.45, 0);
  const rocks = new THREE.InstancedMesh(
    rockGeo,
    new THREE.MeshLambertMaterial({ color: 0x5c5a55, flatShading: true }),
    capacity(FIELD_ROCK)
  );
  rocks.name = 'rocks';
  addField(rocks, FIELD_ROCK, 0x3c0a1, (d, x, z, rng) => {
    if (inRunwayZone(x, z, CLEAR_ROCK)) return false;
    const h = terrainHeightMesh(x, z);
    if (h < SCATTER_MIN_H) return false;
    // im wyżej, tym więcej skał; na nizinach pojedyncze głazy
    if (rng() > 0.12 + 0.88 * smoothstep(500, 1400, h)) return false;
    const s = 4 + rng() * 9; // głaz 6-20 m szerokości i do 13 m wysokości — nie wieżowiec
    d.position.set(x, h - 1, z);
    d.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
    d.scale.set(s * 1.3, s, s * 1.3);
    return true;
  });

  /* --- zabudowania: pudełka o znanym rozmiarze (dom/stodoła) --- */
  const farmGeo = new THREE.BoxGeometry(1, 1, 1);
  farmGeo.translate(0, 0.5, 0);
  const farms = new THREE.InstancedMesh(
    farmGeo,
    new THREE.MeshLambertMaterial({ color: 0xd6cdba, flatShading: true }),
    capacity(FIELD_FARM)
  );
  farms.name = 'farms';
  addField(farms, FIELD_FARM, 0xfa12b, (d, x, z, rng) => {
    if (inRunwayZone(x, z, CLEAR_FARM) || nearAirport(x, z, 0.8)) return false;
    // zabudowa trzyma się otwartego terenu, nie środka lasu
    if (rng() > 1 - forestMask(x, z) * 0.85) return false;
    const h = terrainHeightMesh(x, z);
    if (h < 8 || h > 700) return false;
    d.position.set(x, h, z);
    d.rotation.set(0, rng() * Math.PI * 2, 0);
    d.scale.set(10 + rng() * 16, 5 + rng() * 5, 8 + rng() * 10); // 10-26 m x 5-10 m x 8-18 m
    return true;
  });

  /* --- maszty: pionowy wzorzec wysokości widoczny z kilku kilometrów --- */
  const mastGeo = new THREE.CylinderGeometry(1, 1, 1, 4, 1, true);
  mastGeo.translate(0, 0.5, 0);
  const masts = new THREE.InstancedMesh(
    mastGeo,
    new THREE.MeshLambertMaterial({ color: 0x9aa3ad, flatShading: true }),
    capacity(FIELD_MAST)
  );
  masts.name = 'masts';
  addField(masts, FIELD_MAST, 0x2ba57, (d, x, z, rng) => {
    // maszt nie stoi w każdym możliwym miejscu — rzadkość jest cechą obiektu,
    // nie wygaszania krawędziowego (to robi teraz shader)
    if (rng() > 0.75) return false;
    if (nearAirport(x, z, AP_CLEAR_MAST)) return false;
    const h = terrainHeightMesh(x, z);
    if (h < 40) return false;
    d.position.set(x, h, z);
    d.rotation.set(0, rng() * Math.PI * 2, 0);
    const height = 45 + rng() * 35; // 45-80 m — tyle, ile maszt radiowy
    d.scale.set(1.1, height, 1.1);
    return true;
  });

  /** Przelicza kafle wokół kamery. Wołane raz na klatkę z world.update. */
  function update(camX, camZ) {
    for (const f of fields) f.update(camX, camZ);
  }

  return { meshes, update };
}

/* ------------------------------------------------------------------ */
/*  7. ŚWIAT                                                           */
/* ------------------------------------------------------------------ */

/**
 * @param {THREE.Scene} scene
 * @param {{ quality?: 'high' | 'low' }} [options]
 *        'low' = tryb oszczędny (telefon): mniej oktaw fali na wodzie.
 *        Pominięcie argumentu zachowuje dotychczasowe wywołanie createWorld(scene).
 */
export function createWorld(scene, options) {
  const lowQuality = !!options && options.quality === 'low';
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  const horizon = new THREE.Color(SKY_HORIZON);
  scene.background = horizon.clone();
  scene.fog = new THREE.FogExp2(horizon.getHex(), FOG_DENSITY);

  /* --- niebo --- */
  const skyDome = buildSky();
  root.add(skyDome);

  /* --- oświetlenie (bez cieni) --- */
  const hemiLight = new THREE.HemisphereLight(0xbcd6ea, 0x3c4a33, 0.85);
  root.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff0d8, 1.35);
  sunLight.position.set(0.42, 0.82, 0.38).normalize().multiplyScalar(20000);
  sunLight.castShadow = false;
  root.add(sunLight);
  root.add(sunLight.target);

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.18);
  root.add(ambientLight);

  /* --- teren, pierścień horyzontu i woda --- */
  const built = buildTerrain();
  const terrain = built.mesh;
  root.add(terrain);

  const horizonSkirt = buildHorizonSkirt(built.heights, built.n);
  root.add(horizonSkirt);

  const seaDepthTex = makeSeaDepthTexture(built.heights, built.n);
  const waterBuilt = buildWater(seaDepthTex, built.n, lowQuality);
  const water = waterBuilt.mesh;
  const waterUniforms = waterBuilt.uniforms;
  root.add(water);

  /* --- miękka plama: chmury, poświata PAPI i cień samolotu (jedna tekstura) --- */
  const softTex = makeCloudTexture();

  /* --- współdzielone geometrie i materiały lotnisk ---
   * JEDEN komplet na całą mapę. Nawierzchnie pasów dochodzą do tego po jednym
   * materiale na UNIKALNĄ parę numerów progów (patrz runwayMaterial), czyli
   * 8 zamiast 10 — i tyle samo tekstur. */
  const shared = {
    /* Materiały nawierzchni pasów, po jednym na komplet numerów progów.
     * BRAK TEJ LINII WYWRACAŁ CAŁĄ GRĘ (wydanie v1.0.0): runwayMaterial()
     * czyta `shared.runwayMats.get(...)` już przy pierwszym lotnisku, więc
     * createWorld rzucał wyjątkiem, zanim menu zdążyło się wypełnić.
     * `vite build` tego nie wykryje — kod musi się WYKONAĆ. */
    runwayMats: new Map(),
    geoLightBox: new THREE.BoxGeometry(1, 1, 1),
    geoLightSphere: new THREE.SphereGeometry(1, 6, 4),
    geoWindsock: new THREE.ConeGeometry(3.2, 13, 8, 1, true),
    // słup nad celem ma sięgać ponad górne piętro chmur, inaczej znika w ławicy
    geoPillar: new THREE.CylinderGeometry(400, 400, PILLAR_HEIGHT, 24, 1, true),
    matSkirt: new THREE.MeshLambertMaterial({ color: 0x3f5533 }),
    matConcrete: new THREE.MeshLambertMaterial({ color: 0x55595d }),
    matTaxiway: new THREE.MeshLambertMaterial({ map: makeTaxiwayTexture() }),
    // jeden atlas na malowanie dróg kołowania I na znaki — wspólny materiał
    // znaczy: malowanie lotniska to +1 drawcall, a znaki z całej mapy +1
    matTaxiMark: new THREE.MeshLambertMaterial({ map: makeTaxiMarkTexture() }),
    matApron: new THREE.MeshLambertMaterial({ map: makeApronTexture() }),
    matBuilding: new THREE.MeshLambertMaterial({ color: 0xc9ced6, flatShading: true }),
    matRoof: new THREE.MeshLambertMaterial({ color: 0x7b838d, flatShading: true }),
    matGlass: new THREE.MeshLambertMaterial({ color: 0x16263a, emissive: 0x0d1a2b }),
    matMetal: new THREE.MeshLambertMaterial({ color: 0x9aa3ad }),
    matFence: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    matVehicle: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
    matParked: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
    matWindsock: new THREE.MeshLambertMaterial({
      color: 0xff7a1a,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
    matLights: new THREE.MeshBasicMaterial({ toneMapped: false }),
    matLightRed: new THREE.MeshBasicMaterial({ color: 0xff2200, toneMapped: false }),
  };

  /* --- lotniska ---
   * Drobiazgi (słupki ogrodzenia, pojazdy, zaparkowane samoloty) zbierają się
   * ze WSZYSTKICH lotnisk do wspólnych list i trafiają na końcu do trzech
   * InstancedMesh — 3 drawcalle na całą mapę zamiast 3 na lotnisko. */
  const pillars = new Map();
  const windsocks = []; // podręczna lista — żeby nie szukać po nazwie co klatkę
  const apProps = { fence: [], vehicles: [], aircraft: [], taxiLights: [], taxiSigns: [] };
  /* Opis LOD każdego portu. `props` to zakresy instancji we WSPÓLNYCH pulach —
   * każde lotnisko dokłada swoje drobiazgi jednym ciągiem, więc wystarczy
   * zapamiętać indeks początkowy i długość. */
  const lodAirports = [];
  for (const ap of AIRPORTS) {
    const from = {};
    for (const key of LOD_PROP_KEYS) from[key] = apProps[key].length;
    const built = buildAirport(ap, shared, apProps);
    root.add(built.group);
    pillars.set(ap.id, built.pillar);
    windsocks.push({ mesh: built.windsock, phase: ap.x * 0.0001 });

    const propRanges = {};
    for (const key of LOD_PROP_KEYS) propRanges[key] = [from[key], apProps[key].length - from[key]];
    const buckets = airportLodBuckets(built.group);
    lodAirports.push({
      x: ap.x,
      y: ap.elevation,
      z: ap.z,
      near: buckets.near,
      mid: buckets.mid,
      ranged: buckets.ranged,
      props: propRanges,
      level: -1, // -1 = jeszcze nie ustawiony, pierwszy przelicznik wymusi zapis
    });
  }
  const airportProps = buildAirportProps(apProps, shared);
  for (const mesh of airportProps.meshes) root.add(mesh);

  /* --- PAPI: jeden zestaw na próg, wspólny dla wszystkich lotnisk --- */
  const papi = buildPapi(shared, softTex);
  root.add(papi.mesh);
  root.add(papi.glow);

  /* --- chmury --- */
  const clouds = buildClouds(softTex);
  root.add(clouds.mesh);

  /* --- roślinność i obiekty referencyjne (strumieniowane wokół kamery) --- */
  const vegetation = buildVegetation();
  for (const m of vegetation.meshes) root.add(m);

  /* --- cień samolotu ---
   * Pełnoprawne cienie (shadow map) odrzucone świadomie — uzasadnienie
   * liczbowe w docs/poprawa-grafiki.md. Tutaj tanie ulepszenie: zamiast
   * twardego krążka używamy miękkiej plamy, czyli alfy z tekstury chmur
   * (ta sama, już wczytana — zero dodatkowej pamięci). Cień realnego
   * samolotu nigdy nie ma ostrej krawędzi, bo słońce ma 0,5° średnicy. */
  const shadowGeo = new THREE.CircleGeometry(1, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b1208,
    alphaMap: softTex,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  });
  const aircraftShadow = new THREE.Mesh(shadowGeo, shadowMat);
  aircraftShadow.name = 'aircraftShadow';
  aircraftShadow.renderOrder = 2;
  aircraftShadow.visible = false;
  root.add(aircraftShadow);

  /* ---------------- stan i narzędzia pętli ---------------- */

  const cloudDummy = new THREE.Object3D();
  // kolejność YXZ: najpierw obrót w poziomie (yaw), potem dokręcenie w pionie (pitch)
  cloudDummy.rotation.order = 'YXZ';
  const halfWorld = WORLD_SIZE / 2;
  let destinationId = null;

  function setDestination(id) {
    destinationId = id ?? null;
    for (const [apId, pillar] of pillars) {
      pillar.visible = apId === destinationId;
    }
  }

  /* ---------------- LOD lotnisk ----------------
   *
   * Żadnej budowy ani zwalniania geometrii w locie: wszystko stoi w scenie od
   * startu, a poziom szczegółowości to wyłącznie `visible`, `setDrawRange`
   * i wyzerowana skala instancji. Liczba obiektów w scenie jest stała.
   *
   * Lotnisko startowe i docelowe NIE mają żadnej taryfy ulgowej — i nie
   * potrzebują jej, bo gracz startuje z jednego i ląduje na drugim, więc przy
   * obu i tak jest bliżej niż 15 km. Jedyny wyjątek od reguły odległości to
   * słup światła nad celem (`pillar`), który z definicji ma być widoczny
   * z drugiego końca mapy — dlatego LOD go w ogóle nie dotyka.
   */

  let lodTimer = LOD_INTERVAL; // pierwsze update() przelicza od razu

  /**
   * Wspólne pule instancji (ogrodzenie, pojazdy, samoloty, światła i znaki dróg
   * kołowania) są jedną siatką na CAŁĄ mapę, więc `visible` nie rozdziela ich
   * per lotnisko. Zerujemy skalę instancji dalekiego portu zamiast kombinować
   * z `setDrawRange`, bo:
   *   • drawRange na InstancedMesh nie wycina instancji, tylko indeksy
   *     geometrii — kroi każdy egzemplarz tak samo. Liczbą instancji (`count`)
   *     da się obciąć wyłącznie KOŃCÓWKĘ bufora, a widoczne porty są dowolnym
   *     podzbiorem, nie prefiksem;
   *   • rozbicie puli na siedem zakresów to siedem InstancedMesh, czyli te
   *     +5 drawcalli na lotnisko, których cała ta pula miała uniknąć;
   *   • zerowa skala daje trójkąty o zerowym polu — odpadają przed
   *     rasteryzacją, a to one kosztują przy 764 słupkach rozsianych po ekranie.
   * Zapis idzie tylko w zakres danego lotniska (addUpdateRange), więc na GPU
   * jedzie kilka kB, nie cały bufor — i tylko w klatce zmiany poziomu.
   */
  function setPropsVisible(ranges, on) {
    for (const key of LOD_PROP_KEYS) {
      const mesh = airportProps.byKey[key];
      const range = ranges[key];
      if (!mesh || !range || !range[1]) continue;
      const from = range[0] * 16;
      const len = range[1] * 16;
      const arr = mesh.instanceMatrix.array;
      if (on) {
        arr.set(mesh.userData.lodBase.subarray(from, from + len), from);
      } else {
        // zerujemy obrót i skalę, zostawiamy przesunięcie (elementy 12..14)
        // i jedynkę w [15] — instancja kurczy się do punktu w swoim miejscu,
        // a nie do zdegenerowanej macierzy z w = 0
        for (let i = from; i < from + len; i += 16) {
          for (let k = 0; k < 12; k++) arr[i + k] = 0;
        }
      }
      mesh.instanceMatrix.addUpdateRange(from, len);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Ustawia poziom 0 (bliski) / 1 (średni) / 2 (daleki) na jednym lotnisku. */
  function applyLodLevel(a, level) {
    if (a.level === level) return false;
    const nearOn = level === 0;
    const midOn = level <= 1;
    for (const o of a.near) o.visible = nearOn;
    for (const o of a.mid) o.visible = midOn;
    for (const o of a.ranged) {
      o.visible = midOn;
      // Infinity = domyślny zakres three, czyli „rysuj cały bufor"
      o.geometry.setDrawRange(0, nearOn ? Infinity : o.userData.lodMidCount);
    }
    setPropsVisible(a.props, nearOn);
    a.level = level;
    return true;
  }

  /**
   * Poziom z odległości, z histerezą: próg wyłączenia leży 10 % dalej niż
   * próg włączenia, więc lot dokładnie po granicy nie powoduje mrugania —
   * żeby przeskoczyć z powrotem, trzeba pokonać 1,5 km (przy 250 m/s to 6 s).
   */
  function lodLevelFor(d, current) {
    if (current <= 0) {
      if (d <= LOD_NEAR_OFF) return 0;
      return d > LOD_MID_OFF ? 2 : 1;
    }
    if (current === 1) {
      if (d < LOD_NEAR_ON) return 0;
      return d > LOD_MID_OFF ? 2 : 1;
    }
    if (d >= LOD_MID_ON) return 2;
    return d < LOD_NEAR_ON ? 0 : 1;
  }

  function updateLod(camX, camY, camZ) {
    for (const a of lodAirports) {
      const dx = camX - a.x;
      const dy = camY - a.y;
      const dz = camZ - a.z;
      applyLodLevel(a, lodLevelFor(Math.sqrt(dx * dx + dy * dy + dz * dz), a.level));
    }
  }

  /**
   * @param {number} dt            czas klatki w sekundach
   * @param {THREE.Vector3} aircraftPosition pozycja samolotu (może być null)
   * @param {THREE.Camera} camera  aktywna kamera
   * @param {number} elapsed       czas od startu gry w sekundach
   */
  function update(dt, aircraftPosition, camera, elapsed) {
    // Odporność na śmieci z zewnątrz: NaN w `dt` wpisywałby się na stałe
    // w pozycje chmur (c.x += NaN), a NaN w `elapsed` w uniform zegara fal —
    // obu rzeczy nie da się już potem odratować.
    const t = typeof elapsed === 'number' && isFinite(elapsed) ? elapsed : 0;
    const step = typeof dt === 'number' && isFinite(dt) ? (dt < 0 ? 0 : dt > 1 ? 1 : dt) : 0;

    // --- kopuła nieba podąża za kamerą; skalujemy pod far plane ---
    if (camera) {
      skyDome.position.copy(camera.position);
      const far = camera.far || SKY_RADIUS * 2;
      skyDome.scale.setScalar(Math.min(1, Math.max(0.05, (far * 0.9) / SKY_RADIUS)));
    }

    /* --- woda ---
     * Zegar fal oraz dwie barwy pochodne, przeliczane z pól, które NADPISUJE
     * weather.js: `water.material.color` (barwa akwenu) i `scene.fog.color`
     * (barwa powietrza). Dzięki temu odbicie nieba i płycizny same podążają
     * za pogodą, a weather.js nie musi wiedzieć o istnieniu shadera. */
    waterUniforms.uTime.value = t;
    if (scene.fog && scene.fog.color) {
      waterUniforms.uSky.value.copy(scene.fog.color);
    }
    // płycizna = barwa akwenu rozjaśniona i przesunięta ku turkusowi
    waterUniforms.uShallow.value.copy(water.material.color).lerp(SHALLOW_TINT, 0.55);
    waterUniforms.uFoam.value.copy(waterUniforms.uSky.value).lerp(FOAM_TINT, 0.7);
    water.material.opacity = 0.84 + Math.sin(t * 0.5) * 0.02;

    // --- pozycja obserwatora: na niej opiera się roślinność i billboardy ---
    let camX = 0;
    let camY = 0;
    let camZ = 0;
    if (camera) {
      camX = camera.position.x;
      camY = camera.position.y;
      camZ = camera.position.z;
    } else if (aircraftPosition) {
      camX = aircraftPosition.x;
      camY = aircraftPosition.y;
      camZ = aircraftPosition.z;
    }

    // --- roślinność: doładowanie kafli wokół obserwatora ---
    vegetation.update(camX, camZ);

    /* --- LOD lotnisk: kilka razy na sekundę, nie co klatkę ---
     * Przeliczenie to 7 pierwiastków i porównania — ale sam fakt, że idzie
     * 4 razy na sekundę zamiast 60, zdejmuje z pętli 93 % tej roboty, a przy
     * 1,5 km histerezy różnica w momencie przełączenia jest nie do zauważenia. */
    lodTimer += step;
    if (lodTimer >= LOD_INTERVAL) {
      lodTimer = 0;
      updateLod(camX, camY, camZ);
    }

    /* --- PAPI ---
     * Kolor liczymy z pozycji SAMOLOTU (to jego ścieżka schodzenia jest
     * oceniana), a w menu — gdy samolotu nie ma — z kamery, żeby lampy przy
     * pasie nie były martwe na ekranie wyboru trasy. */
    if (aircraftPosition) {
      papi.update(aircraftPosition.x, aircraftPosition.y, aircraftPosition.z);
    } else if (camera) {
      papi.update(camX, camY, camZ);
    } else {
      papi.update(null, 0, 0);
    }

    /* --- chmury: dryf + billboard zwrócony do kamery także w pionie ---
     * Billboard obracany wyłącznie wokół Y znikał, gdy patrzyło się na niego
     * z góry (płaszczyzna ustawiała się krawędzią do oka) — czyli dokładnie
     * wtedy, gdy przelot nad chmurami miał pokazywać wysokość. Teraz chmura
     * dokręca się też w pionie, a jej „wysokość" rośnie do szerokości placka,
     * więc z góry wygląda jak okrągły kłąb, a z boku jak spłaszczona ławica. */
    const shift = CLOUD_DRIFT * step;
    for (let i = 0; i < clouds.data.length; i++) {
      const c = clouds.data[i];
      c.x += shift * c.speed;
      if (c.x > halfWorld) c.x -= WORLD_SIZE; // zawijanie mapy

      const dx = camX - c.x;
      const dy = camY - c.y;
      const dz = camZ - c.z;
      const dh = Math.max(1, Math.hypot(dx, dz));
      const pitch = -Math.atan2(dy, dh);
      const up = Math.min(1, Math.abs(dy) / Math.hypot(dh, dy));

      cloudDummy.position.set(c.x, c.y, c.z);
      cloudDummy.rotation.set(pitch, Math.atan2(dx, dz), 0);
      cloudDummy.scale.set(c.w, c.h + (c.top - c.h) * up, 1);
      cloudDummy.updateMatrix();
      clouds.mesh.setMatrixAt(i, cloudDummy.matrix);
    }
    clouds.mesh.instanceMatrix.needsUpdate = true;

    // --- wiatrowskazy: leniwe kołysanie ---
    for (const w of windsocks) {
      w.mesh.rotation.y = Math.sin(t * 0.6 + w.phase) * 0.25;
    }

    // --- cień samolotu na terenie ---
    if (aircraftPosition) {
      // cień kładziemy na WIDOCZNEJ siatce — tą samą funkcją, którą liczy fizyka,
      // więc nie tonie w zboczu, a jego zanikanie zgadza się z odczytem RA na HUD-zie
      const gh = terrainHeightMesh(aircraftPosition.x, aircraftPosition.z);
      const agl = aircraftPosition.y - gh;
      if (agl > 2 && agl < SHADOW_MAX_AGL && gh > SEA_LEVEL - 2) {
        const fade = 1 - agl / SHADOW_MAX_AGL;
        aircraftShadow.visible = true;
        aircraftShadow.position.set(aircraftPosition.x, gh + 0.5, aircraftPosition.z);
        aircraftShadow.scale.setScalar(22 + agl * 0.045);
        // miękka plama gubi trochę gęstości na krawędziach — stąd 0.45 zamiast 0.35
        aircraftShadow.material.opacity = 0.45 * fade * fade;
      } else {
        aircraftShadow.visible = false;
      }
    } else {
      aircraftShadow.visible = false;
    }
  }

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    root.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of list) {
          materials.add(m);
          for (const key of ['map', 'alphaMap', 'emissiveMap']) {
            if (m[key]) textures.add(m[key]);
          }
        }
      }
    });
    // mapa głębin nie wisi na żadnym polu materiału (siedzi w uniformie),
    // więc traverse jej nie znajdzie — dokładamy ją ręcznie
    textures.add(seaDepthTex);

    // geometrie współdzielone, które mogły nie trafić do żadnego mesha
    geometries.add(shared.geoLightBox);
    geometries.add(shared.geoLightSphere);
    geometries.add(shared.geoWindsock);
    geometries.add(shared.geoPillar);

    for (const t of textures) t.dispose();
    for (const m of materials) m.dispose();
    for (const g of geometries) g.dispose();

    root.clear();
    scene.remove(root);
    scene.fog = null;
    scene.background = null;
  }

  // start bez wskazanego celu
  setDestination(null);

  return { setDestination, update, sunLight, dispose };
}
