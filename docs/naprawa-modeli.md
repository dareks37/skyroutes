# Naprawa geometrii modeli samolotów (`src/aircraft.js`, `src/cameraRig.js`)

Zgłoszenie gracza: *„Samolot wygląda jak ołówek. Pomiędzy kokpitem pilota a częścią
pasażerską jest jakby dziura. Ogon też się dobrze nie skleja z resztą kadłuba.
W Antonowie boczne silniki są poza skrzydłami."*

Zmienione pliki: **tylko** `src/aircraft.js` i `src/cameraRig.js` (sekcja budowy modelu
3D, wymiary geometryczne i punkt kamery kokpitu). Pola `perf` — w tym `spoilerDrag`
i `reverseEfficiency` — **nietknięte**.

---

## 1. Weryfikacja zgłoszonych pomiarów

Wszystkie liczby odtworzone własnym skryptem na prawdziwym `three@0.171`
(budowa modelu + raycasting + odległość punkt–trójkąt).

| Zgłoszone | Zmierzone PRZED | Werdykt |
|---|---|---|
| Dziura dziób↔kadłub: An-225 5,0 m / A380 5,0 m / B737 3,0 m | **5,00 / 5,00 / 3,00 m** | potwierdzone |
| Przyczyna: `half - noseLen - bodyLen/2` zamiast `-half + noseLen + bodyLen/2` | potwierdzone — kadłub przesunięty o `2·noseLen` w stronę ogona, na drugim końcu wchodził w stożek ogona o te same 5,0/5,0/3,0 m | potwierdzone |
| Uskok na styku ogona: An-225 1,54 m (`radius·0.35`) | **1,458 m** zmierzone promieniem ±0,34 m od styku (analitycznie dokładnie `0.35·R` = 1,54 m); A380 0,871 m, B737 0,636 m | potwierdzone |
| An-225: zewnętrzny silnik na 47,5 m przy skrzydle kończącym się na 44 m | **47,52 m vs 44,00 m** (108 % półrozpiętości) | potwierdzone |
| Dziób jako prosty stożek `0.18·R → R` | potwierdzone | potwierdzone |
| Kamera kokpitu 2 mm nad poszyciem, 12 % (A380) – 19 % (B737) kadru | **A380 12,7 %, An-225 14,1 %, B737 20,4 %** (siatka 96×54 promieni, FOV 70°, 16:9) | potwierdzone (B737 20,4 %, nie 19 %) |

### Korekty i znaleziska dodatkowe (nie były w zgłoszeniu)

| Problem | PRZED |
|---|---|
| **Koła nie dotykały ziemi.** `strutLen = gear.height - radius - wheelR` wychodziło ujemne dla An-225 (−0,08 m) i A380 (0,05 m) | najniższy punkt An-225 −5,13 m przy `gear.height` 5,20; A380 −4,78 przy 5,00; B737 **−3,49 przy 2,60 — silnik 0,89 m POD betonem** |
| Zasięg bryły nie zgadzał się z deklaracją | An-225 86,54 m zamiast 84 i 99,32 m rozpiętości zamiast 88; A380 77,28/81,34; B737 41,42/36,87 |
| Liczba materiałów (nowy `MeshStandardMaterial` na każdy silnik w pętli) | An-225 **22** materiały, A380 18, B737 14 |
| Tylko 3 z 8 punktów kontaktu `physics.js` leżało na bryle | podwozie 0,35–0,89 m od najbliższej powierzchni |

Pomiar „zewnętrzny silnik na 60–70 % półrozpiętości" ze zgłoszenia **koryguję**:
na rysunkach technicznych zewnętrzna gondola siedzi na **45–55 %** półrozpiętości
(B737-800 ok. 33 %, A380 ok. 54 %, An-225 ok. 45 %). 60–70 % to już obszar lotki.
Zapas do końcówki i tak wychodzi ogromny (12–24 m), więc warunek ze zgłoszenia
jest spełniony z nawiązką.

---

## 2. Co zostało zmienione i dlaczego

### 2.1. Kadłub: jedna bryła obrotowa zamiast trzech walców

Trzy osobne `CylinderGeometry` (dziób / kadłub / ogon) dawały się rozjechać — i rozjechały.
Teraz cały kadłub to **jedna `LatheGeometry`** zbudowana z ciągłej funkcji promienia
`radiusAt(z)`; nie ma jak powstać szczelina, bo nie ma szwu.

