/**
 * Dane lotnisk. Układ współrzędnych świata:
 *   +X = wschód, -Z = północ, +Y = w górę (wszystko w metrach).
 *   heading w stopniach: 0 = północ, 90 = wschód.
 *
 * Siedem prawdziwych lotnisk polskich (EPGD / EPPO / EPWA / EPOK / EPBY / EPSY / EPMO).
 * Źródło danych: AIP Polska (PANSA), eAIP IFR, AIRAC AMDT 10-26 — patrz
 * docs/lotniska-polska-dane.js oraz docs/lotniska-polska-raport.md.
 * EPOK jest lotniskiem WOJSKOWYM i nie ma go w eAIP IFR — jego dane pochodzą
 * z AIP MIL / OurAirports, a kurs rzeczywisty policzono z położenia progów.
 *
 * UWAGA GEOGRAFICZNA: EPOK leży tylko 22,5 km od EPGD, więc po ściśnięciu 1:3
 * dzieli je w grze zaledwie 7,5 km. Dlatego EPOK ma zmniejszony flatRadius,
 * żeby strefy wypłaszczenia terenu obu lotnisk się nie zlały.
 *
 * SKALA ODLEGŁOŚCI 1:3 — skalowane są WYŁĄCZNIE pozycje (x, z) na mapie świata.
 * Geometria samych lotnisk (runwayLength, runwayWidth, flatRadius, elevation,
 * heading) pozostaje 1:1, żeby lądowanie wyglądało realistycznie.
 * Projekcja równoodległościowa wokół centroidu (52.988148 N, 18.753241 E);
 * maks. błąd odległości względem ortodromy WGS84: 0,142 %.
 *
 * KURSY: wszystkie `heading` to kursy RZECZYWISTE (TRUE / GEO) wprost z AIP
 * AD 2.12 — NIE magnetyczne. Deklinacja w Polsce to obecnie +6°E..+7°E.
 *
 * ELEWACJA: `elevation` to wysokość TERENU w punkcie ARP wg numerycznego modelu
 * terenu GUGiK, a nie elewacja lotniska z AIP (ta ostatnia to najwyższy punkt
 * pola wzlotów i pas zawisłby 6-12 m nad gruntem).
 *
 * ──────────────────────────────────────────────────────────────────────────
 * TABLICA `runways` — pełny opis WSZYSTKICH dróg startowych każdego lotniska
 * (dodatek do pól heading / runwayDesignators / runwayLength / runwayWidth /
 * primaryRunway, które zostają bez zmian, bo stoją na nich inne moduły).
 *
 * Pola:
 *   designators — oznaczenia obu końców, MAGNETYCZNE, tak jak w AIP AD 2.12.
 *                 KOLEJNOŚĆ JEST ZNACZĄCA: człon PO UKOŚNIKU to ten koniec,
 *                 którego kurs podaje pole `heading`. Dla pasów głównych
 *                 kolejność dobrano tak, żeby po ukośniku stał kierunek
 *                 preferowany (ten z pola `primaryRunway`) — dlatego EPSY ma
 *                 tu '19/01', a EPMO '26/08', odwrotnie niż w AIP i odwrotnie
 *                 niż w polu `runwayDesignators`. Dzięki temu `heading` pasa
 *                 głównego jest zawsze równy polu `heading` lotniska.
 *   heading     — kurs RZECZYWISTY (TRUE/GEO) wprost z AIP AD 2.12, nie magnetyczny.
 *   length/width— metry, z AIP AD 2.12 (kolumna "Wymiary RWY").
 *   primary     — dokładnie jeden pas na lotnisko ma true.
 *   offsetX/Z   — przesunięcie ŚRODKA pasa względem punktu odniesienia lotniska
 *                 (lat/lon powyżej), w metrach, +X = wschód, +Z = południe.
 *                 Policzone ze środka odcinka między współrzędnymi progów
 *                 z AIP (dla pasów z progiem przesuniętym — między końcami
 *                 NAWIERZCHNI, nie DTHR). SKALA 1:1 — to geometria wewnątrz
 *                 lotniska, więc NIE dzielimy przez 3 jak pozycji x/z.
 *                 Przeliczenie stopni na metry lokalnie dla szerokości danego
 *                 lotniska (elipsoida WGS84), a nie stałymi z projekcji mapy.
 *   surface     — 'asfalt' | 'beton' | 'trawa'. AIP w większości podaje mieszane
 *                 "CONC/ASPH"; rozstrzygnięcie wg klasyfikacji OurAirports
 *                 (ASP -> asfalt, CON -> beton).
 *   ils         — czy na pasie jest ILS (choćby z jednego kierunku), wg AIP AD 2.19.
 *
 * ILE PASÓW MA KTÓRE LOTNISKO (sprawdzone w AIP AD 2.12, nie zgadywane):
 *   EPGD 1, EPPO 1, EPSY 1, EPMO 1  — po jednym pasie,
 *   EPWA 2 — 15/33 (3690 m) i 11/29 (2800 m),
 *   EPBY 2 — 08/26 (2500 m, beton) i trawiasta 08L/26R (650 m, tylko
 *            Aeroklub Bydgoski, VFR w dzień, MTOM 5700 kg),
 *   EPOK 2 — 13/31 (2500 m, beton) i 08/26 (790 m, asfalt).
 *
 * ŹRÓDŁA: AIP Polska (PANSA) eAIP IFR, AIRAC AMDT 10-26 — AD 2.12 (wymiary,
 * azymuty geograficzne, współrzędne progów) i AD 2.19 (ILS). Dla EPOK, którego
 * nie ma w eAIP IFR (lotnisko wojskowe), współrzędne progów obu pasów pochodzą
 * z OurAirports (runways.csv) i są zgodne z OpenStreetMap z dokładnością ~10 m.
 * Trawiasta EPBY 08L/26R ma w AIP azymuty i wymiary, ale współrzędne progów
 * "NIL" — jej położenie odczytano z mapy lotniska AD 2 EPBY 2-1 (skala 1:15000)
 * zgeoreferencjonowanej na progach RWY 08 i 26; kontrola: zmierzona długość
 * 648 m wobec 650 m z AIP, azymut 86,1° wobec 84,65° z AIP.
 */

