# Trzy polskie lotniska dla symulatora lotu — EPGD / EPPO / EPWA

Raport badawczy. Data opracowania: 2026-12-11.
Pliki towarzyszące: `lotniska-dane.js` (moduł do wklejenia), `calc.js` / `calc2.js` / `calc3.js` (skrypty obliczeniowe).

> **Zasada nadrzędna:** wszystkie dane lotnicze pochodzą z **AIP Polska (PANSA)**, eAIP IFR, **AIRAC AMDT 10-26, obowiązujący od 2026-10-01**. Tam gdzie źródła wtórne (Wikipedia, SkyVector, OurAirports) różnią się od AIP — rozbieżność jest wypisana, a przyjmowana jest wartość z AIP.

---

## 0. Źródła

### Podstawowe (autorytatywne)
| Źródło | Link |
|---|---|
| AIP Polska — AD 2 EPGD | https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPGD%201-en-GB.html |
| AIP Polska — AD 2 EPPO | https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPPO%201-en-GB.html |
| AIP Polska — AD 2 EPWA | https://docs.pansa.pl/ais/eaipifr/AIRAC%20AMDT%2010-26_2026_10_01/eAIP/AD%202%20EPWA%201-en-GB.html |
| AIP Polska — strona główna publikacji | https://ais.pansa.pl/en/publications/aip-ifr/ |
| AD 2 EPGD 1 (PDF, kopia na stronie lotniska) | https://www.airport.gdansk.pl/media/8224/download/AD%202%20EPGD%201.pdf?v=1 |

### Uzupełniające / kontrolne
| Źródło | Link |
|---|---|
| SkyVector EPGD | https://skyvector.com/airport/EPGD/Gdansk-Airport |
| SkyVector EPPO | https://skyvector.com/airport/EPPO/Poznan-Lawica-Airport |
| SkyVector EPWA | https://skyvector.com/airport/EPWA/Lotnisko-Chopina-W-Warszawie-Airport |
| OurAirports EPGD / EPPO / EPWA | https://ourairports.com/airports/EPGD/runways.html · https://ourairports.com/airports/EPPO/runways.html · https://ourairports.com/airports/EPWA/runways.html |
| Wikipedia — Gdańsk Lech Wałęsa Airport | https://en.wikipedia.org/wiki/Gda%C5%84sk_Lech_Wa%C5%82%C4%99sa_Airport |
| Wikipedia — Poznań–Ławica Airport | https://en.wikipedia.org/wiki/Pozna%C5%84%E2%80%93%C5%81awica_Airport |
| Wikipedia — Warsaw Chopin Airport | https://en.wikipedia.org/wiki/Warsaw_Chopin_Airport |

### Źródła danych terenowych (sekcja 4)
NMT = **państwowy Numeryczny Model Terenu GUGiK** (LIDAR, grunt odkryty), odpytywany przez `services.gugik.gov.pl/nmt/`. Wartości oznaczone **[NMT]** to bezpośrednie odczyty z tej usługi, nie z globalnych DEM-ów (SRTM/EU-DEM zaniżają tu teren o 8–13 m i są zanieczyszczone zabudową). Pozostałe linki podane przy liczbach w sekcji 4.

---

## 1. Dane lotnisk

### 1.1 Tabela zbiorcza

| | **EPGD / GDN** | **EPPO / POZ** | **EPWA / WAW** |
|---|---|---|---|
| Nazwa | Gdańsk im. Lecha Wałęsy | Poznań-Ławica im. H. Wieniawskiego | Warszawa im. F. Chopina (Okęcie) |
| ARP (AIP AD 2.2) | 54°22'39"N 018°27'58"E | 52°25'16"N 016°49'35"E | 52°09'57"N 020°58'02"E |
| ARP dziesiętnie | **54.37750, 18.46611** | **52.42111, 16.82639** | **52.16583, 20.96722** |
| Elewacja | **488 ft = 148,7 m** (przyjęte 149 m) | **309 ft = 94,2 m** (przyjęte 94 m) | **362 ft = 110,3 m** (przyjęte 110 m) |
| Deklinacja magnetyczna | **7°E (2025)**, zmiana +8'/rok | **6°E (2024)**, zmiana +8'/rok | **7°E (2025)**, zmiana +8'/rok |
| Liczba DS | 1 | 1 (czynna) | 2 |
| Oznaczenia | 11/29 | 10/28 | 15/33 (główny) + 11/29 |
| Główny kierunek lądowania | **RWY 29** | **RWY 28** | **RWY 33** |
| Kurs TRUE gł. kierunku | **292,95°** | **287,56°** | **331,75°** |

### 1.2 EPGD — Gdańsk im. Lecha Wałęsy

**AD 2.12 — charakterystyka fizyczna drogi startowej**

| | RWY 11 | RWY 29 |
|---|---|---|
| **TRUE BRG** | **112,92°** | **292,95°** |
| Kurs magnetyczny (TRUE − 7°E) | ≈105,9° | ≈285,9° |
| Wymiary | 2800 × 45 m | 2800 × 45 m |
| Nawierzchnia | CONC/ASPH, PCN 75/F/A/W/T | CONC/ASPH, PCN 75/F/A/W/T |
| THR (AIP) | 54°22'51.84"N 018°27'07.38"E | 54°22'16.56"N 018°29'30.18"E |
| THR dziesiętnie | **54.38107, 18.45205** | **54.37127, 18.49172** |
| Elewacja THR | 451,4 ft = 137,6 m | 488,5 ft = 148,9 m |
| TORA/TODA/ASDA/LDA | 2800 / 2800 / 2800 / 2800 m | 2800 / 2800 / 2800 / 2800 m |
| ILS (AD 2.19) | **brak** — tylko VOR/RNP | **ILS CAT IIIB**, LOC 110.300 / GP 335.000 |

**Główny kierunek podejścia: RWY 29.** Dwa niezależne argumenty z AIP:
1. AD 2.19 — ILS CAT IIIB jest **wyłącznie** na kierunku 29; RWY 11 nie ma ILS.
2. AD 2.21 (ochrona przed hałasem) — system preferencyjny dla **startów H24: 1. RWY 29, 2. RWY 11**.

> **Uwaga:** AIP EPGD **nie podaje** jawnej kolejności preferencyjnej dla *lądowań* (tylko dla startów). Wskazanie RWY 29 jako głównego kierunku lądowania opiera się na obecności ILS CAT IIIB — to wniosek, nie cytat. Oznaczone w tabeli niepotwierdzonych.

**ARP leży 1800 m od THR 29 wzdłuż osi pasa** (AIP AD 2.2). Pole odniesienia: ~12 km WSW od centrum Gdańska.

### 1.3 EPPO — Poznań-Ławica

**AD 2.12**