```
dziób  z ∈ [−L/2, −L/2+noseLen] :  r = R·(1 − (1−u)²)^0.55      (ogiwa)
walec  z ∈ [...]                :  r = R
ogon   z ∈ [L/2−tailLen, L/2]   :  r = R·(1−s) + 0.12·R·s,  s = v^1.45
```

Wykładniki dobrane tak, by **pochodna promienia na obu stykach była zerowa**
(zmierzone: 0,0003–0,0004 przed stykiem dziób|walec, −0,010 za stykiem walec|ogon
— to już nachylenie samego stożka, nie uskok).

### 2.2. Uskok ogona — wybór rozwiązania

Do wyboru było: (a) stopniowe unoszenie osi na długości stożka, (b) brak uniesienia.
**Wybrałem (a)** — bo brak zadarcia to geometrycznie fałsz: każdy samolot transportowy
ma zadarty tył, żeby przy rotacji nie szorować ogonem o pas, a `physics.js` ma wprost
punkt kontaktu „ogon" z tolerancją `gear.height·0.6` — model bez zadarcia wyglądałby
jak sklejony z rury.

Uniesienie liczy **smoothstep** `up(v) = 0.45·R·v²·(3−2v)`, który ma `up(0)=0`
**oraz** `up'(0)=0`. Zero uskoku i zero załamania stycznej:

| An-225, przekrój | góra | dół | oś | promień |
|---|---|---|---|---|
| styk walec\|ogon (z=28,0) | 4,40 | −4,40 | 0,00 | 4,40 |
| ogon 35 % (z=32,9) | 4,11 | −2,95 | 0,58 | 3,53 |
| ogon 65 % (z=37,1) | 3,74 | −0,91 | 1,41 | 2,32 |
| końcówka (z=41,85) | 2,57 | 1,39 | 1,98 | 0,59 |

Górna linia opada monotonicznie, dolna się podnosi — czyli dokładnie sylwetka
tylnej części kadłuba samolotu transportowego. Końcówka domknięta ciemnym krążkiem
(wylot APU), żeby nie było dziury od tyłu.

### 2.3. Dziób jak ogiwa, nie ołówek

`r = R·(1 − (1−u)²)^0.55` — w `u=1` pochodna zero (gładka styczność z walcem),
w `u=0` pochodna nieskończona (zaokrąglona kopuła radaru, nie ostrze). Przekroje
An-225: 0,77 m → 3,73 m → 4,40 m na 9 metrach długości dzioba. Stare `0.18·R → R`
dawało liniowy stożek i stąd „ołówek".

Próbkowanie przekrojów jest **kosinusowe** (gęsto przy czubku, rzadko na walcu),
więc kopuła jest gładka bez marnowania trójkątów.

### 2.4. Okna, owiewka kabiny i pas malowania leżą NA poszyciu

Były prostopadłościanami wstawianymi „na oko" (`x = ±0.97·R`). Przy ogiwie natychmiast
by tonęły albo sterczały. Teraz liczy je `buildHullPatch()` z **tego samego profilu
kadłuba**, uniesiony o 1,5–2 cm wzdłuż normalnej — przylegają idealnie przy każdej
średnicy i na dowolnej stacji, także w zadartym ogonie.

### 2.5. Silniki

* `engines.spanFrac` — **nowe, czytelne pole: ułamek PÓŁrozpiętości (0..1)**.
* Wzór: `x = (span/2) · spanFrac` (mnożnik ×2 zniknął).
* Wartości z rysunków technicznych: An-225 `[0.20, 0.325, 0.45]` (6 szt. = 3 pary),
  A380 `[0.30, 0.54]` (4 szt.), B737 `[0.33]` (2 szt.).
* Gondole wiszą **pod** skrzydłem i **przed** krawędzią natarcia; `z` liczony z faktycznym
  skosem `wing.sweep` w danym przekroju (85 % gondoli przed krawędzią natarcia).
* Gondola to `LatheGeometry` o profilu **wlot szerszy niż wylot** (1,00 R → 0,68 R),
  z wargą wlotu, tarczą wentylatora i dyszą.
* **B737** ma spód gondoli ścięty (`y < −0.45R` ściskane ×0,55) — „chomikowy policzek" CFM56.
* Pylon to teraz trapez faktycznie rozpięty między grzbietem gondoli a spodem płata
  (zanurzony w obu), a nie wiszący prostopadłościan.