export const AIRPORTS = [
  {
    id: 'EPGD',
    icao: 'EPGD',
    iata: 'GDN',
    name: 'Gdańsk im. Lecha Wałęsy',
    city: 'nad Zatoką Gdańską — morze 10 km na NE, Wysoczyzna Gdańska do 206 m',
    // ARP 54°22'39"N 018°27'58"E, projekcja w skali 1:3
    lat: 54.3775,
    lon: 18.46611,
    x: -6521,
    z: -51128,
    elevation: 137, // teren wg NMT (AIP podaje 149 m — najwyższy punkt lotniska)
    heading: 292.95, // TRUE BRG RWY 29 — preferowany kierunek lądowania, ILS CAT IIIB
    runwayDesignators: '11/29',
    primaryRunway: '29',
    runwayLength: 2800,
    runwayWidth: 45,
    flatRadius: 3000,
    color: 0x4cc2ff,
    // Jeden pas. Stary, równoległy pas 11/29 z lat 70. jest dziś drogą
    // kołowania i AIP nie wymienia go jako drogi startowej.
    runways: [
      {
        designators: '11/29',
        heading: 292.95, // AIP AD 2.12: RWY 29 = 292,95°GEO
        length: 2800,
        width: 45,
        primary: true,
        // THR 11 54°22'51,84"N 018°27'07,38"E, THR 29 54°22'16,56"N 018°29'30,18"E
        offsetX: 375,
        offsetZ: 148,
        surface: 'asfalt', // AIP: CONC/ASPH, PCN 75/F/A/W/T; OurAirports: ASP
        ils: true, // IGDA 110.300 MHz, CAT IIIB na RWY 29
      },
    ],
  },
  {
    id: 'EPPO',
    icao: 'EPPO',
    iata: 'POZ',
    name: 'Poznań-Ławica im. H. Wieniawskiego',
    city: 'teren płaski — jezioro Kierskie 4 km NW, Warta 8 km na wschód',
    // ARP 52°25'16"N 016°49'35"E, projekcja w skali 1:3
    lat: 52.42111,
    lon: 16.82639,
    x: -43759,
    z: 20867,
    elevation: 91, // teren wg NMT (AIP podaje 94 m)
    heading: 287.56, // TRUE BRG RWY 28 — preferowany kierunek lądowania wg AIP AD 2.21
    runwayDesignators: '10/28',
    primaryRunway: '28',
    runwayLength: 2504,
    runwayWidth: 50,
    flatRadius: 2800,
    color: 0x58e08a,
    // Jeden pas. Trawiasty 02/20 z OurAirports jest oznaczony jako ZAMKNIĘTY
    // i nie ma go w AIP — pomijamy.
    runways: [
      {
        designators: '10/28',
        heading: 287.56, // AIP AD 2.12: RWY 28 = 287,56°GEO
        length: 2504,
        width: 50,
        primary: true,
        // THR 10 52°25'29,85"N 016°48'21,62"E, THR 28 52°25'05,43"N 016°50'27,94"E
        offsetX: -193,
        offsetZ: -51,
        surface: 'asfalt', // AIP: CONC/ASPH, PCN 56/F/B/W/T; OurAirports: ASP
        ils: true, // POZ 110.300 MHz, CAT II (antena za THR 10, czyli dla RWY 28)
      },
    ],
  },
  {
    id: 'EPWA',
    icao: 'EPWA',
    iata: 'WAW',
    name: 'Warszawa im. F. Chopina (Okęcie)',
    city: 'teren płaski, najdłuższy pas — Wisła 8,6 km NE, maszt Raszyn 12 km SSW',
    // ARP 52°09'57"N 020°58'02"E, projekcja w skali 1:3
    lat: 52.16583,
    lon: 20.96722,
    x: 50280,
    z: 30261,
    elevation: 104, // teren wg NMT (AIP podaje 110 m)
    heading: 331.75, // TRUE BRG RWY 33 — preferowany kierunek lądowania, ILS CAT IIIA
    runwayDesignators: '15/33', // pas główny; lotnisko ma jeszcze drugi pas 11/29
    primaryRunway: '33',
    runwayLength: 3690,
    runwayWidth: 60,
    flatRadius: 3600,
    color: 0xffd24c,
    // Dwa pasy, krzyżujące się na wschód od ARP (ARP leży na ich przecięciu).
    runways: [
      {
        designators: '15/33',
        heading: 331.75, // AIP AD 2.12: RWY 33 = 331,75°GEO
        length: 3690,
        width: 60,
        primary: true,
        // Końce nawierzchni: 52°10'42,86"N 020°57'21,26"E i 52°08'57,71"N 020°58'53,18"E
        // (THR 33 jest przesunięty o 661 m — do środka pasa bierzemy nawierzchnię).
        offsetX: 99,
        offsetZ: 207,
        surface: 'asfalt', // AIP: ASPH, PCN 82/F/C/X/T, nawierzchnia rowkowana
        ils: true, // WA 110.300 MHz, CAT IIIA na RWY 33
      },
      {
        designators: '11/29',
        heading: 294.55, // AIP AD 2.12: RWY 29 = 294,55°GEO
        length: 2800,
        width: 50,
        primary: false,
        // Końce nawierzchni: 52°10'17,31"N 020°56'48,17"E i 52°09'39,69"N 020°59'02,18"E
        // (THR 29 przesunięty o 501 m).
        offsetX: -130,
        offsetZ: -47,
        surface: 'asfalt', // AIP: CONC/ASPH, PCN 77/R/A/W/T; OurAirports: ASPH
        ils: true, // WAS 109.900 MHz, CAT II na RWY 11
      },
    ],
  },
  {
    id: 'EPOK',
    icao: 'EPOK',
    iata: 'QYD', // historyczny kod cywilny Gdynia-Kosakowo; dziś lotnisko jest wojskowe
    name: 'Gdynia-Oksywie (Babie Doły)',
    city: 'klif nad Zatoką Pucką — torpedownia w Babich Dołach 1 km na NE, Półwysep Helski na horyzoncie',
    // ARP 54°34'46,90"N 018°31'01,90"E, projekcja w skali 1:3
    lat: 54.579694,
    lon: 18.517194,
    x: -5361,
    z: -58569,
    elevation: 41, // teren wg NMT (AIP MIL podaje ELEV 144 ft = 43,9 m — najwyższy punkt pola wzlotów)
    heading: 316.15, // TRUE BRG RWY 31 — wyliczony z osi progów (brak jawnej tabeli AD 2.12 w AIP MIL)
    runwayDesignators: '13/31', // jest jeszcze krótki pas trawiasto-asfaltowy 08/26 (790 m)
    primaryRunway: '31',
    runwayLength: 2500,
    runwayWidth: 60,
    flatRadius: 2600, // mniejszy niż zwykle: EPGD leży zaledwie 7,5 km dalej w skali gry
    color: 0xff6b6b,
    // Dwa pasy. Brak w eAIP IFR (lotnisko wojskowe) — progi z OurAirports,
    // potwierdzone geometrią OpenStreetMap (zgodność ~10 m).
    runways: [
      {
        designators: '13/31',
        heading: 316.15, // z osi progów 54,587799N 18,503799E -> 54,571602N 18,530600E
        length: 2500,
        width: 60,
        primary: true,
        offsetX: 0, // ARP leży praktycznie na środku pasa (policzone: +0,4 m / -0,7 m)
        offsetZ: -1,
        surface: 'beton', // OurAirports: CON, OSM: concrete
        ils: false, // brak ILS w źródłach jawnych (lotnisko MIL, podejścia PAR/RSP)
      },
      {
        designators: '08/26',
        heading: 268.22, // z osi progów 54,587333N 18,526722E -> 54,587111N 18,514444E
        length: 790,
        width: 30,
        primary: false,
        // Krótki pas przy Babich Dołach, ok. 840 m na północ od ARP.
        offsetX: 219,
        offsetZ: -838,
        surface: 'asfalt', // OurAirports: ASP, OSM: asphalt
        ils: false,
      },
    ],
  },
  {
    id: 'EPBY',
    icao: 'EPBY',
    iata: 'BZG',
    name: 'Bydgoszcz im. I. J. Paderewskiego',
    city: 'Szwederowo nad doliną Brdy — Bory Tucholskie na północy, Wisła 15 km na wschód',
    // ARP 53°05'48"N 017°58'40"E, projekcja w skali 1:3
    lat: 53.096667,
    lon: 17.977778,
    x: -17611,
    z: -3993,
    elevation: 69, // teren wg NMT (AIP podaje ELEV 237 ft = 72,2 m)
    heading: 262.06, // TRUE BRG RWY 26 wg AIP AD 2.12 — preferowany kierunek, ILS CAT I
    runwayDesignators: '08/26', // obok biegnie jeszcze krótka DS trawiasta 08L/26R (650 m)
    primaryRunway: '26',
    runwayLength: 2500,
    runwayWidth: 60,
    flatRadius: 2900,
    color: 0xb98cff,
    // Dwa pasy: betonowy 08/26 i trawiasta DS Aeroklubu Bydgoskiego 08L/26R
    // na północny zachód od ARP (rejon hangarów WZL nr 2).
    runways: [
      {
        designators: '08/26',
        heading: 262.06, // AIP AD 2.12: RWY 26 = 262,06°GEO
        length: 2500,
        width: 60,
        primary: true,
        // THR 08 53°05'42,89"N 017°57'33,07"E, THR 26 53°05'54,09"N 017°59'46,15"E
        offsetX: -7,
        offsetZ: -15,
        surface: 'beton', // AIP: CONC/ASPH, PCN 70/F/B/X/T; OurAirports: CON
        ils: true, // BYD 109.100 MHz, CAT I na RWY 26
      },
      {
        designators: '08L/26R',
        heading: 264.66, // AIP AD 2.12: RWY 26R = 264,66°GEO
        length: 650,
        width: 100,
        primary: false,
        // AIP nie podaje współrzędnych progów (NIL) — środek odczytany z mapy
        // AD 2 EPBY 2-1 (1:15000), wychodzi 53,1064 N 017,9606 E.
        offsetX: -1153,
        offsetZ: -1085,
        surface: 'trawa', // AIP: GRASS, MTOM 5700 kg, tylko VFR w dzień
        ils: false,
      },
    ],
  },
  {
    id: 'EPSY',
    icao: 'EPSY', // UWAGA: prawidłowy kod to EPSY, nie "EPOL" — taki kod ICAO nie istnieje
    iata: 'SZY',
    name: 'Olsztyn-Mazury (Szymany)',
    city: 'polana wśród borów mazurskich — Szczytno 10 km na N, jeziora Mazur dookoła',
    // ARP 53°28'55"N 020°56'16"E (oś pasa, 1250 m od THR 01), projekcja w skali 1:3
    lat: 53.481944,
    lon: 20.937778,
    x: 49611,
    z: -18172,
    elevation: 135, // teren wg NMT (AIP podaje ELEV 465 ft = 141,7 m; pas się wznosi: THR 01 134 m, THR 19 142 m)
    heading: 18.46, // TRUE BRG RWY 01 wg AIP AD 2.12 — preferowany kierunek, ILS CAT II
    runwayDesignators: '01/19',
    primaryRunway: '01',
    runwayLength: 2500,
    runwayWidth: 45,
    flatRadius: 2800,
    color: 0xff8fd0,
    // Jeden pas.
    runways: [
      {
        // Odwrotna kolejność niż w AIP ('01/19') — po ukośniku musi stać
        // kierunek preferowany RWY 01, bo to jego kurs trzyma pole `heading`.
        designators: '19/01',
        heading: 18.46, // AIP AD 2.12: RWY 01 = 018,46°GEO
        length: 2500,
        width: 45,
        primary: true,
        // THR 01 53°28'16,36"N 020°55'54,22"E, THR 19 53°29'33,07"N 020°56'37,17"E
        offsetX: -6,
        offsetZ: 9,
        surface: 'beton', // AIP: CONC/ASPH, PCN 63/F/B/X/T; OurAirports: CON
        ils: true, // SZY 108.100 MHz, CAT II na RWY 01
      },
    ],
  },
  {
    id: 'EPMO',
    icao: 'EPMO',
    iata: 'WMI',
    name: 'Warszawa-Modlin',
    city: 'widły Wisły i Narwi — Twierdza Modlin 2 km na SE, Zalew Zegrzyński 25 km na wschód',
    // ARP 52°27'04"N 020°39'07"E, projekcja w skali 1:3
    lat: 52.451111,
    lon: 20.651944,
    x: 43120,
    z: 19763,
    elevation: 100, // teren wg NMT (AIP podaje ELEV 344 ft = 104,9 m)
    heading: 81.23, // TRUE BRG RWY 08 wg AIP AD 2.12 — preferowany kierunek, ILS CAT II
    runwayDesignators: '08/26',
    primaryRunway: '08',
    runwayLength: 2500,
    runwayWidth: 45,
    flatRadius: 3000,
    color: 0x00e5d0,
    // Jeden pas.
    runways: [
      {
        // Odwrotna kolejność niż w AIP ('08/26') — po ukośniku musi stać
        // kierunek preferowany RWY 08, bo to jego kurs trzyma pole `heading`.
        designators: '26/08',
        heading: 81.23, // AIP AD 2.12: RWY 08 = 081,23°GEO
        length: 2500,
        width: 45,
        primary: true,
        // THR 08 52°26'58,24"N 020°38'01,30"E, THR 26 52°27'10,54"N 020°40'12,14"E
        offsetX: -5,
        offsetZ: -12,
        surface: 'asfalt', // AIP: CONC/ASPH, PCN 53; OurAirports: ASP
        ils: true, // IMDX 108.300 MHz, CAT II na RWY 08
      },
    ],
  },
];

