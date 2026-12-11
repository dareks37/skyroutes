/**
 * PRAWDZIWE LOTNISKA POLSKIE — EPGD / EPPO / EPWA
 * Gotowy do wklejenia zamiennik tablicy AIRPORTS z src/airports.js.
 *
 * Układ współrzędnych świata (jak w src/airports.js):
 *   +X = wschód, -Z = północ, +Y = w górę (wszystko w metrach).
 *   heading w stopniach: 0 = północ, 90 = wschód.
 *
 * WSZYSTKIE kursy (`heading`, `headingTrue`) to kursy RZECZYWISTE (TRUE / GEO),
 * wprost z AIP Polska AD 2.12 — NIE magnetyczne. Deklinacja w Polsce to obecnie
 * +6°E..+7°E, więc kurs magnetyczny = headingTrue - VAR.
 *
 * ŹRÓDŁO WSZYSTKICH DANYCH LOTNICZYCH:
 *   AIP Polska (PANSA), eAIP IFR, AIRAC AMDT 10-26, obow. 2026-10-01
 *   https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPGD%201-en-GB.html
 *   https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPPO%201-en-GB.html
 *   https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPWA%201-en-GB.html
 *
 * PROJEKCJA (equirectangular / równoodległościowa, patrz lotniska-raport.md):
 *   lat0 = 52.988148, lon0 = 18.753241   (centroid trzech ARP)
 *   x = (lon - lon0) * 68130
 *   z = -(lat - lat0) * 110400
 *   Maks. błąd odległości względem ortodromy WGS84 (Vincenty): 0,142 %.
 *   (Dosłowny wzór z zadania — 111320*cos(lat0) i 110574 — daje 1,76 % błędu
 *    na parze EPPO-EPWA, dlatego stałe zostały zoptymalizowane metodą minimax.)
 */

/** Parametry przyjętej projekcji — przydatne do umieszczania dalszych obiektów. */
export const PROJECTION = {
  kind: 'equirectangular',
  lat0: 52.988148,
  lon0: 18.753241,
  metersPerDegLon: 68130, // = 111320 * cos(52.264°); zoptymalizowane minimax
  metersPerDegLat: 110400,
  maxDistanceErrorPct: 0.142,
};

/** lat/lon -> świat gry, przy skali `scale` (1, 1/3, 1/6). */
export function projectLatLon(lat, lon, scale = 1) {
  return {
    x: (lon - PROJECTION.lon0) * PROJECTION.metersPerDegLon * scale,
    z: -(lat - PROJECTION.lat0) * PROJECTION.metersPerDegLat * scale,
  };
}

/**
 * Lotniska w skali 1:1 (rzeczywiste odległości, ~300 km między skrajnymi).
 *
 * UWAGA do pola `heading`: to kurs RZECZYWISTY preferowanego kierunku lądowania.
 * Funkcja runwayLabel() z src/airports.js wyliczy z niego oznaczenie pasa, ale
 * dla EPPO wyjdzie "29" zamiast prawdziwego "28" (bo oznaczenia pasów są
 * magnetyczne, a my trzymamy kursy rzeczywiste). Do wyświetlania używaj pola
 * `runwayDesignators` / `primaryRunway`, nie runwayLabel().
 */