Zmienione wymiary silników (żeby mieściły się realistycznie): An-225 `radius` 2,0 → **1,55**
(D-18T ma gondolę ok. 2,8 m średnicy), `length` 7,5 → **7,0**; B737 `radius` 1,3 → **1,0**
(CFM56-7B). A380 bez zmian (1,8 m to prawidłowa gondola Trent 900).

### 2.6. Podwozie — koła wreszcie stoją na betonie

Stary wzór `strutLen = gear.height − radius − wheelR` nie uwzględniał, że goleń mocuje się
na `−0.85·R`, a nie w osi kadłuba. Teraz goleń jest **walcem rozpiętym między punktem
mocowania w kadłubie a punktem kontaktu**, więc z definicji kończy się na `−gear.height`.
Golenie główne są skośne (góra przy burcie, dół pod punktem kontaktu `±1.5·R`) — inaczej
wisiałyby w powietrzu obok kadłuba.

Wózki są ciasne (koła na `±0.62·r` i `±0.95·r` od punktu kontaktu), żeby punkt kolizji
z `physics.js` leżał praktycznie na oponie.

**`b737.gear.height` zmienione 2,6 → 3,1 m.** Przy 2,6 m żadna sensowna gondola CFM56 nie
mieściła się pod skrzydłem (stary model miał silnik 0,89 m pod poziomem pasa). Realny
737-800 ma oś kadłuba ok. 3,1 m nad betonem i ok. 0,45 m prześwitu pod gondolą — i dokładnie
tyle teraz wychodzi.

**`an225.wing.y` zmienione 2,6 → 3,4 m** — An-225 jest górnopłatem, skrzydło ma siedzieć
na grzbiecie kadłuba (`R` = 4,4). Przy okazji daje to miejsce na sześć gondoli.
Dla górnopłata model dokłada **boczne owiewki podwozia** przy kadłubie (An-225 chowa koła
w kadłubie, nie w owiewce skrzydłowej).

### 2.7. Usterzenie — nic nie wystaje poza `body.length`

`physics.js` liczy punkt „ogon" z `body.length`, więc bryła nie może być dłuższa od deklaracji.

* `hstabZ = L/2 − max(rootChord, sweep + tipChord)` — u A380 i B737 krawędź spływu statecznika
  jest skośna **do tyłu**, więc o wysunięciu decyduje końcówka, nie nasada (to kosztowało
  +0,80 m u A380 i +0,30 m u B737, zanim poprawiłem).
* Ster kierunku ma **ujemny skos** `−0.1084·chord`, dzięki czemu jego krawędź spływu pokrywa
  się z krawędzią spływu statecznika (u góry pochyloną do przodu) i nie wychodzi za ogon.

### 2.8. Pozostałe elementy jakości

| Element | Co zrobiono |
|---|---|
| Cieniowanie | kadłub i gondole: `computeVertexNormals()` + gładki materiał; płaty, pylony, powierzchnie sterowe: `flatShading: true` (ostre krawędzie bez uśredniania normalnych przez naroże) |
| Końcówki skrzydeł | zaokrąglone łukiem `x = h − d·t²` (4 punkty), **ale wierzchołek krawędzi natarcia zostaje dokładnie w `(±span/2, sweep)`** — to punkt kontaktu z `physics.js` |
| Owiewka skrzydło↔kadłub | elipsoida (10×6) — brzuszna dla dolnopłatów, grzbietowa dla An-225 |
| Lotki / klapy / stery | `buildControlStrip()` — paski w ciemniejszym odcieniu, wtopione w płat (lotki 62–92 % półrozpiętości, klapy 18–55 %, stery wysokości, ster kierunku) |
| Winglety i światła nawigacyjne | przesunięte do środka o własny promień/grubość, żeby bryła nie przekraczała `wing.span` |
| Materiały | tworzone **raz** na model (było: nowy materiał na każdy silnik) — 22 → 13 |
| A380 | przekrój owalny (×1,06 w pionie, ×0,97 w poziomie) + dwa rzędy okien = dwa pokłady |
| An-225 | górnopłat, podwójne usterzenie (bez zmian w `fin`), 6 gondoli, owiewki podwozia, brak wingletów |

