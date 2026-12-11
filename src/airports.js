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
