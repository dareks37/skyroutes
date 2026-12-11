# Naprawa kolizji z terenem, przechyłu i hamulca postojowego

Dokument powstał przy naprawie trzech zgłoszeń gracza:

> 1. „Samolot przenika przez góry. Ląd i góry."
> 2. „Gdy używam klawiszy A lub D, obrót jakby się zapętlał." / „Wciskam A,
>    samolot przechyla się w lewo — ale zaczyna lecieć w PRAWO."
> 3. „Nie zwolniliśmy hamulca, dodaliśmy tylko ciąg i samolot ruszył."

Zmienione pliki: `src/terrain.js`, `src/physics.js`, `src/main.js`.
Pliki `src/world.js`, `src/hud.js`, `src/input.js` i pozostałe **nie były
dotykane** — zmiany są z nimi kompatybilne (sekcja 8).

---

## 1. Weryfikacja hipotez — kolizje z terenem

| # | Hipoteza | Werdykt | Dowód liczbowy |
|---|----------|---------|----------------|
| 1 | Fizyka i grafika liczą teren inaczej | **POTWIERDZONA**, ale mniejsza niż zakładano | maks. **21,53 m**, p99 = 7,00 m (sekcja 1.1) |
| 2 | Kolizja sprawdzana w jednym punkcie | **POTWIERDZONA** | An-225: dziób 42 m przed środkiem, końcówka skrzydła 44 m w bok (sekcja 1.2) |
| 3 | Zderzenie ze zboczem traktowane jak przyziemienie | **POTWIERDZONA — to jest GŁÓWNA przyczyna zgłoszenia** | 29,7 s ślizgania po zboczu przy 178 m/s (sekcja 1.3) |
| 4 | Tunelowanie przy dużej prędkości | **OBALONA w praktyce, zabezpieczona mimo to** | sekcja 1.4 |

### 1.1 Przyczyna 1 — rozjazd fizyki i grafiki (POTWIERDZONA)

`world.js` buduje teren jako `PlaneGeometry(90000, 90000, 320, 320)`, czyli
kratę **321 × 321 wierzchołków o boku 281,3 m**. Wysokości wierzchołków
pochodzą z `terrainHeight()`, ale pomiędzy nimi powierzchnia renderowana to
**płaski trójkąt**. Fizyka pytała o gładkie `terrainHeight()`.

Pomiar na 200 000 deterministycznych punktach losowych
(`|terrainHeight − powierzchnia siatki|`):

| statystyka | wartość |
|---|---|
| mediana (p50) | 1,29 m |
| p90 | 3,85 m |
| p99 | 7,00 m |
| p99,9 | 10,18 m |
| **maksimum** | **21,53 m** |