### 2.9. Kamera kokpitu (`cameraRig.js`)

```
PRZED:  (0, R·0.55, −L/2 + noseLen·0.45)
PO:     (0, R·0.42, −L/2 + noseLen·0.58)
```

Punkt siedzi **wewnątrz kabiny**: nieco nad podłogą i za owiewką kabiny, która obejmuje
30–80 % długości dzioba. Poszycie jest wtedy odwrócone tyłem do kamery i odrzucane przez
backface culling (`THREE.FrontSide`), więc w kadrze zostaje sam świat. Jedyne, co widać,
to **kopuła radaru na samym czubku dzioba, u dołu kadru** — 0,2–0,35 % powierzchni,
czyli dokładnie ten pożądany punkt odniesienia skali.

Wartości wyniesione do stałych `COCKPIT_EYE_Y` / `COCKPIT_EYE_Z` z komentarzem.

---

## 3. Tabele weryfikacyjne

Metoda: budowa wszystkich trzech modeli na prawdziwym `three@0.171` w Node, `Box3`,
`Raycaster` (z poszanowaniem `material.side`, tak jak renderer) i dokładna odległość
punkt–trójkąt. Skrypty: patrz sekcja 6.

### 3.1. Zasięg bryły vs deklaracja i wysokość nad ziemią

| | `body.length` | bbox Z PRZED | bbox Z PO | `wing.span` | bbox X PRZED | bbox X PO | `gear.height` | najniższy pkt PRZED | najniższy pkt PO |
|---|---|---|---|---|---|---|---|---|---|
| An-225 | 84,00 | 86,54 (+2,54) | **84,00 (±0,00)** | 88,00 | 99,32 (+11,32) | **88,00 (±0,00)** | 5,20 | −5,13 (+0,07) | **−5,20 (±0,00)** |
| A380 | 73,00 | 77,28 (+4,28) | **73,00 (±0,00)** | 80,00 | 81,34 (+1,34) | **80,00 (±0,00)** | 5,00 | −4,78 (+0,22) | **−5,00 (±0,00)** |
| B737 | 39,00 | 41,42 (+2,42) | **39,00 (±0,00)** | 36,00 | 36,87 (+0,87) | **36,00 (±0,00)** | 3,10¹ | −3,49 (−0,89) | **−3,10 (±0,00)** |

¹ `b737.gear.height` podniesione z 2,6 do 3,1 — patrz 2.6.
Zakres Z po naprawie to dokładnie `[−L/2, +L/2]`, zakres X dokładnie `[−span/2, +span/2]`.
Najniższy punkt modelu = `−gear.height` co do centymetra: koła dotykają ziemi i nic nie
jest pod nimi.

### 3.2. Ciągłość kadłuba

| | dziury PRZED | uskok walec\|ogon PRZED | dziury PO | uskok dziób\|walec PO | uskok walec\|ogon PO |
|---|---|---|---|---|---|
| An-225 | **5,00 m** (z = −33,0 … −28,0) | 1,458 m | **brak** | 0,018 m | 0,020 m |
| A380 | **5,00 m** (z = −28,5 … −23,5) | 0,871 m | **brak** | 0,017 m | 0,020 m |
| B737 | **3,00 m** (z = −14,5 … −11,5) | 0,636 m | **brak** | 0,006 m | 0,007 m |

Skan: 1201 promieni z góry w dół wzdłuż całej osi Z. „Uskok" po naprawie to różnica
wysokości profilu między próbkami odległymi o `0.008·L` od siebie — czyli normalne
nachylenie powierzchni, a nie schodek (0,02 m na 0,67 m dystansu = nachylenie 1,7°).
Zachodzenia (kadłub wchodzący w ogon) też nie ma — jest jedna bryła.

### 3.3. Silniki

| | półrozpiętość | `spanFrac` | pozycje X PRZED | pozycje X PO | zapas do końcówki PO |
|---|---|---|---|---|---|
| An-225 | 44,00 | 0,20 / 0,325 / 0,45 | 19,36 / 33,44 / **47,52 (108 %!)** | 8,80 / 14,30 / 19,80 (20 / 33 / 45 %) | **24,20 m** |
| A380 | 40,00 | 0,30 / 0,54 | 20,80 / 37,60 (94 %) | 12,00 / 21,60 (30 / 54 %) | **18,40 m** |
| B737 | 18,00 | 0,33 | 10,80 (60 %) | 5,94 (33 %) | **12,06 m** |