| | RWY 10 | RWY 28 |
|---|---|---|
| **TRUE BRG** | **107,53° GEO** | **287,56° GEO** |
| Kurs magnetyczny (TRUE − 6°E) | ≈101,5° | ≈281,6° |
| Wymiary | 2504 × 50 m | 2504 × 50 m |
| Nawierzchnia | CONC/ASPH, PCN 56/F/B/W/T | CONC/ASPH, PCN 56/F/B/W/T |
| THR (AIP) | 52°25'29.85"N 016°48'21.62"E | 52°25'05.43"N 016°50'27.94"E |
| THR dziesiętnie | **52.42496, 16.80601** | **52.41817, 16.84109** |
| Elewacja THR | 308,7 ft = 94,1 m | 289,0 ft = 88,1 m |
| Elewacja TDZ | 306,2 ft = 93,3 m | 300,2 ft = 91,5 m |
| TORA/TODA/ASDA/LDA | 2504 m (wszystkie) | 2504 m (wszystkie) |

**Główny kierunek podejścia: RWY 28** — AIP AD 2.21 podaje to **wprost dla lądowań**:
*przyloty 0500–2100 UTC: 1. RWY 28, 2. RWY 10; odloty H24: 1. RWY 28, 2. RWY 10.*
To najjednoznaczniejszy przypadek z całej trójki.

**Drugi pas (zamknięty):** OurAirports wymienia nieutwardzony pas trawiasty **02/20, 700 × 300 m, zamknięty**. Nie występuje w AIP AD 2.12 → traktować jako nieczynny i **nie modelować** jako drogi startowej (ewentualnie jako trawiastą płaszczyznę). Źródło: https://ourairports.com/airports/EPPO/runways.html

### 1.4 EPWA — Warszawa im. F. Chopina

**AD 2.12 — dwa pasy, cztery kierunki**