export function getAirport(id) {
  return AIRPORTS.find((a) => a.id === id);
}

/** Wektor kierunku dla kursu w stopniach (0 = północ = -Z). */
export function headingToVector(deg) {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r), z: -Math.cos(r) };
}

/** Kurs (0-360) z wektora kierunku w płaszczyźnie XZ. */
export function vectorToHeading(x, z) {
  let deg = (Math.atan2(x, -z) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

/**
 * Tablica PRAWDZIWYCH oznaczeń pasów, budowana raz z danych AIP powyżej.
 *
 * Numery pasów są MAGNETYCZNE, a my trzymamy kursy RZECZYWISTE (true).
 * Przy deklinacji +6°..+7°E samo zaokrąglenie kursu true bywa mylące:
 * dla EPPO 287,56° wyszłoby "29", a pas nazywa się naprawdę "28"
 * (i odpowiednio 107,56° dałoby "11" zamiast "10").
 * Dlatego runwayLabel() najpierw sprawdza, czy podany kurs pokrywa się
 * z osią któregoś znanego pasa, i dopiero potem liczy arytmetycznie.
 * Sygnatura funkcji się nie zmienia, więc wszystkie dotychczasowe wywołania
 * (world.js, instruments.js, ui.js, approach.js) działają bez zmian.
 */
const KNOWN_RUNWAYS = AIRPORTS.flatMap((ap) => {
  const ends = String(ap.runwayDesignators).split('/');
  const primary = ends.includes(ap.primaryRunway) ? ap.primaryRunway : ends[0];
  const opposite = ends.find((d) => d !== primary) ?? ends[0];
  return [
    { heading: ((ap.heading % 360) + 360) % 360, label: primary },
    { heading: ((ap.heading + 180) % 360 + 360) % 360, label: opposite },
  ];
});

/** Tolerancja dopasowania kursu do osi znanego pasa (stopnie). */
const RUNWAY_MATCH_TOLERANCE = 2.5;

/**
 * Dwucyfrowe oznaczenie pasa, np. 90° -> "09".
 * Dla kursów pokrywających się z osią znanego pasa zwraca jego PRAWDZIWY,
 * magnetyczny numer z AIP; dla pozostałych — zaokrąglenie kursu do dziesiątek.
 */
export function runwayLabel(deg) {
  const h = (((deg % 360) + 360) % 360);
  for (const rwy of KNOWN_RUNWAYS) {
    let diff = Math.abs(h - rwy.heading);
    if (diff > 180) diff = 360 - diff;
    if (diff <= RUNWAY_MATCH_TOLERANCE) return rwy.label;
  }
  const n = Math.round(h / 10) || 36;
  return String(n).padStart(2, '0');
}

/**
 * Punkt na osi pasa. t = -1 (jeden próg) .. +1 (drugi próg),
 * przy czym +1 leży w kierunku `heading`.
 */
export function runwayPoint(ap, t) {
  const dir = headingToVector(ap.heading);
  const half = ap.runwayLength / 2;
  return {
    x: ap.x + dir.x * half * t,
    z: ap.z + dir.z * half * t,
  };
}