Prześwity (gondola vs skrzydło i beton):

| | oś gondoli y | góra gondoli | spód płata | dół gondoli | prześwit nad betonem |
|---|---|---|---|---|---|
| An-225 | 1,00 | 2,55 | 2,88 | −0,55 | **4,65 m** |
| A380 | −2,20 | −0,40 | −0,13 | −4,00 | **1,00 m** |
| B737 | −1,90 | −0,90 | −0,86 | −2,65 (ścięty spód) | **0,45 m** |

Żadna gondola nie przebija górnej powierzchni płata ani nie wchodzi pod poziom pasa.

### 3.4. Koszt siatki

| | trójkąty PRZED | trójkąty PO | materiały PRZED | materiały PO |
|---|---|---|---|---|
| An-225 (6 silników, 18 kół) | 3 740 | **2 650** | 22 | **13** |
| A380 (4 silniki, 10 kół) | 3 124 | **2 490** | 18 | **13** |
| B737 (2 silniki, 6 kół) | 1 808 | **1 714** | 14 | **13** |

Budżet „taniej niż 2–3 tysiące trójkątów" dotrzymany, i to przy znacznie bogatszym
modelu. Gęstości sterują stałe `HULL_SEG = 16`, `WHEEL_SEG = 8`, `STRUT_SEG = 6`
oraz liczba segmentów gondoli (10 przy trzech parach silników, 12 przy jednej/dwóch).

### 3.5. Punkty kontaktu z `physics.js`

Wywołane realnie: `new FlightModel(spec)` → `fm.contactPoints`, a potem dokładna
odległość punkt–trójkąt do całej bryły modelu.

| Punkt | tol | An-225 PRZED | An-225 PO | A380 PRZED | A380 PO | B737 PRZED | B737 PO |
|---|---|---|---|---|---|---|---|
| podwozie przednie | 0 | 0,887 | **0,191** | 0,847 | **0,184** | 0,430 | **0,114** |
| podwozie główne L/P | 0 | 0,771 | **0,412** | 0,724 | **0,397** | 0,348 | **0,142** |
| dziób | 0 | 0,000 | **0,000** | 0,000 | **0,000** | 0,000 | **0,000** |
| końcówki skrzydeł | 1 | 0,000 | **0,000** | 0,000 | **0,000** | 0,000 | **0,000** |
| ogon | `gear.h·0.6` | 0,600 | 0,600 ᴵ | 0,540 | 0,540 ᴵ | 0,230 | 0,230 ᴵ |
| spód kadłuba | 0 | 0,000 | **0,000** | 0,269 | 0,076 ᴵ | 0,000 | **0,000** |

ᴵ = punkt leży **wewnątrz** zamkniętej bryły kadłuba (sprawdzone parzystością przecięć
promienia), a nie w powietrzu — odległość to dystans do ścianki od środka, co dla punktu
kolizji jest w porządku. U A380 bierze się to z owalnego przekroju dwupokładowca
(spód jest na `−1.06·R`, a `physics.js` stawia punkt na `−R`).

Reszta punktów leży **na powierzchni** (0,000 m) albo na oponie (0,11–0,41 m — tyle,
ile wynosi półrozstaw kół wokół punktu kontaktu). Żaden punkt nie wisi w powietrzu.

### 3.6. Kadr z kamery kokpitu

96 × 54 promieni, FOV 70°, proporcje 16:9, backface culling jak w rendererze.

| | offset PRZED | zasłonięte PRZED | offset PO | zasłonięte PO |
|---|---|---|---|---|
| An-225 | (0; 2,42; −37,95) | **14,1 %** | (0; 1,85; −36,78) | **0,31 %** |
| A380 | (0; 2,25; −32,90) | **12,7 %** | (0; 1,72; −31,86) | **0,35 %** |
| B737 | (0; 1,04; −17,25) | **20,4 %** | (0; 0,80; −16,60) | **0,23 %** |

To, co zostało w kadrze, to wyłącznie kopuła radaru na czubku dzioba, u dołu ekranu.

---

## 4. Wpływ na `physics.js` i `vfx.js` (plików NIE zmieniałem)

### 4.1. Znaczenie pól — zachowane