export const AIRPORTS_1_1 = [
  {
    id: 'EPGD',
    icao: 'EPGD',
    iata: 'GDN',
    name: 'Gdańsk im. Lecha Wałęsy',
    city: 'nad Zatoką Gdańską — brzeg morza 10 km na NE, Wysoczyzna Gdańska do 206 m',
    // ARP 54°22'39"N 018°27'58"E (AIP AD 2.2)
    lat: 54.37750,
    lon: 18.46611,
    x: -19562,
    z: -153384,
    elevation: 149, // AIP: 488 ft = 148,7 m AMSL
    heading: 292.95, // TRUE BRG RWY 29 (preferowany kierunek lądowania, ILS CAT IIIB)
    headingTrue: 292.95,
    runwayDesignators: '11/29',
    primaryRunway: '29', // ILS CAT IIIB; AIP AD 2.21 preferuje RWY 29 także do startów
    runwayLength: 2800,
    runwayWidth: 45,
    flatRadius: 3000,
    color: 0x4cc2ff,
    magneticVariation: 7.0, // 7°E (2025), zmiana roczna 8'E — AIP AD 2.2
    terrainElevationRange: [-2, 206], // Żuławy (Marzęcino -2,2 m) .. Donas 206 m
    runways: [
      {
        designator: '11',
        headingTrue: 112.92,
        length: 2800,
        width: 45,
        surface: 'CONC/ASPH, PCN 75/F/A/W/T',
        thr: { lat: 54.38107, lon: 18.45205, elevation: 137.6 }, // 451,4 ft
        ils: null, // tylko podejścia VOR/RNP
        lda: 2800,
      },
      {
        designator: '29',
        headingTrue: 292.95,
        length: 2800,
        width: 45,
        surface: 'CONC/ASPH, PCN 75/F/A/W/T',
        thr: { lat: 54.37127, lon: 18.49172, elevation: 148.9 }, // 488,5 ft
        ils: 'CAT IIIB, LOC 110.300 / GP 335.000',
        lda: 2800,
      },
    ],
  },
  {
    id: 'EPPO',
    icao: 'EPPO',
    iata: 'POZ',
    name: 'Poznań-Ławica im. Henryka Wieniawskiego',
    city: 'teren płaski — jezioro Kierskie 4 km NW, Warta 8 km na wschód',
    // ARP 52°25'16"N 016°49'35"E (AIP AD 2.2)
    lat: 52.42111,
    lon: 16.82639,
    x: -131276,
    z: 62601,
    elevation: 94, // AIP: 309 ft = 94,2 m AMSL
    heading: 287.56, // TRUE BRG RWY 28 (preferowany kierunek lądowania wg AIP AD 2.21)
    headingTrue: 287.56,
    runwayDesignators: '10/28',
    primaryRunway: '28', // AIP AD 2.21: lądowania 0500-2100 UTC — 1. RWY 28, 2. RWY 10
    runwayLength: 2504,
    runwayWidth: 50,
    flatRadius: 2800,
    color: 0x58e08a,
    magneticVariation: 6.0, // 6°E (2024), zmiana roczna 8'E — AIP AD 2.2
    terrainElevationRange: [50, 155], // dolina Warty ~51 m .. Góra Moraska 154 m
    runways: [
      {
        designator: '10',
        headingTrue: 107.53,
        length: 2504,
        width: 50,
        surface: 'CONC/ASPH, PCN 56/F/B/W/T',
        thr: { lat: 52.42496, lon: 16.80601, elevation: 94.1 }, // 308,7 ft
        ils: 'nie potwierdzono w pobranym wycinku AIP',
        lda: 2504,
      },
      {
        designator: '28',
        headingTrue: 287.56,
        length: 2504,
        width: 50,
        surface: 'CONC/ASPH, PCN 56/F/B/W/T',
        thr: { lat: 52.41817, lon: 16.84109, elevation: 88.1 }, // 289,0 ft
        ils: 'nie potwierdzono w pobranym wycinku AIP',
        lda: 2504,
      },
    ],
  },
  {
    id: 'EPWA',
    icao: 'EPWA',
    iata: 'WAW',
    name: 'Warszawa im. Fryderyka Chopina (Okęcie)',
    city: 'teren płaski — Wisła 8,6 km NE, PKiN 7,8 km N, maszt Raszyn 11,8 km SSW',
    // ARP 52°09'57"N 020°58'02"E (AIP AD 2.2, przecięcie osi pasów)
    lat: 52.16583,
    lon: 20.96722,
    x: 150839,
    z: 90784,
    elevation: 110, // AIP: 362 ft = 110,3 m AMSL
    heading: 331.75, // TRUE BRG RWY 33 (preferowany kierunek lądowania, ILS CAT IIIA)
    headingTrue: 331.75,
    runwayDesignators: '15/33', // pas główny; drugi pas: 11/29
    primaryRunway: '33', // AIP AD 2.21: lądowania 1. RWY 33, 2. RWY 11, 3. RWY 15, 4. RWY 29
    runwayLength: 3690,
    runwayWidth: 60,
    flatRadius: 3600,
    color: 0xffd24c,
    magneticVariation: 7.0, // 7°E (2025), zmiana roczna 8'E — AIP AD 2.2
    terrainElevationRange: [75, 122], // lustro Wisły ~77 m .. wydma w Wesołej ~122 m
    runways: [
      {
        designator: '15',
        headingTrue: 151.73,
        length: 3690,
        width: 60,
        surface: 'ASPH',
        thr: { lat: 52.17857, lon: 20.95591, elevation: 107.5 }, // 352,8 ft
        ils: null,
        lda: 3690,
      },
      {
        designator: '33',
        headingTrue: 331.75,
        length: 3690,
        width: 60,
        surface: 'ASPH',
        thr: { lat: 52.15458, lon: 20.97688, elevation: 108.1 }, // 354,8 ft; DTHR 661 m
        ils: 'CAT IIIA, LOC 110.300 / GP 335.000',
        lda: 3029,
        displacedThreshold: 661,
      },
      {
        designator: '11',
        headingTrue: 114.52,
        length: 2800,
        width: 50,
        surface: 'CONC/ASPH',
        thr: { lat: 52.17148, lon: 20.94671, elevation: 110.4 }, // 362,1 ft
        ils: 'CAT II, LOC 109.900 / GP 333.800',
        lda: 2560,
      },
      {
        designator: '29',
        headingTrue: 294.55,
        length: 2800,
        width: 50,
        surface: 'CONC/ASPH',
        thr: { lat: 52.16289, lon: 20.97730, elevation: 105.7 }, // 346,7 ft; DTHR 501 m
        ils: null,
        lda: 2299,
        displacedThreshold: 501,
      },
    ],
  },
];