| | RWY 15 | RWY 33 | RWY 11 | RWY 29 |
|---|---|---|---|---|
| **TRUE BRG** | **151,73°** | **331,75°** | **114,52°** | **294,55°** |
| Kurs magn. (−7°E) | ≈144,7° | ≈324,8° | ≈107,5° | ≈287,6° |
| Wymiary | 3690 × 60 m | 3690 × 60 m | 2800 × 50 m | 2800 × 50 m |
| Nawierzchnia | ASPH | ASPH | CONC/ASPH | CONC/ASPH |
| THR (AIP) | 52°10'42.86"N 020°57'21.26"E | 52°09'16.50"N 020°58'36.77"E | 52°10'17.31"N 020°56'48.17"E | 52°09'46.40"N 020°58'38.29"E |
| THR dziesiętnie | **52.17857, 20.95591** | **52.15458, 20.97688** | **52.17148, 20.94671** | **52.16289, 20.97730** |
| Elewacja THR | 352,8 ft = 107,5 m | 354,8 ft = 108,1 m | 362,1 ft = 110,4 m | 346,7 ft = 105,7 m |
| Próg przesunięty | — | **661 m** | — | **501 m** |
| TORA / TODA / ASDA / LDA | 3690/3690/3690/3690 | 3690/3690/3690/**3029** | 2299/2299/2560/**2560** | 2800/2800/2800/**2299** |
| ILS (AD 2.19) | brak | **CAT IIIA**, LOC 110.300 / GP 335.000 | **CAT II**, LOC 109.900 / GP 333.800 | brak |

**Główny kierunek podejścia: RWY 33.** AIP AD 2.21 cytuje wprost:
*lądowania: **1. RWY 33, 2. RWY 11, 3. RWY 15, 4. RWY 29**; starty: 1. RWY 29, 2. RWY 15, 3. RWY 33, 4. RWY 11.*
Zgadza się to z wyposażeniem: RWY 33 ma najmocniejszy ILS (CAT IIIA) i jest końcem dłuższego pasa.

**ARP znajduje się w przecięciu osi obu pasów** (AIP AD 2.2) — wygodne, bo oba pasy można obrócić wokół ARP.

### 1.5 Weryfikacja krzyżowa danych (kontrola jakości)

Policzyłem odległość i azymut między progami wprost ze współrzędnych AIP (Vincenty, WGS84) i porównałem z deklarowanymi `TRUE BRG` i długościami. Wynik (`calc.js`):

| Para progów | Odległość liczona | Oczekiwana | Azymut liczony | TRUE BRG z AIP |
|---|---|---|---|---|
| EPGD 11→29 | 2799,0 m | 2800 m | 112,92° | **112,92° ✓** |
| EPPO 10→28 | 2503,6 m | 2504 m | 107,53° | **107,53° ✓** |
| EPWA 11→29 | 2300,7 m | 2800 − 501 = **2299** m | 114,52° | **114,52° ✓** |
| EPWA 15→33 | 3030,6 m | 3690 − 661 = **3029** m | 151,73° | **151,73° ✓** |

Azymuty odtwarzają się **co do drugiego miejsca po przecinku**, a odległości między progami EPWA odtwarzają dokładnie LDA po odjęciu progów przesuniętych. To potwierdza wewnętrzną spójność pobranych danych i poprawność konwersji DMS → stopnie dziesiętne.

### 1.6 Rozbieżności między źródłami

| # | Rozbieżność | Rozstrzygnięcie |
|---|---|---|
| 1 | **Wymiary pasów EPWA zamienione miejscami.** Podsumowanie wyszukiwarki na podstawie Wikipedii podało 11/29 = 3690 × 60 i 15/33 = 2800 × 50. | **Błąd.** AIP, SkyVector i OurAirports zgodnie: **15/33 = 3690 × 60** (pas główny), **11/29 = 2800 × 50**. Przyjęto wersję AIP. |
| 2 | **Szerokość pasa EPGD: 45 m czy 50 m?** Jedno podsumowanie wyszukiwania sugerowało 2800 × 45, inne „asfalt/beton" bez szerokości; SkyVector 2800 × 45; OurAirports 2800 × 45. | **45 m** — zgodnie z AIP. |
| 3 | **Elewacja EPGD: 488 ft czy 489 ft?** AIP: 488 ft. Wikipedia/OurAirports: 489 ft (149 m). | Różnica 0,3 m — nieistotna. Przyjęto **149 m** jako zaokrąglenie AIP 488 ft = 148,7 m. |
| 4 | **Elewacja EPPO: 308 ft czy 309 ft?** AIP: 309 ft. SkyVector/OurAirports: 308 ft. | AIP → 309 ft = 94,2 m, przyjęto **94 m**. |
| 5 | **Współrzędne ARP EPPO.** OurAirports: 52.421598, **16.823359**. AIP i SkyVector: 52.42111, **16.82639**. | Różnica długości 0,003° ≈ **200 m**. OurAirports jest nieprecyzyjny. Przyjęto **AIP**. |
| 6 | **Kursy u pośredników to kursy magnetyczne, nie TRUE.** SkyVector podaje dla EPGD 107/287, EPPO 102/282, EPWA 108/288 i 146/326 — to **nie** są wartości TRUE z AIP (112,92 / 107,53 / 114,52 / 151,73). | Do gry użyto **wyłącznie TRUE BRG z AIP**. Różnica sięga 5–6°, czyli ok. 250 m bocznego znoszenia na 3 km finalu — istotna. |
| 7 | **Oznaczenia pasów są „przestarzałe" względem dzisiejszej deklinacji.** Np. EPWA RWY 15: TRUE 151,73° − 7°E = 144,7° magnetycznie, co zaokrągla się do **14**, nie 15. Podobnie EPGD 29: 292,95 − 7 = 285,9 → 29 ✓ (tu akurat się zgadza). | **Nie jest to błąd danych.** Oznaczenia nadano przy mniejszej deklinacji (w latach 90. w Polsce ok. +2…+3°E) i nie są odświeżane co rok. **Konsekwencja dla gry:** patrz punkt 8. |
| 8 | **`runwayLabel()` z `src/airports.js` da zły numer dla EPPO.** Funkcja robi `round(heading/10)`. Dla EPPO heading TRUE = 287,56 → `round(28,756)` = **29**, a pas nazywa się **28**. | W module danych dodane jawne pola `runwayDesignators` i `primaryRunway`. **Do wyświetlania używać ich, nie `runwayLabel()`.** EPGD (292,95 → 29 ✓) i EPWA (331,75 → 33 ✓) wychodzą dobrze przypadkiem. |
| 9 | ILS na EPPO | **Nie potwierdzono** — nie pobrałem sekcji AD 2.19 dla EPPO. Pole w module oznaczone jako niepotwierdzone. |

---

## 2. Odległości i kursy między lotniskami

Obliczone metodą **Vincenty inverse na elipsoidzie WGS84** (`calc.js`, `calc3.js`) — to dokładna ortodroma, nie przybliżenie sferyczne.

| Para | Ortodroma | | Kurs TRUE w przód | Kurs TRUE powrotny | Loksodroma (kurs stały) |
|---|---|---|---|---|---|
| **EPGD → EPPO** | **243,51 km** | **131,5 NM** | **207,27°** | EPPO → EPGD: **025,95°** * | 243,18 km, **206,55°** |
| **EPGD → EPWA** | **297,33 km** | **160,5 NM** | **144,86°** | EPWA → EPGD: **326,86°** * | 296,86 km, **145,94°** |
| **EPPO → EPWA** | **283,91 km** | **153,3 NM** | **094,10°** | EPWA → EPPO: **277,38°** * | 283,04 km, **095,76°** |

\* Kurs powrotny podany jako kurs początkowy z lotniska docelowego (azymut wsteczny + 180°).

Pełna macierz kursów początkowych TRUE:

| z ↓ \ do → | EPGD | EPPO | EPWA |
|---|---|---|---|
| **EPGD** | — | 207,27° | 144,86° |
| **EPPO** | 025,95° | — | 094,10° |
| **EPWA** | 326,86° | 277,38° | — |

Dla porównania: haversine (sfera R = 6 371 008,8 m) daje 243,18 / 296,84 / 283,00 km — czyli zaniża o 330–900 m względem elipsoidy. Użyto wartości elipsoidalnych.

---

## 3. Projekcja na świat gry

### 3.1 Punkt odniesienia

Centroid (średnia arytmetyczna) trzech ARP:

```
lat0 = 52.988148°N
lon0 = 18.753241°E
```

Leży w okolicy Chełmna/Grudziądza — mniej więcej geometrycznie pośrodku trójkąta.

### 3.2 Znaki osi — potwierdzenie

Z komentarza w `src/airports.js`: *„+X = wschód, −Z = północ"* oraz `headingToVector(0) = {x: 0, z: -1}`.
Zatem rosnąca szerokość geograficzna (ruch na północ) musi dawać **malejące Z** → przed członem szerokości stoi **minus**. Potwierdzone:

```
x = (lon - lon0) * M_LON
z = -(lat - lat0) * M_LAT        ← minus jest poprawny
```

Kontrola sensowności: EPGD jest najdalej na północ → powinno mieć najbardziej ujemne `z`. Wychodzi `z = −153 384` — najmniejsza z trzech wartości. ✓

### 3.3 Dobór stałych — dlaczego wzór z zadania wymagał poprawki

Wariant **dosłownie wg zadania** (`M_LON = 111320·cos(lat0) = 67 012,44`, `M_LAT = 110574`):

| Para | Projekcja | Ortodroma | Błąd |
|---|---|---|---|
| EPGD-EPPO | 242,633 km | 243,507 km | −0,359 % |
| EPGD-EPWA | 296,475 km | 297,326 km | −0,286 % |
| EPPO-EPWA | 278,919 km | 283,906 km | **−1,756 %** |

**Maksymalny błąd 1,76 % — ponad 3× poza wymaganym progiem 0,5 %** (błąd bezwzględny ~5 km na trasie Poznań–Warszawa).

Dwie przyczyny:
1. **`cos(lat0)` liczone na zbyt wysokiej szerokości.** Para EPPO–EPWA jest niemal czysto wschód–zachód i leży na ~52,3°N, podczas gdy `lat0` = 52,99°N. `cos(52,99)/cos(52,3) = 0,9843` → skala wschód-zachód zaniżona o 1,6 % właśnie na tej parze.
2. **Stała 110574 to długość 1° południka *na równiku*.** Na szerokości 53° promień krzywizny południka daje **111 286 m/°** — stała z zadania zaniża odległości N-S o 0,64 %.

**Rozwiązanie:** optymalizacja minimax obu stałych (przeszukanie siatki, `calc2.js`/`calc3.js`) — dobrane tak, by wyrównać i zminimalizować największy błąd:

```
M_LON = 68130    (odpowiada 111320 · cos(52,264°))
M_LAT = 110400
```

**Przyjęty wzór projekcji:**

```js
x = (lon - 18.753241) * 68130
z = -(lat - 52.988148) * 110400
```

### 3.4 Wynik — skala 1:1

| Lotnisko | lat | lon | **x [m]** | **z [m]** |
|---|---|---|---|---|
| EPGD | 54.37750 | 18.46611 | **−19 562** | **−153 384** |
| EPPO | 52.42111 | 16.82639 | **−131 276** | **+62 601** |
| EPWA | 52.16583 | 20.96722 | **+150 839** | **+90 784** |

### 3.5 Błąd projekcji

| Para | Projekcja | Ortodroma | **Błąd** | Kurs w grze | Loksodroma | Δ |
|---|---|---|---|---|---|---|
| EPGD-EPPO | 243,166 km | 243,507 km | **−0,140 %** | 207,35° | 206,55° | +0,80° |
| EPGD-EPWA | 297,749 km | 297,326 km | **+0,142 %** | 145,09° | 145,94° | −0,85° |
| EPPO-EPWA | 283,519 km | 283,906 km | **−0,136 %** | 095,70° | 095,76° | −0,05° |

**Maksymalny błąd: 0,142 %** — ponad 3× lepiej niż wymagane 0,5 %. W liczbach bezwzględnych: największe odchylenie to **423 m na trasie 297 km**.

Błędy są symetrycznie rozłożone (−0,140 / +0,142 / −0,136) — to charakterystyczny podpis poprawnie zbieżnej optymalizacji minimax.

**O kursach:** kurs odczytany z płaskiej mapy nie jest kursem początkowym ortodromy (ten zmienia się po drodze: EPPO→EPWA startuje na 94,10°, kończy na 97,38°), tylko odpowiednikiem **kursu loksodromicznego** (stałego). Zgodność z loksodromą wynosi **0,05–0,85°** — w praktyce lotniczej nierozróżnialne. To właściwe i pożądane zachowanie dla płaskiej mapy gry.

### 3.6 Umieszczanie obiektów innych niż lotniska

Punkty orientacyjne (sekcja 4) są podane jako **lokalne offsety dx/dz względem macierzystego ARP, zawsze w skali 1:1**:

```js
obiekt.x = lotnisko.x + dx;   // dx/dz NIE są skalowane
obiekt.z = lotnisko.z + dz;
```

To bezpośrednia konsekwencja wymogu „skalujemy tylko odległości między lotniskami, nie same lotniska": Półwysep Helski ma zostać 33 km od EPGD niezależnie od tego, czy mapa jest 1:1 czy 1:6.

---

## 4. Teren i punkty orientacyjne

> Wartości **[NMT]** pochodzą z państwowego numerycznego modelu terenu GUGiK (LIDAR, grunt odkryty). Globalne DEM-y (SRTM, EU-DEM) zaniżają tu teren o 8–13 m i w centrach miast zwracają wysokość dachów — **nie używać ich do tej mapy**.

**Krytyczna uwaga wspólna:** *elewacja lotniska z AIP ≠ wysokość terenu w punkcie ARP.* AIP podaje najwyższy punkt pola wzlotów. Rzeczywisty grunt [NMT]: EPGD **137 m** (AIP 149), EPPO **91 m** (AIP 94), EPWA **104 m** (AIP 110). Jeśli teren wygenerujesz z NMT, a pas posadzisz na elewacji z AIP, **pas będzie wisiał 6–12 m w powietrzu**. Trzeba albo wypłaszczyć teren do elewacji AIP w promieniu `flatRadius`, albo obniżyć pas.

### 4.1 Gdańsk (EPGD) — jedyne lotnisko z prawdziwą rzeźbą terenu

**Morze i brzeg**
- Najbliższy brzeg Zatoki Gdańskiej (plaża Sopot-Karlikowo, 54.43452 / 18.58513): **10,0 km, kurs 050,5° (NE)** od ARP. Źródło geometrii: OSM way 4342914 (https://www.openstreetmap.org/way/4342914), odległość liczona.
- Przy starcie z RWY 29 morze jest **po prawej burcie**; podejście do RWY 29 idzie znad lądu, od SE.

**Wysokości terenu — zakres do modelu: od −2 m do +206 m**
| Element | Wysokość | Źródło |
|---|---|---|
| Wysoczyzna Gdańska, typowo | 60–160 m, część NW 130–150 m | https://www.przewodnikgdanski.pl/kurs/wp-content/uploads/2013/01/Fizycznogeograficzny_podzial_regionalny_obszar.pdf |
| Góra Studencka — najwyższy punkt Gdańska | **180,1 m** (NMT 180,9) | https://pl.wikipedia.org/wiki/G%C3%B3ra_Studencka_(Gda%C5%84sk) |
| Donas — kulminacja wysoczyzny | **206,5 m** ⚠️ (205,8 m w opracowaniu regionalnym) | https://pl.wikipedia.org/wiki/Donas |
| Pradolina Kaszubska (dno) | 5–15 m | https://pl.wikipedia.org/wiki/Ukszta%C5%82towanie_terenu_i_krajobraz_w_Gdyni |
| Centrum Gdańska (Długi Targ) | 4,7 m [NMT]; Żuraw 2,3 m [NMT] | — |
| **Najniższy punkt Polski — Marzęcino** | **−2,2 m** (NMT potwierdza dokładnie −2,2) | https://pl.wikipedia.org/wiki/%C5%BBu%C5%82awy_Wi%C5%9Blane |

⚠️ **Najniższy punkt Polski zmienił się w lipcu 2022.** Obowiązuje **Marzęcino −2,2 m**; dawna wartość Raczki Elbląskie −1,8 m jest nieaktualna (NMT w publikowanych współrzędnych Raczek zwraca tylko −0,2 m, czyli te współrzędne są przybliżone). Żuławy: ~1700 km², z czego **450 km² poniżej poziomu morza**.

**Krawędź wysoczyzny (skarpa) — najbardziej charakterystyczny element rzeźby.** Zmierzony profil [NMT] w Oliwie, w kierunku SE:
`82,9 → 36,8 → 23,7 → 16,5 → 11,2 → 3,7 m` na odcinku 2,6 km.
Do modelu: **spadek ~90–100 m, z czego ~80 m na pierwszych 800 m** — wyraźna, stroma krawędź biegnąca NW–SE nad pasem nadmorskim.

**Punkty orientacyjne (dx/dz = offset lokalny 1:1 względem ARP)**

| Obiekt | lat | lon | Teren | Wysokość obiektu | dx | dz | Od ARP |
|---|---|---|---|---|---|---|---|
| Brzeg Zatoki (Sopot-Karlikowo) | 54.43452 | 18.58513 | 0 m | — | +7717 | −6337 | 10,0 km / 050,6° |
| Sopot — molo | 54.44740 | 18.57937 | 0 m | dł. **511,5 m** | +7343 | −7768 | 10,7 km / 043,3° |
| Cypel Półwyspu Helskiego | 54.59216 | 18.80982 | ~2 m | — | +22 285 | −23 856 | 32,7 km / 042,9° |
| Latarnia morska Hel | 54.60001 | 18.81290 | ~1 m | **41,5 m** | +22 485 | −24 728 | 33,4 km / 042,1° |
| Westerplatte — pomnik | 54.40674 | 18.66719 | 21,1 m (kopiec) | **25 m** ⚠️ | +13 037 | −3250 | 13,5 km / 075,9° |
| Główne Miasto — Żuraw | 54.35056 | 18.65750 | 2,3 m | **30 m** | +12 409 | +2994 | 12,8 km / 103,5° |
| Polsat Plus Arena Gdańsk | 54.38997 | 18.64031 | ~5 m | **45 m**, bryła 236×203 m | +11 295 | −1386 | 11,4 km / 082,9° |
| Port Gdynia | 54.53611 | 18.54083 | 0 m | — | +4845 | −17 627 | 18,3 km / 015,3° |
| Baltic Hub / DCT — dźwigi STS | 54.38242 | 18.71178 | ~2 m | **70 / 82 / 96 m**, wysięgniki do 140 m | +15 929 | −547 | 16,0 km / 087,9° |
| Ujście Martwej Wisły (Nowy Port) | 54.41366 | 18.65892 | 0 m | — | +12 501 | −4019 | 13,2 km / 072,1° |
| Przekop Wisły — ujście (Świbno) | 54.36211 | 18.95191 | 0 m | kanał 7,1 km × 250–400 m | +31 498 | +1710 | 31,6 km / 092,9° |
| Góra Studencka | 54.44229 | 18.46396 | **180 m** | — | −139 | −7200 | 7,2 km / 358,9° |
| Donas | 54.46940 | 18.43610 | **206 m** | — | −1946 | −10 213 | 10,4 km / 349,2° |

⚠️ **Pomnik Obrońców Wybrzeża (Westerplatte):** pl.wiki podaje 25 m *łącznie z kopcem*, en.wiki 25 m pomnika *na* 22-metrowym kopcu (razem ~47 m). **NMT mierzy wierzch kopca na 21,1 m, co wspiera wersję en.wiki** → szczyt ≈ 46 m n.p.m. (https://pl.wikipedia.org/wiki/Pomnik_Obro%C5%84c%C3%B3w_Wybrze%C5%BCa, https://en.wikipedia.org/wiki/Westerplatte_Monument)

**Półwysep Helski:** długość **35 km**; szerokość min. ⚠️ 175 m (pl.wiki) vs 100 m (en.wiki) — przyjąć ~150–175 m; max >3 km przy Helu. Wydmy: publikowane 12,5–24 m, **maksimum w skanie NMT korytarza: 19,8 m** → modelować 5–15 m z kulminacjami ~20 m. (https://pl.wikipedia.org/wiki/Mierzeja_Helska)

**Mierzeja Wiślana:** ⚠️ długość 96 km (pl.wiki) vs 70 km (en.wiki); szerokość 1–2 km; najwyższa wydma Wielbłądzi Grzbiet ⚠️ 56 m (pl) vs 49,5 m (en), a **skan NMT pasa wydmowego daje maksymalnie 43,0 m** → przyjąć 45–50 m, 56 m uznać za niepotwierdzone.

**Rzeki:** Martwa Wisła (dł. 27 km) uchodzi do morza w Nowym Porcie — 13,1 km / 072,1°. Motława wpada do Martwej Wisły przy Głównym Mieście (nabrzeże Żurawia, 12,8 km / 103,5°). Właściwe ujście Wisły to Przekop Wisły pod Świbnem, 31,6 km / 092,9° — **delta aktywnie narasta, współrzędne zmieniają się co roku.**

### 4.2 Poznań (EPPO) — teren naprawdę płaski

**Zakres wysokości do modelu: 50–155 m** (amplituda rzeźby ~100 m, ale rozciągnięta na duży obszar — wrażenie płaskiego krajobrazu).
Źródło: https://pl.wikipedia.org/wiki/Geomorfologia_Poznania — wysoczyzny ~80 m, terasy Warty 53–73 m, dno doliny ~53 m, wał morenowy do ~150 m. Grunt w ARP: **91,2 m [NMT]**.

- **Góra Moraska 153,8 m** (52.48444 / 16.89306) — https://pl.wikipedia.org/wiki/G%C3%B3ra_Moraska; **NMT 153,3 m, potwierdzone**. 8,4 km / 032,7° od ARP.
- **Poziom Warty w Poznaniu:** wodowskaz Poznań-Most Rocha, **zero = 49,54 m** (IMGW, Rocznik Hydrologiczny 2024: https://danepubliczne.imgw.pl/data/dane_pomiarowo_obserwacyjne/Roczniki/Rocznik%20hydrologiczny/Rocznik%20Hydrologiczny%202024.pdf) ⚠️ vs 49,458 m w źródle akademickim. NMT na rzece: 51,0 m → **do gry przyjąć lustro 51 m n.p.m.**

**Warta:** płynie **z południa na północ** przez Poznański Przełom Warty; odcinek miejski ma kurs **010–020°T**, całość ~004°T, dalej skręca na WNW ku Obornikom. Koryto na szerokości EPPO przecina długość 16,947°E. **Najbliższy punkt rzeki: 7,8 km / 094,4° — czyli praktycznie dokładnie na wschód od lotniska.**

**Punkty orientacyjne**

| Obiekt | lat | lon | Teren / lustro | Wysokość obiektu | dx | dz | Od ARP |
|---|---|---|---|---|---|---|---|
| **Jezioro Kierskie** | 52.45278 | 16.79306 | **72,2 m [NMT]** | dł. 4,3 km ⚠️ pow. 285 vs 310 ha; gł. ⚠️ 34,1 vs 37,6 m | −2263 | −3519 | 4,2 km / 327,3° |
| Jezioro Strzeszyńskie | 52.46000 | 16.82194 | 77,5 m [NMT] | 32–33,5 ha | −302 | −4322 | 4,3 km / 356,0° |
| Jezioro Rusałka | 52.42639 | 16.87778 | 69,5 m [NMT] | 36,7 ha, sztuczne (1941–42) | +3489 | −587 | 3,6 km / 080,4° |
| Jezioro Maltańskie | 52.40194 | 16.97056 | 58,2 m [NMT] | 0,64 km², dł. 2,2 km, sztuczne (1952) | +9788 | +2131 | 10,0 km / 102,2° |
| Stadion Poznań (Lech) | 52.39756 | 16.85805 | 83,3 m [NMT] | **56,16 m** → szczyt ≈139 m; 42 837 miejsc | +2149 | +2617 | **3,4 km / 140,6°** |
| Katedra, Ostrów Tumski | 52.41167 | 16.94861 | 56 m | wieże **~62 m** | +8297 | +1049 | 8,4 km / 097,2° |
| Stary Rynek — Ratusz | 52.40833 | 16.93444 | 58,5 m [NMT] | wieża ⚠️ **61 m** (vs 68 m); rynek 141×141 m | +7335 | +1420 | 7,5 km / 100,9° |
| Góra Moraska | 52.48444 | 16.89306 | **154 m** | — | +4526 | −7038 | 8,4 km / 032,7° |
| Rezerwat Meteoryt Morasko | 52.48667 | 16.89500 | ~150 m | 6–7 kraterów, największy **90 m ⌀, 11,5 m gł.**; 54,28 ha | +4658 | −7286 | 8,7 km / 032,6° |
| Andersia Silver (skyline) | 52.40127 | 16.92500 | ~60 m | **117 m** (2026) | +6695 | +2205 | 7,1 km / 108,2° |
| Warta — najbliższy punkt | 52.41568 | 16.94086 | 51 m | — | +7771 | +604 | 7,8 km / 094,4° |

**Skyline Poznania** (https://pl.wikipedia.org/wiki/Lista_najwy%C5%BCszych_budynk%C3%B3w_w_Poznaniu): Andersia Silver **117 m** > Collegium Altum **103,35 m** (ale dach tylko 78,45 m — resztę robi 25-metrowy maszt) > Andersia Tower **102,1 m** (dach 84 m) > Poznań Financial Centre 91 m. ⚠️ „Najwyższy budynek Poznania" jest niejednoznaczny: Collegium Altum wygrywa **tylko dzięki masztowi**, Andersia Tower ma wyższy dach. ⚠️ **Bałtyk ma 67 m, nie 86 m** — wartość 86 m jest niepotwierdzona.
Trzy wieże Andersii stoją w promieniu ~200 m, ok. **7 km / 108°** od lotniska — to jedyna pionowa dominanta w okolicy.

**Wniosek dla krajobrazu:** EPPO to lotnisko „łatwe" — brak rzeźby, brak przeszkód, panorama to pas jezior polodowcowych na N/NW (Kierskie, Strzeszyńskie, Rusałka) i miasto z rzeką na wschodzie.

### 4.3 Warszawa (EPWA) — płasko, ale z najwyższymi przeszkodami

**Zakres wysokości do modelu: 75–122 m (teren naturalny).**
⚠️ **Wikipedia sama sobie przeczy:** artykuł „Warszawa" podaje w treści 75,6 m (brzeg Wisły pod Jabłonną) – 152,0 m (Górka Szczęśliwicka), ale w infoboksie 78–121 m. Rozstrzygnięcie: **152 m to obiekt sztuczny** (gruzowisko powojenne), więc dla terenu naturalnego właściwy zakres to **75–122 m**. (https://pl.wikipedia.org/wiki/Warszawa, https://pl.wikipedia.org/wiki/Geomorfologia_Warszawy)
Grunt w ARP: **104,4 m [NMT]** (AIP 110 m = elewacja lotniska).

- **Poziom Wisły:** wodowskaz Warszawa-Bulwary, **zero = 75,168 m** — ⚠️ **obniżone o 1 m z dniem 1 listopada 2025** (wcześniej 76,17 m). https://www.gov.pl/web/wody-polskie-warszawa/rozpoczynamy-wraz-z-imgw-pib-kampanie-informacyjna-dot-zmiany-na-wodowskazie-warszawa-bulwary. NMT na rzece: 77,5 m → **do gry przyjąć lustro ~77 m n.p.m.**
- **Skarpa Warszawska:** wysokość **6 m → maks. ~25 m**, najwyższa między kościołem św. Anny a Belwederem (kulminacja przy Pałacu Kazimierzowskim); 20–25 m w Śródmieściu; biegnie ~31 km od Kabat po Młociny. https://pl.wikipedia.org/wiki/Skarpa_warszawska
- **Trzy najwyższe wzniesienia Warszawy są sztuczne:** Górka Szczęśliwicka **152,0 m** (gruz wojenny; skan NMT lokalizuje wierzchołek na **152,2 m, 52.20412 / 20.95738** — dokładniej niż Wikipedia), Góra Trzech Szczytów 133,9 m (urobek z metra; ⚠️ National Geographic błędnie nazywa ją naturalną), Kopiec Powstania Warszawskiego 121 m (NMT 119,2 m).
- **Najwyższy punkt naturalny: wydma na os. Groszówka w Wesołej, 122,11 m** — ⚠️ **współrzędne niepotwierdzone**; skan NMT całego pasa wydmowego Wesoła/Rembertów dał maks. 118,1 m przy 52.23857 / 21.23714, ale siatka 450 m jest za rzadka, by trafić w wąski grzbiet. Wartość 122 m pozostaje prawdopodobna, lecz niezweryfikowana.

**Budowle**

| Obiekt | lat | lon | Teren [NMT] | Wysokość | Szczyt n.p.m. | dx | dz | Od ARP |
|---|---|---|---|---|---|---|---|---|
| **Pałac Kultury i Nauki** | 52.23167 | 21.00639 | 116,8 m | ⚠️ **237 m** / 230,68 m / 187,8 m | ≈**354 m** | +2674 | −7317 | **7,8 km / 020,1°** |
| **Varso Tower** | 52.22889 | 21.00000 | 113,9 m | **310 m** (iglica 80 m), dach 230 m | ≈**424 m** | +2238 | −7008 | 7,4 km / 017,7° |
| **Stadion Narodowy** | 52.23944 | 21.04556 | 91,0 m | konstrukcja **70 m**; iglica zawieszona 100 m nad murawą | ≈**189 m** | +5349 | −8180 | **9,8 km / 033,2°** |
| Zamek Królewski / Stare Miasto | 52.24778 | 21.01417 | 102,3 m | wieża ~60 m (szacunek, niepotwierdzone) | — | +3206 | −9107 | 9,7 km / 019,4° |
| Kolumna Zygmunta | 52.24731 | 21.01334 | 105,4 m | **22 m** (posąg 2,75 m) | ≈127 m | — | — | 9,7 km / 019,4° |
| Łazienki Królewskie | 52.21444 | 21.03167 | 86,2 m | park 76 ha | — | +4401 | −5402 | 7,0 km / 039,2° |
| Wilanów | 52.16517 | 21.09052 | 89,0 m | zespół 92,1 ha | — | +8419 | +74 | 8,4 km / 090,5° |
| Lotnisko Babice EPBC | 52.26918 | 20.90722 | 106,3 m (= AIP 106 m) | RWY 10R/28L beton 1300×90 m; 10L/28R trawa 1000×150 m | — | −4097 | −11 485 | 12,2 km / 340,4° |
| Las Kabacki | 52.11611 | 21.05722 | 107,9 m | 903,6 ha | — | +6145 | +5526 | 8,3 km / 131,9° |
| Puszcza Kampinoska | 52.31700 | 20.58300 | 73,1 m (dno) | **385,44 km²**; wydmy do +30 m; maks. 106,2 m (Polana Opaleń) | — | −26 235 | −16 800 | 31,2 km / 302,8° |
| Zalew Zegrzyński | 52.45028 | 21.04139 | lustro **79 m** (NMT 79,1 — zgodne) | 30,3 km², gł. maks. 11 m | +5064 | −31 611 | 32,1 km / 009,1° |
| Górka Szczęśliwicka | 52.20412 | 20.95738 | **152,2 m** | sztuczna | — | −672 | −4255 | 4,3 km / 351,0° |

**Maszty i kominy — realne przeszkody lotnicze**

| Obiekt | AGL | Teren | Szczyt n.p.m. | lat / lon | Od ARP |
|---|---|---|---|---|---|
| **Maszt radiowy Raszyn** | **335 m** | 119 m (NMT 119,9) | ≈**454 m** | 52.07267 / 20.88390 | **11,8 km / 208,8°** |
| Komin EC Kawęczyn | **300 m** | 89,9 m | ≈390 m | 52.26814 / 21.12887 | 15,9 km / 044,1° |
| Komin EC Żerań | 200 m | 83,5 m | ≈284 m | 52.29471 / 20.99334 | — |
| Kominy EC Siekierki (×3) | ~200 m | — | — | 52.187–52.191 / 21.089 | — |

**Maszt Raszyn jest najwyższą konstrukcją w województwie mazowieckim** i stoi 11,8 km na SSW od EPWA — czyli **wprost w rejonie operacji dla RWY 33/15**. Wysokość, współrzędne i wysokość terenu potwierdzone, NMT zgadza się z publikowaną wysokością terenu do 0,9 m. https://pl.wikipedia.org/wiki/Maszt_radiowy_w_Raszynie

⚠️ **Maszt w Konstantynowie (646,38 m) NIE ISTNIEJE** — zawalił się **8 sierpnia 1991**. Nie modelować. https://pl.wikipedia.org/wiki/Maszt_radiowy_w_Konstantynowie

⚠️ **PKiN ma trzy uzasadnione wysokości:** 237 m (z podstawą anteny z 1994), 230,68 m (wartość CTBUH, używana w rankingach), 187,8 m (do dachu), 167,68 m (bez iglicy). W module danych przyjęto **237 m** — trzymać się jednej konsekwentnie.

⚠️ Najwyższą **konstrukcją** Warszawy nie jest budynek, tylko **komin Kawęczyn (300 m)**. Najwyższe budynki: Varso 310 m > PKiN 230,7 m > Warsaw Spire A 220 m > Warsaw Unit 200,7 m > Skyliner 195,1 m > Złota 44 192 m.

**Kierunki od ARP EPWA:** Wisła **8,6 km / 043,2°**, PKiN **7,8 km / 020,0°**, Stadion Narodowy **9,8 km / 033,1°**. Całe miasto leży zatem w wycinku **N–NE** od lotniska — podejście do RWY 33 (kurs 331,75°, czyli lot na NW) prowadzi **z dala od centrum**, co jest dokładnie powodem, dla którego AIP preferuje ten kierunek do lądowań.

---

## 5. Warianty skali

Skalowane są **wyłącznie położenia lotnisk** (`x`, `z`). Geometria lotnisk (długość/szerokość pasa, elewacja, kursy, `flatRadius`) oraz offsety punktów orientacyjnych pozostają **1:1**.

### 5.1 Współrzędne

| Lotnisko | 1:1 | 1:3 | 1:6 |
|---|---|---|---|
| **EPGD** | x = −19 562, z = −153 384 | x = −6521, z = −51 128 | x = −3260, z = −25 564 |
| **EPPO** | x = −131 276, z = +62 601 | x = −43 759, z = +20 867 | x = −21 879, z = +10 433 |
| **EPWA** | x = +150 839, z = +90 784 | x = +50 280, z = +30 261 | x = +25 140, z = +15 131 |

### 5.2 Rozmiar mapy i czasy przelotu

| | **1:1** | **1:3** | **1:6** |
|---|---|---|---|
| Rozpiętość X | 282,11 km | 94,04 km | 47,02 km |
| Rozpiętość Z | 244,17 km | 81,39 km | 40,69 km |
| **Bok mapy kwadratowej (margines 15 km)** | **312,11 km** | **124,04 km** | **77,02 km** |
| Mapa prostokątna (margines 15 km) | 312,11 × 274,17 km | 124,04 × 111,39 km | 77,02 × 70,69 km |
| Środek bbox (x, z) | (9781, −31 300) | (3260, −10 433) | (1630, −5217) |
| Powierzchnia mapy kwadratowej | ~97 400 km² | ~15 400 km² | ~5900 km² |

| Trasa | 1:1 | 1:3 | 1:6 |
|---|---|---|---|
| EPGD–EPPO | 243,17 km | 81,06 km | 40,53 km |
| EPGD–EPWA **(najdłuższa)** | **297,75 km** | **99,25 km** | **49,62 km** |
| EPPO–EPWA | 283,52 km | 94,51 km | 47,25 km |

**Czasy przelotu na najdłuższej trasie (EPGD–EPWA):**

| Prędkość | 1:1 | 1:3 | 1:6 |
|---|---|---|---|
| **220 m/s** (792 km/h) | **22 min 33 s** | **7 min 31 s** | **3 min 46 s** |
| **150 m/s** (540 km/h) | **33 min 05 s** | **11 min 02 s** | **5 min 31 s** |

Czasy na pozostałych trasach:

| Trasa | 1:1 @220 | 1:1 @150 | 1:3 @220 | 1:3 @150 | 1:6 @220 | 1:6 @150 |
|---|---|---|---|---|---|---|
| EPGD–EPPO | 18:25 | 27:01 | 6:08 | 9:00 | 3:04 | 4:30 |
| EPGD–EPWA | 22:33 | 33:05 | 7:31 | 11:02 | 3:46 | 5:31 |
| EPPO–EPWA | 21:29 | 31:30 | 7:10 | 10:30 | 3:35 | 5:15 |

*(Czasy to czysty przelot po linii prostej na prędkości przelotowej — bez startu, wznoszenia, zniżania i podejścia. Realnie doliczyć 6–10 min na lot.)*

---

## 6. REKOMENDACJA SKALI: **1:3**

### Uzasadnienie 1 — czas przelotu

| Skala | 220 m/s | 150 m/s | Ocena |
|---|---|---|---|
| 1:1 | 22:33 | 33:05 | **Za długo.** Pół godziny lotu po prostej bez żadnego zdarzenia to nie gameplay, to wygaszacz ekranu. Przy 150 m/s gracz czekałby 33 minuty na jedno lądowanie. |
| **1:3** | **7:31** | **11:02** | **Trafione.** Lot z pełnym profilem (start, wznoszenie, przelot, zniżanie, podejście) zamyka się w **10–18 minut** — długość jednej sesji, jednego „zadania". Jest czas poczuć przelot, ale nie ma czasu się znudzić. |
| 1:6 | 3:46 | 5:31 | **Za krótko.** Przy 220 m/s samolot ledwo osiągnie wysokość przelotową, zanim trzeba zaczynać zniżanie. Faza przelotu praktycznie znika. |

### Uzasadnienie 2 — kolizja krajobrazów (argument rozstrzygający)

Punkty orientacyjne są w skali 1:1, więc każde lotnisko ma wokół siebie „pierścień krajobrazu" o stałym promieniu:
- **EPGD: 33,4 km** (latarnia na Helu)
- **EPWA: 32,1 km** (Zalew Zegrzyński, Puszcza Kampinoska 31,2 km)
- **EPPO: 10,0 km** (Jezioro Maltańskie)

| Para | Wymagany odstęp | 1:3 — odległość | 1:6 — odległość |
|---|---|---|---|
| EPGD–EPWA | 33,4 + 32,1 = **65,5 km** | 99,25 km ✅ (zapas 34 km) | 49,62 km ❌ **nachodzą o 16 km** |
| EPGD–EPPO | 33,4 + 10,0 = **43,4 km** | 81,06 km ✅ (zapas 38 km) | 40,53 km ❌ **nachodzą o 3 km** |
| EPPO–EPWA | 10,0 + 32,1 = **42,1 km** | 94,51 km ✅ | 47,25 km ✅ (ledwo) |

**Przy 1:6 Półwysep Helski wchodziłby na Puszczę Kampinoską, a Zalew Zegrzyński na przedmieścia Poznania.** To dyskwalifikuje skalę 1:6, o ile nie zrezygnuje się z dalszych punktów orientacyjnych albo nie zacznie ich skalować — a wtedy Hel znalazłby się 5,5 km od Gdańska, co wygląda absurdalnie z powietrza.

### Uzasadnienie 3 — rozmiar mapy

124 × 124 km to **~15 400 km²** terenu do wygenerowania. Przy 1:1 byłoby to 97 400 km² (6,3×) — przy heightmapie 10 m/px to różnica między teksturą 12 400² a 31 200² pikseli. 1:3 mieści się w budżecie, 1:1 wymusza streaming terenu.

### Werdykt

> **Rekomendacja: skala 1:3, mapa kwadratowa 124 × 124 km, prędkość przelotowa bliżej 220 m/s.**
> Trasy 81–99 km, przeloty 6–11 minut, krajobrazy lokalne w pełnej skali 1:1 bez nakładania się.
> `AIRPORTS_1_3` jest w module danych wyeksportowany jako domyślne `AIRPORTS`.

Jeśli gra ma mieć tryb „realistyczny" (nawigacja, planowanie paliwa, procedury IFR), `AIRPORTS_1_1` zostaje gotowe do włączenia jednym przypisaniem — moduł eksportuje wszystkie trzy warianty.

---

## 7. Lista rzeczy NIEPOTWIERDZONYCH

| # | Pozycja | Status | Najlepsze oszacowanie |
|---|---|---|---|
| 1 | **Preferencyjny kierunek *lądowania* na EPGD** | AIP AD 2.21 podaje kolejność tylko dla **startów** (1. RWY 29, 2. RWY 11). Dla lądowań brak jawnej listy. | **RWY 29** — wnioskowane z faktu, że ILS CAT IIIB jest wyłącznie na tym kierunku. Wysoka pewność, ale to wniosek, nie cytat. |
| 2 | **ILS na EPPO** | Nie pobrałem sekcji AD 2.19 dla EPPO. | Nie oszacowano. Pole oznaczone w module jako niepotwierdzone. Do sprawdzenia w AD 2 EPPO 1. |
| 3 | **Wysokość wieży Zamku Królewskiego w Warszawie** | Niepotwierdzona. | ~60 m (szacunek). |
| 4 | **Wysokość Twierdzy Wisłoujście** | Niepotwierdzona. | ~22–25 m (szacunek). |
| 5 | **Współrzędne najwyższego naturalnego punktu Warszawy** (wydma Groszówka, 122,11 m) | Wysokość podana przez źródło wiki-fandom; współrzędne nieznane. Skan NMT (siatka 450 m) dał maks. 118,1 m przy 52.23857/21.23714 — za rzadka siatka na wąski grzbiet. | 122 m prawdopodobne; użyć 52.2386 / 21.2371 jako przybliżenia. |
| 6 | **Najwyższa wydma Mierzei Wiślanej** | Konflikt: 56 m (pl.wiki) vs 49,5 m (en.wiki) vs **43,0 m** (skan NMT). | **45–50 m.** Wartość 56 m uznać za niepotwierdzoną. |
| 7 | **Minimalna szerokość Półwyspu Helskiego** | Konflikt: 175 m (pl.wiki) / 150 m / 100 m (en.wiki). | **~150–175 m.** |
| 8 | **Długość Mierzei Wiślanej** | Konflikt: 96 km (pl.wiki) vs 70 km (en.wiki). | Rozbieżność prawdopodobnie wynika z tego, czy liczy się część rosyjską. |
| 9 | **Wysokość Donasu** | 206,5 m (pl.wiki) vs 205,8 m (opracowanie regionalne). | Różnica 0,7 m — nieistotna. Przyjęto 206 m. |
| 10 | **Wysokość PKiN** | Trzy uzasadnione wartości: 237 / 230,68 / 187,8 m. | Przyjęto **237 m** (z podstawą anteny). Nie jest to „błąd" — zależy od definicji. |
| 11 | **Wieża ratusza w Poznaniu** | 61 m vs 68 m. | Przyjęto **61 m**. |
| 12 | **Powierzchnia i głębokość Jeziora Kierskiego** | 285 vs 310 ha; 34,1 vs 37,6 m. | Nie rozstrzygnięto. Do gry nieistotne — lustro wody 72,2 m [NMT] jest pewne. |
| 13 | **Zakres wysokości Warszawy wg Wikipedii** | Artykuł sam sobie przeczy: 75,6–152,0 m w treści vs 78–121 m w infoboksie. | Rozstrzygnięto: **75–122 m teren naturalny**; 152 m to sztuczna Górka Szczęśliwicka. |
| 14 | **Wysokość RTCN Łosice** | 313 vs 297 m. | Nieistotne — 124 km od EPWA, poza mapą nawet przy 1:1. |
| 15 | **Pas trawiasty 02/20 na EPPO** | Wymieniony przez OurAirports jako zamknięty; **nieobecny w AIP AD 2.12**. | Traktować jako nieczynny — nie modelować jako drogi startowej. |

### Rzeczy pozytywnie zweryfikowane (dla kontrastu)

- Wszystkie kursy TRUE, wymiary, nawierzchnie, współrzędne ARP i progów — **AIP Polska AIRAC 10-26**, dodatkowo zweryfikowane krzyżowo przez przeliczenie azymutów i odległości między progami (sekcja 1.5, zgodność do 0,01°).
- Deklinacja magnetyczna dla każdego lotniska — wprost z AIP AD 2.2.
- Preferencyjny system pasów EPPO i EPWA — cytat wprost z AIP AD 2.21, dla przylotów i odlotów.
- Progi przesunięte EPWA (501 m i 661 m) — potwierdzone niezależnie przez zgodność liczonych odległości między progami z deklarowanymi LDA.
- Wysokości terenu [NMT] — państwowy LIDAR; tam gdzie istniała wartość publikowana (Góra Moraska, Jez. Kierskie, Jez. Strzeszyńskie, Zalew Zegrzyński, grunt EPBC, Marzęcino), NMT zgadza się z nią do 0,3–0,9 m, co waliduje metodę dla pozostałych odczytów.
- Maszt w Konstantynowie — potwierdzone, że **nie istnieje** od 1991.

---

## 8. Jak użyć modułu `lotniska-dane.js`

```js
import { AIRPORTS, AIRPORTS_1_1, AIRPORTS_1_3, AIRPORTS_1_6,
         LANDMARKS, PROJECTION, projectLatLon, scaleAirports } from './lotniska-dane.js';

// AIRPORTS === AIRPORTS_1_3 (wariant rekomendowany)

// dowolny punkt geograficzny -> świat gry
const { x, z } = projectLatLon(54.6, 18.8, 1/3);

// punkt orientacyjny -> świat gry (offsety lokalne NIE są skalowane)
const gd = AIRPORTS.find(a => a.id === 'EPGD');
for (const lm of LANDMARKS.EPGD) {
  placeObject(gd.x + lm.dx, lm.elevation, gd.z + lm.dz, lm);
}
```

Moduł zachowuje pełny kształt obiektów z `src/airports.js` (`id, name, city, x, z, elevation, heading, runwayLength, runwayWidth, flatRadius, color`) i dokłada: `icao, iata, lat, lon, runwayDesignators, headingTrue, primaryRunway, magneticVariation, terrainElevationRange, runways[]`.

**Weryfikacja:** `node --check lotniska-dane.js` przechodzi; moduł importuje się poprawnie, a `projectLatLon()` odtwarza zapisane na sztywno `x`/`z` z dokładnością do 1 m (błąd zaokrąglenia).

### Dwie pułapki przy wklejaniu

1. **Nie używaj `runwayLabel(heading)` do wyświetlania numeru pasa.** Dla EPPO (heading TRUE 287,56°) zwróci „29" zamiast „28". Używaj `primaryRunway` / `runwayDesignators`.
2. **Elewacja z AIP to nie wysokość terenu w ARP.** Różnica 6–12 m (sekcja 4). Wypłaszcz teren do `elevation` w promieniu `flatRadius`, inaczej pas zawiśnie nad gruntem albo się w nim utopi.