**Żadne istniejące pole nie zmieniło znaczenia.** W szczególności `engines.positions`
nadal oznacza ułamek **pełnej** rozpiętości i nadal jest tablicą o długości równej
liczbie par silników. Jest teraz **getterem** liczonym z nowego `engines.spanFrac`:

```js
engines: {
  spanFrac: [0.20, 0.325, 0.45],          // ułamek PÓŁrozpiętości — źródło prawdy
  get positions() { return this.spanFrac.map((f) => f / 2); },  // @deprecated
  ...
}
```

Dzięki temu wzór z `vfx.js` (`ex = halfSpan * positions[i] * 2`) daje **dokładnie** te same
pozycje co model — zweryfikowane numerycznie, maksymalny rozjazd `0.000000 m` dla wszystkich
trzech maszyn i wszystkich 12 gondoli. `audio.js` (`positions.length` → liczba par) też
działa bez zmian: 3 / 2 / 1 pary.

> Gdybym po prostu przedefiniował `positions` na ułamek półrozpiętości, `vfx.js` zacząłby
> emitować smugi z podwójnej odległości od osi — czyli **spoza** końcówek skrzydeł.
> Getter załatwia jednocześnie czytelność (`spanFrac` 0..1) i zgodność wsteczną.

### 4.2. Pola, których WARTOŚCI się zmieniły

| Pole | Było | Jest | Skutek w `physics.js` | Skutek w `vfx.js` |
|---|---|---|---|---|
| `b737.gear.height` | 2,6 | **3,1** | wszystkie punkty podwozia 0,5 m niżej; `placeOnRunway()` stawia maszynę 0,5 m wyżej; tolerancja punktu „ogon" rośnie z 1,56 do 1,86 m | kotwica kół, rozmiar dymu i kurzu (`gear.height`) skalują się same |
| `an225.wing.y` | 2,6 | **3,4** | punkty „końcówka skrzydła" 0,8 m wyżej (łagodniej o uderzenie końcówką) | kotwice wirów i reflektorów 0,8 m wyżej |
| `an225.engines.radius` | 2,0 | **1,55** | brak (nieużywane) | `contrailHalfWidth` 1,00 → 0,78; `glowSize` 3,80 → 2,95 |
| `an225.engines.length` | 7,5 | **7,0** | brak | dysza przesuwa się o 0,18 m |
| `b737.engines.radius` | 1,3 | **1,0** | brak | `contrailHalfWidth` 0,65 → 0,50; `glowSize` 2,47 → 1,90 |
| `b737.engines.y` | −1,5 | **−1,3** | brak | dysza 0,2 m wyżej |
| `an225.engines.y` | −2,2 | **−2,4** | brak | dysza 0,2 m niżej (netto z `wing.y`: 0,6 m wyżej) |
| `*.engines.spanFrac` | — (nowe) | — | brak | dysze lądują pod gondolami zamiast poza skrzydłem |

Wszystkie te zmiany `vfx.js` i `physics.js` obsługują **automatycznie**, bo liczą ze `spec`.
Nic nie trzeba poprawiać, żeby gra działała.

### 4.3. Drobne rozbieżności, które ZOSTAŁY (kosmetyka, nie blokują)

1. **`vfx.js` — kotwica wiru na końcówce skrzydła.** Liczy `tipZ = wingZ + sweep + tipChord`
   przy `x = ±0.99·halfSpan`. Przy zaokrąglonej końcówce krawędź spływu w tym przekroju jest
   o ~2,8 m (An-225) / ~1,8 m (A380) / ~0,9 m (B737) bliżej dzioba, więc wir rodzi się
   kawałek **za** skrzydłem. Fizycznie to jest dokładnie tam, gdzie wir powstaje naprawdę —
   zostawiam bez zmian.
2. **`vfx.js` — kotwica beacona** siedzi na `y = +B.radius + 0.6` (na grzbiecie), a model
   stawia siatkę beacona pod brzuchem. To rozbieżność **sprzed** mojej zmiany; nie ruszałem
   jej, żeby nie zmieniać wyglądu efektu bez uzgodnienia.
3. **`physics.js` — punkt „spód kadłuba"** u A380 leży 0,076 m wewnątrz owalnego poszycia
   (dwupokładowiec ma przekrój `1.06·R` w pionie). Bezpieczny kierunek: kontakt wykryje się
   7 cm za wcześnie.

---

## 5. Zadania dla integratora