/**
 * Skaluje TYLKO położenia lotnisk na mapie świata.
 * Geometria samych lotnisk (runwayLength/Width, flatRadius, elevation, heading)
 * pozostaje 1:1 — tak jak wymaga zadanie.
 */
export function scaleAirports(list, scale) {
  return list.map((a) => ({
    ...a,
    x: Math.round(a.x * scale),
    z: Math.round(a.z * scale),
  }));
}

/**
 * Warianty skali — położenia lotnisk (metry):
 *
 *          1:1                    1:3                   1:6
 * EPGD   x  -19562 z -153384    x  -6521 z -51128     x  -3260 z -25564
 * EPPO   x -131276 z   62601    x -43759 z  20867     x -21879 z  10433
 * EPWA   x  150839 z   90784    x  50280 z  30261     x  25140 z  15131
 *
 * Bok kwadratowej mapy z marginesem 15 km:  312,1 km | 124,0 km | 77,0 km
 * Najdłuższa trasa (EPGD-EPWA):             297,7 km |  99,3 km | 49,6 km
 *   czas przy 220 m/s:                      22:33    |   7:31   |  3:46
 *   czas przy 150 m/s:                      33:05    |  11:02   |  5:31
 */
export const AIRPORTS_1_3 = scaleAirports(AIRPORTS_1_1, 1 / 3);
export const AIRPORTS_1_6 = scaleAirports(AIRPORTS_1_1, 1 / 6);

/** Zalecany wariant: 1:3 — uzasadnienie w lotniska-raport.md. */
export const DEFAULT_SCALE = 1 / 3;
export const AIRPORTS = AIRPORTS_1_3;

/**
 * Punkty orientacyjne. Offsety dx/dz są LOKALNE względem ARP macierzystego
 * lotniska i zawsze 1:1 — nie skaluj ich razem z odległościami między lotniskami.
 * Pozycja w świecie: x = airport.x + dx,  z = airport.z + dz.
 *
 * `elevation` = wysokość terenu/lustra wody w m n.p.m.
 * `height`    = wysokość obiektu nad terenem w metrach (jeśli dotyczy).
 */