Rozkład znaku jest praktycznie symetryczny: w **50,7 %** powierzchni mapy
siatka leży **wyżej** niż gładka funkcja (samolot wizualnie tonie w zboczu),
w **49,3 %** niżej (samolot „lewituje"). Punkt największego rozjazdu:
`x = −11 895, z = −17 300` — fizyka 1027,2 m, siatka 1005,7 m.

Udział powierzchni mapy z rozbieżnością powyżej progu:

| próg | % powierzchni |
|---|---|
| > 2 m | 33,02 % |
| > 5 m | 4,47 % |
| > 10 m | 0,11 % |
| > 20 m | ~0,00 % |

W terenie górskim (h > 1000 m) mediana rośnie do 2,21 m, a p99 do 10,62 m.

**Uczciwa korekta diagnozy wstępnej.** Zakładała ona rozbieżność „rzędu
dziesiątek metrów". Faktycznie maksimum to 21,5 m, a typowa wartość ~1,3 m.
To **realny** problem (podwozie An-225 ma 5,2 m, więc p99 = 7 m potrafi
schować całe koła w zboczu), ale **nie jest to główna przyczyna** zgłoszenia
„samolot przenika przez góry" — tą jest przyczyna 3.

### 1.2 Przyczyna 2 — jeden punkt kolizji (POTWIERDZONA)

`physics.js` testował wyłącznie `position`, czyli środek kadłuba. Wymiary
z `aircraft.js` pokazują skalę problemu:

| samolot | długość kadłuba | rozpiętość | wys. podwozia | dziób przed środkiem | końcówka skrzydła w bok |
|---|---|---|---|---|---|
| An-225 | 84 m | 88 m | 5,2 m | 42 m | 44 m |
| A380 | 73 m | 80 m | 5,0 m | 36,5 m | 40 m |
| B737 | 39 m | 36 m | 2,6 m | 19,5 m | 18 m |

Przy nachyleniu zbocza 22° dziób An-225 jest 42 m przed środkiem, więc teren
pod nim jest o ~17 m wyżej — środek kadłuba miał jeszcze 17 m prześwitu,
gdy dziób był już w skale. Analogicznie przy przechyle 11° końcówka skrzydła
An-225 schodzi poniżej kół (kąt prześwitu wynosi
`atan((5,2 + 2,6) / 44) = 10,0°`).

### 1.3 Przyczyna 3 — zderzenie udawało lądowanie (GŁÓWNA PRZYCZYNA)

Stary kod bezwarunkowo przycinał `position.y` do wysokości terenu i ustawiał
`onGround = true`. Skutek: samolot wlatujący w górę zostawał **przyklejony do
zbocza i ślizgał się po nim** zamiast się rozbić.

Test: An-225, lot poziomy 900 m n.p.m., 180 m/s, prosto w zbocze na trasie
WAW → ALP (grzbiet ~16 km od startu, nachylenie 22,2°).

| | PRZED | PO |
|---|---|---|
| kontakt z terenem | t = 30,32 s | t = 30,12 s |
| co dalej | **29,7 s ślizgania po zboczu** do końca symulacji | **zatrzymanie w tej samej chwili** |
| prędkość końcowa | 178,5 m/s | 0,0 m/s |
| `crashed` | `false` | `true` |
| `lastCrash` | `null` | `"Zderzenie ze zboczem"`, punkt „podwozie przednie", nachylenie 22,2° |

Przebieg wysokości PRZED naprawą (fragment) — samolot „jedzie" po grani
z `onGround = true` przy 178 m/s:

```
   t[s]   s[km]    y[m]  teren[m]  AGL[m]  onGround
   33.0  16.21  1115.6    1110.0     5.6   true
   36.0  16.79  1200.8    1189.9    10.9   true
   39.0  17.36  1109.0    1103.8     5.2   true
   48.0  19.03   856.3     856.7    -0.4   true   <- POD powierzchnią
   57.0  20.67   808.8     805.3     3.5   true
```

### 1.4 Przyczyna 4 — tunelowanie (OBALONA, ale zabezpieczona)

Przy 250 m/s i kroku 0,02 s samolot pokonuje 5 m — za mało na przeskoczenie
grani o boku 281 m. Dodatkowo `main.js` i tak dzieli klatkę na podkroki
≤ 0,02 s (`MAX_PHYSICS_STEP`), więc tunelowanie **nie występuje w grze**.

Mimo to dodano zamiatanie odcinka, bo kosztuje grosze, a zabezpiecza przed
przyszłymi zmianami. Test przy sztucznie zwiększonym kroku:

| krok | PRZED | PO |
|---|---|---|
| 0,02 s | brak zatrzymania (ślizg) | zatrzymany t = 23,02 s |
| 0,05 s | brak zatrzymania | zatrzymany t = 23,05 s |
| 0,10 s | brak zatrzymania | zatrzymany t = 23,10 s |
| 0,25 s | brak zatrzymania | zatrzymany t = 23,25 s |
| 0,50 s | brak zatrzymania | zatrzymany t = 23,50 s |

---

## 2. Naprawa kolizji

### 2.1 `terrain.js` — nowe eksporty (zachowanie istniejących bez zmian)

Dodano **wyłącznie nowe eksporty**. `terrainHeight`, `terrainColor`,
`WORLD_SIZE` i `SEA_LEVEL` działają dokładnie jak wcześniej — `world.js`
i pozostałe moduły nie wymagają zmian.

**`TERRAIN_SEGMENTS = 320`** — musi być identyczne z liczbą segmentów siatki
w `world.js`. W kodzie stoi przy tym komentarz ostrzegawczy.

> **Aktualizacja po integracji.** Agent pracujący równolegle nad `world.js`
> przejął ten eksport: `world.js` **importuje teraz `TERRAIN_SEGMENTS`
> z `terrain.js`** zamiast trzymać własną kopię stałej (wcześniej miał
> lokalne `const TERRAIN_SEGMENTS = 320`). Ryzyko rozjechania się obu wartości
> zostało tym samym usunięte u źródła — to lepsze rozwiązanie niż sam
> komentarz ostrzegawczy. `world.js` korzysta też z `terrainHeightMesh()`
> (cień samolotu, rozsiewanie drzew i skał), więc grafika i fizyka pytają
> dziś o dokładnie tę samą powierzchnię.

**`terrainHeightMesh(x, z)`** — wysokość powierzchni renderowanej.
Interpolacja po **właściwym trójkącie**, nie biliniowa. Podział kwadratu
odczytany wprost z `PlaneGeometry` three.js:

```
a = ix     + (seg+1) * iz        indices.push(a, b, d);
b = ix     + (seg+1) * (iz+1)    indices.push(b, c, d);
c = (ix+1) + (seg+1) * (iz+1)
d = (ix+1) + (seg+1) * iz
```

Przekątna łączy `b = (ix, iz+1)` z `d = (ix+1, iz)`, czyli biegnie wzdłuż
`fx + fz = 1`. Trójkąt A zajmuje `fx + fz ≤ 1`, trójkąt B `fx + fz ≥ 1`.
Zweryfikowane empirycznie: `new THREE.PlaneGeometry(1,1,1,1).index` zwraca
`[0, 2, 1, 2, 3, 1]`, co odpowiada parom `(a,b,d)` i `(b,c,d)`.

Dlaczego nie biliniowa: interpolacja biliniowa **nie leży** na renderowanej
ściance. Różnica biliniowa vs trójkątna: p50 = 0,26 m, p99 = 3,27 m,
maks. **11,06 m**. Byłby to ten sam błąd, tylko mniejszy.

**`terrainSlopeMesh(x, z)`** — tangens nachylenia renderowanej ścianki,
liczony z tego samego trójkąta (dokładnie, nie różnicami skończonymi).

**Cache wierzchołków** — `Map` kluczowana indeksem wierzchołka
`iz * 321 + ix`. Zbiór jest z natury ograniczony do 321 × 321 ≈ 103 tys.
wpisów, czyli do rozmiaru całej siatki. Limit 150 000 to bezpiecznik na
wypadek podniesienia liczby segmentów.

### 2.2 `physics.js` — kolizja wielopunktowa

Punkty kontaktu liczone są z `spec`, nie na sztywno, i odpowiadają geometrii
z `aircraft.js` (początek układu = środek kadłuba, dziób w −Z):

| punkt | rodzaj | pozycja lokalna | tolerancja |
|---|---|---|---|
| podwozie przednie | `gear` | `(0, −gear.height, −L/2 + noseLen·1,1)` | 0 |
| podwozie główne L/P | `gear` | `(∓radius·1,5, −gear.height, rootChord·0,25)` | 0 |
| dziób | `nose` | `(0, 0, −L/2)` | 0 |
| końcówki skrzydeł | `wing` | `(∓span/2, wing.y, −rootChord·0,15 + sweep)` | 1 m |
| ogon | `tail` | `(0, radius·0,5, L/2 − tailLen·0,35)` | `gear.height · 0,6` |
| spód kadłuba | `belly` | `(0, −radius, 0)` | 0 |

Tolerancja ogona ma uzasadnienie liczbowe: przy maksymalnym zadarciu dzioba
na pasie (`groundPitch` jest ograniczony do 0,24 rad = 13,75°) punkt ogona
An-225 schodzi 1,5 m poniżej poziomu kół. Jest to artefakt uproszczenia
kadłuba do odcinka, nie rzeczywisty tail strike — bez tolerancji każda
rotacja na pasie kończyłaby się katastrofą. Zapas `gear.height · 0,6`
(3,1 m dla An-225) przepuszcza artefakt, a łapie realne uderzenie o zbocze.

Punkty podwozia są aktywne **zawsze**, także przy schowanym podwoziu —
zachowanie przy lądowaniu „na brzuchu" pozostaje takie jak dotąd
(`main.js` wykrywa `!gearDown` i zgłasza katastrofę).

### 2.3 `physics.js` — trzy rodzaje kontaktu z ziemią

Zastąpiono bezwarunkowe „przyklej do terenu + `onGround = true`" rozróżnieniem:

**(b) Zderzenie** — `crashed = true`, prędkość zerowana, maszyna wypychana na
powierzchnię (ma leżeć na zboczu, a nie w nim). Kolejność decyzji:

1. nachylenie terenu > **6°** → `"Zderzenie ze zboczem"`
2. dotknęła końcówka skrzydła → `"Uderzenie końcówką skrzydła"`
3. dotknął dziób → `"Uderzenie dziobem w teren"`
4. dotknął ogon → `"Uderzenie ogonem o ziemię"`
5. dotknął kadłub → `"Zderzenie kadłubem z ziemią"`
6. przechył > **20°** → `"Zbyt duży przechył przy przyziemieniu"`
7. pochylenie < **−10°** lub v/s < −3 × `maxLandingVs` → `"Zbyt strome przyziemienie"`

Bramka prędkości: poniżej **8 m/s** żaden kontakt nie jest katastrofą
(kołowanie po nierównym terenie po przymusowym lądowaniu nie wybucha).

**(a) Lądowanie** i **(c) Kołowanie** — zachowanie jak dotąd
(`lastTouchdown`, `onGround = true`). Dociąganie kół do nawierzchni
(`position.y += gearPen`) wykonuje się **wyłącznie** w tych dwóch
przypadkach, nigdy gdy samolot wbija się w zbocze.

Nowe pole `this.lastCrash`:

```js
{ reason, point, speed, verticalSpeed, slope /* stopnie */,
  bankDeg, pitchDeg, position /* Vector3 */ }
```

### 2.4 `physics.js` — zamiatanie odcinka

Test kolizji wykonywany jest na całym odcinku przebytym w kroku, próbkowanym
co **20 m** (maks. 16 próbek). Przy wykryciu kontaktu pozycja jest cofana do
miejsca zetknięcia, więc samolot nie „wchodzi" w teren nawet o jeden krok.

### 2.5 `main.js`

* `FlightModel` dostaje `terrainHeightMesh` zamiast `terrainHeight`;
  `placeOnRunway` również liczy wysokość pasa z siatki.
* Nowa funkcja `handleTerrainCrash()` — wywoływana w pętli fizyki, gdy
  `flight.crashed`. Pokazuje powód z `lastCrash` plus wiersze: miejsce
  uderzenia, prędkość, nachylenie terenu, czas lotu. Poza lotniskiem i na
  płaskim terenie powód jest zamieniany na
  `"Zderzenie z ziemią poza lotniskiem"`.
* Nowa funkcja `updateTerrainWarning()` — ostrzeżenie **„TEREN — PODCIĄGNIJ"**
  (`hud.message`, typ `bad`). Rzutuje tor lotu na 15 s w przód (10 próbek)
  i alarmuje, gdy prześwit nad siatką spada poniżej 120 m. Wycisza się
  w konfiguracji do lądowania (podwozie + klapy + bliżej niż 15 km od celu),
  tak jak prawdziwy GPWS.

---

## 3. Weryfikacja hipotez — przechył (zgłoszenie 2)

| # | Hipoteza | Werdykt |
|---|----------|---------|
| A | **Odwrócony znak gettera `bank`** | **POTWIERDZONA — przyczyna źródłowa obu objawów** |
| B | Za słabe tłumienie przechyłu | **POTWIERDZONA jako skutek wtórny** — po naprawie znaku wymagało już tylko strojenia |
| C | Degeneracja `atan2(_right.y, _up.y)` przy dziobie w pionie | **POTWIERDZONA, zabezpieczona** |
| D | Narastający błąd kwaternionu od `premultiply` | **OBALONA** — `normalize()` jest wołane co krok |

### 3.1 Łańcuch znaków — weryfikacja niezależna

Model ma dziób w −Z, więc lokalna oś +Z wskazuje na ogon. Pomiar na czystych
kwaternionach (bez kodu gry):

1. Klawisz A → `ctrl.roll = −1` → `_rotateLocal(AXIS_Z, −roll·rate·dt)` → kąt
   **dodatni**. Prawe skrzydło po obrocie: `right = (0.955, 0.296, 0)`, czyli
   `right.y > 0` → **prawe skrzydło w górę = przechył w LEWO**. ✔ zgodne
   z obserwacją gracza.
2. Stary getter zwracał dla tej sytuacji `atan2(0.296, …) = +17,19°`, podczas
   gdy komentarz nad nim deklaruje „dodatni = w prawo". **Znak odwrócony.**
3. Skoordynowany zakręt: obrót wokół światowego +Y o kąt **ujemny** zwiększa
   kurs (0° → 11,5°), o dodatni zmniejsza (0° → 348,5°). Przy przechyle
   w lewo `bank` wychodził dodatni → `turn` dodatni → zastosowany kąt
   `−turn·dt` ujemny → **kurs rósł → samolot skręcał w PRAWO, lecąc na lewym
   skrzydle.** ✔ dokładnie to zgłosił gracz.
4. „Łagodna stateczność" była **dodatnim sprzężeniem zwrotnym**: start
   z 17,19°, po 5 s symulacji samego tego członu → **107,34°**. Mechanizm
   mający prostować samolot sam go przewracał.

### 3.2 Dowód na pełnym modelu (An-225/A380/B737, stery neutralne)

Start z przechyłu −20° (w lewo), bez wychylenia sterów:

| | t=0 | t=1 s | t=2 s | t=3 s | t=5 s | t=10 s | t=20 s |
|---|---|---|---|---|---|---|---|
| **PRZED** (wszystkie 3 samoloty) | −20,00° | −30,86° | −46,75° | −68,21° | −118,05° | −172,82° | −179,92° |
| **PO** — B737 | −20,00° | −8,14° | −3,29° | −1,33° | −0,22° | −0,00° | −0,00° |
| **PO** — An-225 | −20,00° | −9,47° | −4,46° | −2,09° | −0,46° | −0,01° | −0,00° |
| **PO** — A380 | −20,00° | −9,47° | −4,46° | −2,09° | −0,46° | −0,01° | −0,00° |

Przed naprawą przechył **rósł** aż do położenia na plecach (−179,92°) —
niezależnie od samolotu, bo człon był czysto geometryczny. Liczby pokrywają
się z niezależnym pomiarem agenta od `input.js`
(−30,95° / −118,22° / −179,92°), co potwierdza diagnozę z dwóch stron.

Czas powrotu z przechyłu 60° do poniżej 5°:

| samolot | PRZED | PO | cel |
|---|---|---|---|
| B737 | **NIGDY** (> 60 s, przechył rośnie) | **2,86 s** | 2–4 s |
| A380 | **NIGDY** | **3,42 s** | 2–4 s |
| An-225 | **NIGDY** | **3,52 s** | 2–4 s |

### 3.3 „Wychyl klawisz 2 s, puść, leć" (B737, 200 m/s, kurs startowy 0°)

PO naprawie — klawisz **A**:

| t [s] | klawisz | przechył | kurs |
|---|---|---|---|
| 0,5 | A | −58,0° | 359,1° |
| 1,0 | A | −116,0° | 352,3° |
| 1,5 | A | −174,0° | 344,2° |
| 2,0 | — | 128,0° | 351,0° |
| 3,0 | — | 79,7° | 7,4° |
| 4,0 | — | 37,3° | 12,8° |
| 5,0 | — | 15,5° | 14,1° |
| 7,0 | — | 2,5° | 14,9° |
| 10,0 | — | 0,2° | **15,0°** |
| 12,0 | — | **0,0°** | **15,0°** |

Klawisz **D** daje dokładne odbicie lustrzane (+58,0° / +116,0° / +174,0°,
kurs 0,9° → 7,7° → 15,8°, po puszczeniu zbieżność do 0,0° i kursu 345,0°).

Czytelne: **przechył dąży do zera, a kurs przestaje się zmieniać** —
od 10 s jest stały co do 0,1°. Przed naprawą kurs dryfował bez końca
(np. 337,5° → 190,9° w 9 s przy braku jakiegokolwiek wejścia).

Uwaga: 2 s pełnego wychylenia przy `rollRate = 1,5 rad/s` daje 174°
przechyłu, czyli obrót za plecy. To cecha wysokiego `rollRate` w `aircraft.js`
(poza moim zakresem), nie błąd — gracz wciskający klawisz przez 2 s bez
przerwy faktycznie wykona beczkę.

### 3.4 Stabilność `bank` przy dziobie w pionie (hipoteza C)

`hypot(right.y, up.y)` równa się dokładnie `cos(pitch)`, więc przy dziobie
w pionie oba składniki dążą do zera i `atan2` zwraca wartość z szumu
numerycznego — skok wyglądający jak samoistny obrót. Zabezpieczenie: poniżej
progu `cos(pitch) < 0,02` (±1,15° od pionu) getter zwraca **ostatnią sensowną
wartość** zamiast szumu. Kąt przechyłu jest w tym położeniu matematycznie
nieokreślony dla każdej parametryzacji Eulera, więc przytrzymanie wartości
jest jedynym sensownym wyjściem.

### 3.5 Dryf kwaternionu (hipoteza D) — OBALONA

`this.quaternion.normalize()` jest wołane w każdym kroku po wszystkich
obrotach, w tym po `premultiply` skoordynowanego zakrętu. Pomiar `|q|`
co 0,5 s przez 12 s lotu w przechyle: **1,000000000000** przez cały czas.
Hipoteza obalona, nic nie trzeba zmieniać.

### 3.6 Naprawa przechyłu — decyzja projektowa

Zastosowano **wariant minimalny + umiarkowane strojenie**, nie przebudowę na
prędkości kątowe. Uzasadnienie liczbowe: po samej korekcie znaku przechył już
poprawnie dąży do zera, a jedynym problemem była szybkość (An-225 wracał
z 60° ponad 9 s). Wystarczyło podnieść współczynnik.

```js
const levelAuth = 1 - Math.min(1, Math.abs(ctrl.roll));
if (levelAuth > 0.001) {
  const k = Math.max(0.75, perf.rollRate * 0.6);
  this._rotateLocal(AXIS_Z, clamp(Math.sin(bank) * k, -perf.rollRate, perf.rollRate) * levelAuth * dt);
}
```

Dolny próg `0,75 rad/s` jest konieczny, bo An-225 ma `rollRate = 0,5`,
a samo `rollRate · 0,6 = 0,3` dawałoby powrót w ~9,4 s. Z progiem wychodzi
3,52 s — maszyna nadal jest wyraźnie ociężalsza od B737 (2,86 s), ale nie
sprawia wrażenia zepsutej.

**Dlaczego nie prędkości kątowe:** pełny model bezwładności obrotowej zmieniłby
charakter sterowania we wszystkich fazach lotu, w tym w flarze przy lądowaniu,
co jest objęte obowiązkowym testem regresji. Korzyść (jeszcze cięższy feel)
jest kosmetyczna wobec ryzyka. Rekomendacja: zostawić, a jeśli ktoś będzie
chciał cięższego charakteru An-225, obniżyć `rollRate` w `aircraft.js` —
to jedna liczba i zero ryzyka regresji.

### 3.7 ⚠ Zmiana progu 0.05 — kontrakt z `input.js`

**Zgłaszam wyraźnie, zgodnie z ustaleniem.** Stary warunek
`if (Math.abs(ctrl.roll) < 0.05)` **został usunięty** i zastąpiony płynnym
skalowaniem `levelAuth = 1 − min(1, |ctrl.roll|)`.

Co to znaczy dla `CONTROL_DEADZONE = 0.05` w `input.js`:

* **Kontrakt nie jest złamany.** Martwa strefa nadal jest potrzebna i działa:
  gwarantuje, że przy neutralnym wolancie `ctrl.roll` wynosi **dokładnie 0**,
  co daje `levelAuth = 1`, czyli **pełne** tłumienie. To jest dokładnie ten
  efekt, dla którego martwa strefa powstała.
* **Zmienia się tylko to, że próg przestał być skokowy.** Przy `|roll| = 0,05`
  tłumienie wynosi teraz 95 % zamiast 0 %. Nie ma już „szarej strefy"
  w żadnym punkcie — funkcja jest ciągła na całym zakresie.
* **Nic nie trzeba stroić w `input.js`.** Gdyby jednak ktoś chciał usunąć
  martwą strefę, jedynym skutkiem będzie minimalnie słabsze tłumienie przy
  wolancie prawie neutralnym — bez przeskoków i bez rozbiegania.

---

## 4. Hamulec postojowy (zgłoszenie 3)

**Przyczyna potwierdzona:** `placeOnRunway()` ustawiało `this.brakes = true`,
ale `update()` zaczynało od `this.brakes = !!ctrl.brakes`, co kasowało to
w pierwszej klatce. Hamulec postojowy nie istniał.

**Naprawa w `physics.js`:**

```js
const ctrlBrakes = !!ctrl.brakes;
if (this.parkingBrake && ctrlBrakes && !this._prevCtrlBrakes) this.parkingBrake = false;
this._prevCtrlBrakes = ctrlBrakes;
this.brakes = ctrlBrakes || this.parkingBrake;
```

* nowy stan `this.parkingBrake`, ustawiany na `true` w `placeOnRunway()`;
* zwalnia go **zbocze narastające** na spacji (pierwsze naciśnięcie);
* `this.brakes` pozostaje **jednym polem** z hamowaniem efektywnym — HUD
  i audio nie wymagają żadnej zmiany.

**Decyzja o ponownym uzbrajaniu:** hamulec wraca **wyłącznie** przez
`placeOnRunway()` (nowy lot / powtórka). Świadomie **nie** dodano
automatycznego uzbrajania po zatrzymaniu, bo wymagałoby to licznika czasu
postoju i tworzyło ryzyko, że hamulec uzbroi się w trakcie dobiegu po
lądowaniu — a to psułoby ocenę lądowania, która jest objęta testem regresji.
Zysk byłby kosmetyczny.

**Naprawa w `main.js`:**

* komunikat startowy: `„… — HAMULEC POSTOJOWY zaciągnięty, zwolnij go spacją
  i dodaj ciągu"`;
* podpowiedź powtarzalna (co 4 s, mechanizmem `hintRepeat`):
  `„HAMULEC POSTOJOWY — naciśnij SPACJĘ, aby zwolnić"` — pokazywana, gdy
  `parkingBrake && throttle > 0.5 && speed < 1`, czyli dokładnie wtedy, gdy
  gracz utknął nie wiedząc dlaczego;
* `hudData.parkingBrake` przekazywane obok `hudData.brakes`.

### 4.1 Zadanie dla HUD (`src/hud.js` — NIE dotykałem)

Pole `hudData.parkingBrake` (boolean) jest **opcjonalne**. Istniejąca flaga
hamulców czyta `hudData.brakes` i działa **bez żadnych zmian** — zapala się
zarówno od spacji, jak i od postojowego. Jeśli HUD ma odróżniać oba stany,
wystarczy:

```js
// w hud.js, tam gdzie dziś renderowana jest flaga "HAMULCE":
data.parkingBrake ? 'POSTOJOWY' : (data.brakes ? 'HAMULCE' : '')
```

---

## 5. Wydajność

Pomiar: Node 26, An-225, 200 000 kroków, trzy przebiegi, wynik najlepszy.

| wariant | koszt kroku fizyki |
|---|---|
| PRZED — 1 punkt, `terrainHeight` | **0,646 µs** |
| PO — 8 punktów + zamiatanie, `terrainHeightMesh` + cache | **0,403 µs** |
| różnica | **−0,243 µs (−38 %)** |

**Kolizja wielopunktowa wyszła szybsza od jednopunktowej.** Powód: cache
wierzchołków eliminuje powtórne liczenie fbm. Koszt pojedynczego wywołania:

| funkcja | czas |
|---|---|
| `terrainHeight` (fbm, 4+3+2 oktawy) | **711,0 ns** |
| `terrainHeightMesh` (cache wierzchołków) | **275,2 ns** |
| `terrainSlopeMesh` (ten sam cache) | **158,9 ns** |

Osiem odpytań kraty z cache kosztuje mniej niż jedno wywołanie fbm.
Przy trzech podkrokach fizyki na klatkę koszt to **1,2 µs**, czyli
**0,007 % budżetu klatki 60 fps** (16 667 µs).

---

## 6. Wyniki testów

Skrypty testowe żyły w katalogu roboczym i zostały po sobie posprzątane.
Poniżej wyniki; każdy test da się odtworzyć z opisu w tym dokumencie.

### T1 — rozbieżność fizyka vs siatka
200 000 punktów. PRZED: p50 = 1,29 m, p99 = 7,00 m, **maks. 21,53 m**.
PO: **maks. 0,00e+0 m** (zero co do bitu — fizyka liczy tę samą interpolację).

### T2 — lot w zbocze
PRZED: 29,7 s ślizgania przy 178,5 m/s, `crashed = false`, `lastCrash = null`.
PO: zatrzymanie w chwili kontaktu, `crashed = true`,
`reason = "Zderzenie ze zboczem"`, nachylenie 22,2°, prędkość uderzenia
194,2 m/s. Szczegóły w sekcji 1.3.

### T5 — regresja startu i lądowania (test obowiązkowy)
3 samoloty × 3 lotniska, start z pasa oraz ustabilizowane podejście
z 11 km po ścieżce 3° do przyziemienia i zatrzymania.

| | PRZED | PO |
|---|---|---|
| wynik | **12/18** | **18/18 PASS** |

Wszystkie 9 startów przechodzi w obu wersjach. Różnica jest w lądowaniach:
PRZED **6 z 9 podejść kończyło się utratą kontroli** — np. An-225 na ALP:
przechył **166,4°**, pochylenie −72,2°, uderzenie w ziemię z prędkością
opadania **147,1 m/s**, 8,5 km przed progiem. To nie była wina kolizji, tylko
dodatniego sprzężenia przechyłu z sekcji 3.1: start był idealnie wypoziomowany,
a błąd zaokrąglenia rzędu **1e−14 rad** w kursie (dla ALP `headingDeg` wychodzi
149,99999999999997 zamiast 150) narastał wykładniczo aż do przewrotki.
Trzy podejścia, które PRZED przechodziły (WAW, kurs pasa 90°), przechodziły
tylko dlatego, że `atan2(1, 0)` daje dokładnie 90,0 i zaburzenie było zerowe.

Przykładowe lądowanie PO naprawie (An-225 @ WAW):
v/s = 0,50 m/s (98 ft/min, limit 4,0), 178 kt, przechył 0,0°, 118 m za progiem,
0,0 m od osi, **na pasie**, zatrzymanie po 145 s.

### T4 — pełny lot skryptowy (start → przelot → lądowanie)
An-225, autopilot skryptowy, 6 tras.

| | PRZED | PO |
|---|---|---|
| lądowania na pasie | **0/6** | **4/6** |
| katastrofy | 0 (ale żadne podejście się nie udało) | 0 |

Przykład WAW → ALP PO naprawie: oderwanie t = 59,4 s przy 86 m/s, przelot
2340 m, przechwycenie osi t = 327,9 s, finał 6,1 km przed progiem, przyziemienie
t = 481,5 s — v/s 0,50 m/s, 92,6 m/s (limit 96), 410 m za progiem, 22 m od osi,
odchylenie kursu 0,5°, zatrzymanie t = 506,9 s.

Dwie trasy nie przechodzą **z powodu precyzji mojego skryptowego autopilota**,
nie fizyki: WAW → ALP ląduje miękko, ale 45 m od osi przy limicie 35 m
(pas ALP ma 50 m szerokości), a ALP → WAW wpada w pętlę dolotu, bo skrypt nie
ma logiki odejścia na drugi krąg. W obu przypadkach **nie dochodzi do
katastrofy** i przyziemienie jest klasyfikowane jako lądowanie.

### T9 — zgodność z `world.js` (tylko odczyt)
* `TERRAIN_SEGMENTS`: world.js **importuje** stałą z terrain.js (= 320) →
  **ZGODNE, i to strukturalnie — nie da się rozjechać**
* `terrainHeightMesh` na wierzchołkach kraty vs `terrainHeight`: błąd **0,00e+0 m**
* indeksy `PlaneGeometry(1,1,1,1)` = `[0, 2, 1, 2, 3, 1]` → podział przekątnej
  **zgodny z założonym**
* **raycast po prawdziwej siatce three.js** (zbudowanej dokładnie jak
  w `buildTerrain`) vs `terrainHeightMesh`, 400 trafień:
  maks. różnica **1,378e−5 m** → fizyka i grafika liczą tę samą powierzchnię

### T10 — ostrzeżenie o terenie
* lot poziomy w zbocze: pierwsze „TEREN — PODCIĄGNIJ" w t = 13,64 s,
  zderzenie w t = 30,12 s → **16,5 s wyprzedzenia**
* ustabilizowane podejście 3° do WAW / ALP / ISL: **0/108 fałszywych alarmów**
  na każdym lotnisku
* przelot 2600 m nad trasą WAW → ALP: **0/104 alarmów**

### T7 — hamulec postojowy

(a) Ciąg 100 % przez 10 s bez dotykania spacji:

| samolot | prędkość | przesunięcie |
|---|---|---|
| An-225 | 0,0000 m/s | **0,0000 m** |
| A380 | 0,0000 m/s | **0,0000 m** |
| B737 | 0,0000 m/s | **0,0000 m** |

(b) Spacja w t = 3 s (zbocze narastające), pomiar 10 s później:

| samolot | zwolniony | prędkość | dystans |
|---|---|---|---|
| An-225 | t = 3,00 s | 16,2 m/s (32 kt) | 78 m |
| A380 | t = 3,00 s | 15,0 m/s (29 kt) | 72 m |
| B737 | t = 3,00 s | 24,2 m/s (47 kt) | 119 m |

(Przyspieszenie jest ograniczone rozbiegiem silników — `spoolRate` to
1/4,5 s dla ciężkich maszyn, więc przez większość tych 10 s ciąg nie jest
jeszcze pełny. To zachowanie sprzed zmiany, nienaruszone.)

(c) Regresja hamowania spacją podczas dobiegu: An-225 z 69 m/s do < 2 m/s
w 20,8 s na 774 m; B737 z 54 m/s do < 2 m/s w 11,2 s na 332 m. Działa.

(d) Wartość `flight.brakes` widziana przez HUD i audio:

| stan | `brakes` | `parkingBrake` |
|---|---|---|
| postój, spacja niewciśnięta | `true` | `true` |
| pierwsze naciśnięcie spacji | `true` | `false` |
| spacja puszczona | `false` | `false` |
| spacja wciśnięta ponownie | `true` | `false` |

`brakes` jest sensowne w obu trybach — flaga HUD i dźwięk hamowania działają
bez zmian w `hud.js` i `audio.js`.

### Build

```
node --check src/terrain.js src/physics.js src/main.js   -> OK
npx vite build                                           -> ✓ built in 635ms
  dist/assets/index-*.js   578.17 kB │ gzip: 154.96 kB
```

---

## 7. Lotniska są płaskie — weryfikacja liczbowa

Warunek konieczny, by lądowanie nigdy nie zostało uznane za zderzenie ze
zboczem (próg 6°). Pomiar `terrainSlopeMesh` co 150 m wzdłuż całej osi pasa:

| lotnisko | maks. nachylenie na osi pasa | wysokość siatki na progu | `elevation` |
|---|---|---|---|
| WAW | **0,0000°** | 110,00 m | 110 |
| ALP | **0,0000°** | 740,00 m | 740 |
| ISL | **0,0000°** | 14,00 m | 14 |

Nachylenie jest zerowe **dokładnie**, nie w przybliżeniu. Powód: spłaszczanie
w `terrainHeight()` działa w promieniu `flatRadius`, a najbliższa komórka
siatki z choćby jednym wierzchołkiem poza strefą płaską leży co najmniej
`flatRadius − 281 m` od środka. Dla najciaśniejszego przypadku (ALP:
`flatRadius` 2600 m, pas sięga 1500 m od środka) zapas wynosi **819 m**.

Marginesy bezpieczeństwa progu 6°: trzeba by stracić oś pasa o ponad 800 m,
żeby w ogóle dotknąć terenu o niezerowym nachyleniu.

---

## 8. Kompatybilność z plikami, których nie dotykałem

### `flight.bank` po zmianie znaku — przegląd konsumentów

| plik | użycie | wpływ |
|---|---|---|
| `src/main.js` | `bankDeg: (td.bank * 180) / Math.PI`, dalej wyłącznie `Math.abs(L.bankDeg)` | **brak** — wartość bezwzględna |
| `src/vfx.js` | linia 1078 `const bank = flight.bank \|\| 0`, linia 1092 `Math.abs(bank)` | **brak** — wartość bezwzględna |
| `src/cameraRig.js` | nie używa `flight.bank` | brak |
| `src/approach.js` | nie używa `flight.bank` | brak |
| `src/audio.js` | nie używa `flight.bank` | brak |

**Żaden konsument nie zakłada dotychczasowego, błędnego znaku.** Zmiana jest
bezpieczna i nie wymaga działań integratora. Gdyby ktoś w przyszłości chciał
pokazać kierunek przechyłu na HUD, teraz wreszcie może: dodatni = w prawo,
zgodnie z komentarzem w kodzie.

### `terrain.js`

Dodano wyłącznie nowe eksporty (`TERRAIN_SEGMENTS`, `terrainHeightMesh`,
`terrainSlopeMesh`). `terrainHeight`, `terrainColor`, `WORLD_SIZE`,
`SEA_LEVEL` mają **niezmienione zachowanie** — zweryfikowane testem T9
(wartości na wierzchołkach identyczne co do bitu). `world.js` działa bez zmian.

### `input.js`

Kontrakt `CONTROL_DEADZONE = 0.05` — patrz sekcja 3.7. Nadal obowiązuje,
ale próg w `physics.js` przestał być skokowy. Zgłoszone świadomie.

### `physics.js` — API

Nowe, wstecznie zgodne:
* `new FlightModel(spec)` — drugi argument stał się **opcjonalny**
  (domyślnie `terrainHeightMesh`); dotychczasowe wywołanie z funkcją terenu
  nadal działa;
* `update()` zwraca `{ touchedDown, crashed }` zamiast `{ touchedDown }` —
  stare odczyty `res.touchedDown` działają bez zmian;
* nowe pola: `lastCrash`, `parkingBrake`, `contactPoints`.

---

## 9. Co zostało do zrobienia

1. **`hud.js`** — opcjonalne odróżnienie „POSTOJOWY" od „HAMULCE"
   (sekcja 4.1). Pole `hudData.parkingBrake` już czeka. Bez tego też działa.
2. ~~**`world.js`** — przestawienie cienia i rozsiewania roślinności na
   `terrainHeightMesh`.~~ **ZROBIONE przez agenta od `world.js`** w trakcie
   moich prac: `world.js` importuje dziś `TERRAIN_SEGMENTS`
   i `terrainHeightMesh` z `terrain.js`. Zweryfikowane testem T9 po integracji.
3. **Dźwięk zderzenia** — `main.js` woła `rig.shake(2.2)` przy katastrofie
   terenowej, ale nie ma efektu dźwiękowego. `audio.js` jest poza zakresem.
4. **Tail strike** — punkt ogona ma tolerancję `gear.height · 0,6`, bo kadłub
   jest w modelu kolizji odcinkiem. Dokładniejsze wykrywanie wymagałoby
   opisania dolnego obrysu kadłuba łamaną; dziś nadmierne zadarcie dzioba
   przy rotacji po prostu nie jest karane.
5. **Autopilot testowy** — 2 z 6 tras w T4 wymagają logiki odejścia na drugi
   krąg i celniejszego prowadzenia po osi. To dotyczy wyłącznie skryptu
   testowego, nie gry.