Wszystkie opcjonalne — gra działa bez nich. W kolejności opłacalności:

1. **(zalecane) Przenieść `vfx.js: computeAnchors()` na `engineAnchors(spec)`.**
   `aircraft.js` eksportuje teraz:
   ```js
   export function engineAnchors(spec)  // -> [{x, y, z}, ...] środki gondoli
   ```
   W `vfx.js` pętla
   ```js
   for (const frac of s.engines.positions) {
     for (const side of [-1, 1]) {
       const ex = side * halfSpan * frac * 2;
       const sweepAtX = (Math.abs(ex) / halfSpan) * W.sweep;
       const zc = wingZ + sweepAtX - s.engines.length * 0.35;
       nozzles.push({ x: ex, y: W.y + s.engines.y, z: zc + s.engines.length / 2 + 0.4 });
     }
   }
   ```
   schodzi do
   ```js
   import { engineAnchors } from './aircraft.js';
   // ...
   for (const a of engineAnchors(s)) {
     nozzles.push({ x: a.x, y: a.y, z: a.z + s.engines.length / 2 + 0.4 });
   }
   ```
   Po tej zmianie można skasować getter `positions` ze wszystkich trzech specyfikacji
   — **ale dopiero wtedy**, bo `audio.js` też z niego czyta (`positions.length`);
   tam trzeba równolegle podmienić na `spanFrac.length`.

2. **Sprawdzić wartości strojeniowe zależne od `b737.gear.height`.** Podniesienie 2,6 → 3,1
   przesuwa punkt startowy maszyny o 0,5 m w górę i o tyle samo wysokość oczu w trybach
   kamery liczonych od ziemi. Jeżeli gdzieś w `main.js` / `approach.js` jest twarda stała
   dopasowana do 2,6 — trzeba ją przeliczyć.

3. **Jeżeli ma dojść wznios skrzydła (dihedral)**, trzeba go dodać jako pole `wing.dihedral`
   i uwzględnić w `physics.js: buildContactPoints()` — inaczej punkt „końcówka skrzydła"
   rozjedzie się z bryłą o `tan(dihedral)·span/2` (dla An-225 już 5° to 3,8 m, przy
   `tol = 1 m`). Dlatego modelu celowo **nie** zrobiłem ze wzniosem.

4. **Ujednolicić kotwicę beacona** (punkt 4.3.2) — albo `vfx.js` na `−B.radius − 0.6`,
   albo siatka beacona na grzbiet.

---

## 6. Jak powtórzyć pomiary

Skrypty pomiarowe były jednorazowe (katalog roboczy posprzątany). Do odtworzenia wystarczy
Node + `three` z `node_modules` projektu:

```js
import * as THREE from 'three';
import { AIRCRAFT, buildAircraftModel, engineAnchors } from './src/aircraft.js';
import { FlightModel } from './src/physics.js';

for (const spec of AIRCRAFT) {
  const { group } = buildAircraftModel(spec);
  group.updateWorldMatrix(true, true);

  // 1. zasięg bryły vs deklaracja
  const box = new THREE.Box3().setFromObject(group);
  // oczekiwane: box.min.z === -spec.body.length/2, box.max.z === +spec.body.length/2,
  //             box.max.x - box.min.x === spec.wing.span, box.min.y === -spec.gear.height

  // 2. ciągłość kadłuba: Raycaster z (0, 1e4, z) w dół, z przebiegające całą długość
  // 3. punkty kontaktu: new FlightModel(spec).contactPoints + Triangle.closestPointToPoint
  // 4. kadr kokpitu: siatka promieni z (0, R*0.42, -L/2 + noseLen*0.58), FOV 70°, 16:9
}
```

Użyte kryteria „zaliczenia":

* `|bbox Z − body.length| < 0,01 m` i `|bbox X − wing.span| < 0,01 m`,
* `|bbox.min.y + gear.height| < 0,01 m`,
* zero przerw w skanie kadłuba promieniem co `L/1200`,
* `max(spanFrac) < 0,7` i `max(|x_silnika|) < span/2 − 3·engines.radius`,
* trójkąty < 3 000 na maszynę,
* zasłonięcie kadru z kokpitu < 2 %.

Weryfikacja składni i budowy produkcyjnej:

```
node --check src/aircraft.js src/cameraRig.js
npx vite build        # ✓ built, 22 modules transformed
```