export const LANDMARKS = {
  EPGD: [
    { name: 'Brzeg Zatoki Gdańskiej (Sopot-Karlikowo)', lat: 54.43452, lon: 18.58513, dx: 7717, dz: -6337, elevation: 0 },
    { name: 'Sopot — molo (511 m dł.)', lat: 54.44740, lon: 18.57937, dx: 7343, dz: -7768, elevation: 0 },
    { name: 'Cypel Półwyspu Helskiego', lat: 54.59216, lon: 18.80982, dx: 22285, dz: -23856, elevation: 2 },
    { name: 'Latarnia morska Hel', lat: 54.60001, lon: 18.81290, dx: 22485, dz: -24728, elevation: 1, height: 41.5 },
    { name: 'Westerplatte — pomnik', lat: 54.40674, lon: 18.66719, dx: 13037, dz: -3250, elevation: 21, height: 25 },
    { name: 'Gdańsk Główne Miasto — Żuraw', lat: 54.35056, lon: 18.65750, dx: 12409, dz: 2994, elevation: 2, height: 30 },
    { name: 'Polsat Plus Arena Gdańsk', lat: 54.38997, lon: 18.64031, dx: 11295, dz: -1386, elevation: 5, height: 45 },
    { name: 'Port Gdynia', lat: 54.53611, lon: 18.54083, dx: 4845, dz: -17627, elevation: 0 },
    { name: 'Baltic Hub / DCT — dźwigi STS', lat: 54.38242, lon: 18.71178, dx: 15929, dz: -547, elevation: 2, height: 96 },
    { name: 'Ujście Martwej Wisły (Nowy Port)', lat: 54.41366, lon: 18.65892, dx: 12501, dz: -4019, elevation: 0 },
    { name: 'Przekop Wisły — ujście (Świbno)', lat: 54.36211, lon: 18.95191, dx: 31498, dz: 1710, elevation: 0 },
    { name: 'Góra Studencka — najwyższy punkt Gdańska', lat: 54.44229, lon: 18.46396, dx: -139, dz: -7200, elevation: 180 },
    { name: 'Donas — kulminacja Wysoczyzny Gdańskiej', lat: 54.46940, lon: 18.43610, dx: -1946, dz: -10213, elevation: 206 },
  ],
  EPPO: [
    { name: 'Jezioro Kierskie', lat: 52.45278, lon: 16.79306, dx: -2263, dz: -3519, elevation: 72 },
    { name: 'Jezioro Strzeszyńskie', lat: 52.46000, lon: 16.82194, dx: -302, dz: -4322, elevation: 78 },
    { name: 'Jezioro Rusałka', lat: 52.42639, lon: 16.87778, dx: 3489, dz: -587, elevation: 70 },
    { name: 'Jezioro Maltańskie', lat: 52.40194, lon: 16.97056, dx: 9788, dz: 2131, elevation: 58 },
    { name: 'Stadion Poznań (Lech)', lat: 52.39756, lon: 16.85805, dx: 2149, dz: 2617, elevation: 83, height: 56 },
    { name: 'Katedra — Ostrów Tumski', lat: 52.41167, lon: 16.94861, dx: 8297, dz: 1049, elevation: 56, height: 62 },
    { name: 'Stary Rynek — Ratusz', lat: 52.40833, lon: 16.93444, dx: 7335, dz: 1420, elevation: 59, height: 61 },
    { name: 'Góra Moraska — najwyższy punkt okolicy', lat: 52.48444, lon: 16.89306, dx: 4526, dz: -7038, elevation: 154 },
    { name: 'Rezerwat Meteoryt Morasko', lat: 52.48667, lon: 16.89500, dx: 4658, dz: -7286, elevation: 150 },
    { name: 'Andersia Silver — skyline Poznania', lat: 52.40127, lon: 16.92500, dx: 6695, dz: 2205, elevation: 60, height: 117 },
    { name: 'Warta — najbliższy punkt rzeki', lat: 52.41568, lon: 16.94086, dx: 7771, dz: 604, elevation: 51 },
  ],
  EPWA: [
    { name: 'Pałac Kultury i Nauki', lat: 52.23167, lon: 21.00639, dx: 2674, dz: -7317, elevation: 117, height: 237 },
    { name: 'Varso Tower', lat: 52.22889, lon: 21.00000, dx: 2238, dz: -7008, elevation: 114, height: 310 },
    { name: 'Stadion Narodowy (PGE Narodowy)', lat: 52.23944, lon: 21.04556, dx: 5349, dz: -8180, elevation: 91, height: 70 },
    { name: 'Zamek Królewski / Stare Miasto', lat: 52.24778, lon: 21.01417, dx: 3206, dz: -9107, elevation: 102 },
    { name: 'Wisła — najbliższy punkt rzeki', lat: 52.22226, lon: 21.05367, dx: 5903, dz: -6271, elevation: 77 },
    { name: 'Łazienki Królewskie', lat: 52.21444, lon: 21.03167, dx: 4401, dz: -5402, elevation: 86 },
    { name: 'Wilanów', lat: 52.16517, lon: 21.09052, dx: 8419, dz: 74, elevation: 89 },
    { name: 'Lotnisko Babice EPBC', lat: 52.26918, lon: 20.90722, dx: -4097, dz: -11485, elevation: 106 },
    { name: 'Las Kabacki', lat: 52.11611, lon: 21.05722, dx: 6145, dz: 5526, elevation: 108 },
    { name: 'Puszcza Kampinoska', lat: 52.31700, lon: 20.58300, dx: -26235, dz: -16800, elevation: 73 },
    { name: 'Zalew Zegrzyński', lat: 52.45028, lon: 21.04139, dx: 5064, dz: -31611, elevation: 79 },
    { name: 'Maszt radiowy Raszyn', lat: 52.07267, lon: 20.88390, dx: -5689, dz: 10354, elevation: 120, height: 335 },
    { name: 'Komin EC Kawęczyn', lat: 52.26814, lon: 21.12887, dx: 11038, dz: -11370, elevation: 90, height: 300 },
    { name: 'Górka Szczęśliwicka', lat: 52.20412, lon: 20.95738, dx: -672, dz: -4255, elevation: 152 },
  ],
};
