# Odwzorowanie wysokości i skali — co zmieniono i co zostaje dla integratora

Zgłoszenie gracza: *„Wysokość jest słabo odwzorowana. Cały czas wygląda, jakbym
szorował po ziemi."*

Zmiany objęły **wyłącznie** `src/world.js`, `src/hud.js` i `src/cameraRig.js`.
Żaden kontrakt nie został ruszony:

| Kontrakt | Stan |
|---|---|
| `createWorld(scene)` → `{ setDestination, update, sunLight, dispose }` | bez zmian |
| `world.update(dt, aircraftPosition, camera, elapsed)` | bez zmian |
| nazwa `'trees'` na głównym `InstancedMesh` roślinności | **zachowana** |
| nazwy `'skyDome'`, `'terrain'`, `'water'`, `'clouds'`, `'rocks'`, `'runway'`, `'lights'`, `'windsock'`, `'pillar'`, `ap.id` grup lotnisk | zachowane |
| uniformy nieba `topColor`, `horizonColor`, `exponent` | zachowane |
| `createHUD()` → `{ show, update, message, setTimewarp }` | bez zmian |
| `createCameraRig(camera)` → bez zmian w API | bez zmian |

**Integrator nie musi zmieniać niczego w `main.js`** — wszystko działa na
danych, które już tam są (`hudData.altAglFt` było przekazywane, ale nieużywane;
teraz HUD je pokazuje). Opcjonalne usprawnienia opisane są w sekcji 6.

---

## 1. Co było przyczyną „szorowania po ziemi"

| # | Przyczyna | Stan przed | Stan po |
|---|---|---|---|
| 1 | Drzewa wielkości wieżowca | stożek **r = 26 m, h = 90 m**, 520 sztuk na 90 × 90 km (1 drzewo na 15,6 km²) | iglaste **r = 2,4–4,6 m, h = 18–34 m**, liściaste korona 8–18 m / h 14–25 m, w skupiskach leśnych, do 21 434 instancji wokół kamery |
| 2 | Brak drobnej faktury terenu | trójkąt siatki 281 m, płaskie cieniowanie, zero detalu | proceduralna tekstura szumu, kafel 145 m (0,57 m/piksel), kontrast ±12 % |
| 3 | HUD milczał o wysokości nad terenem | tylko `altFt` (nad poziomem morza) | odczyt **RA** (ft nad terenem) + **TEREN xxx m** pod spodem |
| 4 | Dal nie blakła | `FogExp2` 0,000016 → na 20 km zaledwie 10 % zaniku | 0,000034 → 37 % na 20 km, 65 % na 30 km |
| 5 | Samolot zasłaniał pół kadru | kamera 1,7 L za samolotem, kadłub = **43 %** wysokości kadru | 2,3–2,6 L, kadłub = **28–33 %**, kadr zależny od wysokości |
| 6 | Chmury znikały przy przelocie nad nimi | billboard tylko wokół osi Y → z góry krawędzią do oka | billboard pełny (yaw + pitch), z góry okrągły kłąb; 120 → 260 chmur, dolne piętro od 900 m |
| 7 | *(znalezione dodatkowo)* roślinność stawiana na `terrainHeight` | rozjazd z narysowaną siatką **średnio 1,7 m, maks. 11,5 m** — drzewa wiszą w powietrzu albo toną w zboczu | wszystko stoi na `terrainHeightMesh()` z `terrain.js` — odchylenie 0,00 m (poza celowym zagłębieniem 0,3–1 m) |
| 8 | *(znalezione dodatkowo)* strefa bez drzew wokół lotnisk | koło o promieniu **1,4 × flatRadius** (4,5 km!) — przy starcie i lądowaniu zero punktów odniesienia | prostokątny korytarz wzdłuż pasa (±700 m w bok, +1400 m za progiem); po bokach rośnie las |
| 9 | *(znalezione dodatkowo)* głazy wielkości bloku | `TetrahedronGeometry(34)` ze skalą do 1,4 → bryła ~95 m | 6–20 m szerokości, do 13 m wysokości |

---

## 2. Roślinność — jak to działa

### Decyzja projektowa: jedna pula instancji, kafle adresowane toroidalnie

Do wyboru były dwa warianty strumieniowania:

* **osobny `InstancedMesh` na kafel** — prosty, ale każdy widoczny kafel to
  osobny drawcall (przy 9 × 9 kaflach i 6 rodzajach obiektów byłoby ich kilkaset),
  do tego ciągłe tworzenie i niszczenie obiektów w pętli gry;
* **jedna pula na „pole rozsiewu", slot kafla wybierany modulo** (wybrane) —
  `slot = (cx mod grid, cz mod grid)`. Pole przesuwa się za kamerą, a wyjście
  poza zasięg automatycznie nadpisuje slot kafla po przeciwnej stronie.

Wybrano wariant drugi: **1 drawcall na rodzaj obiektu, stała pamięć, zero pracy
dla GC**. Przesunięcie o jeden kafel unieważnia tylko brzegowy rząd, przeliczany
po `FIELD_BUDGET = 2` kafle na klatkę. Teleportacja (start lotu, zmiana lotniska)
o więcej niż całe pole wymusza jednorazową pełną przebudowę, żeby las nie wyrastał
na oczach gracza.

Koszt wariantu: sloty w rzadkich kaflach (pola, woda, hale szczytowe) zostają
puste — wpisujemy w nie macierz o zerowej skali, czyli zdegenerowany trójkąt,
który nie generuje pikseli (patrz liczby w sekcji 4).

### Pola rozsiewu

| Pole | mesh (`name`) | kafel | siatka | zasięg | sloty | trójkątów/szt. |
|---|---|---|---|---|---|---|
| iglaste | `trees` | 600 m | 9 × 9 | 2,7 km | 12 150 | 5 (stożek bez denka) |
| liściaste | `treesBroadleaf` | 600 m | 9 × 9 | 2,7 km | 5 670 | 8 (ośmiościan) |
| krzewy | `bushes` | 600 m | 5 × 5 | 1,5 km | 1 750 | 4 |
| głazy | `rocks` | 600 m | 9 × 9 | 2,7 km | 729 | 4 |
| zabudowania | `farms` | 1800 m | 9 × 9 | 8,1 km | 405 | 12 |
| maszty | `masts` | 3000 m | 7 × 7 | 10,5 km | 98 | 8 |

Na krawędzi każdego pola gęstość wygasza się (ostatnie 45 % promienia), żeby
granica zalesienia nie rysowała się na ziemi jako okrąg wokół samolotu.

Rozmieszczenie nie jest równomierne: maska lasu (dwie oktawy szumu, 5,4 km + 1,5 km)
daje **wyspy lasu pokrywające ~37 % mapy** — gęsto tam, gdzie las, pusto na polach.
Liściaste mają dodatkowo stałą składową 0,07 (pojedyncze drzewa na miedzach),
więc nad otwartym polem też jest do czego przyłożyć skalę.

Zmierzone zagęszczenie w kompleksie leśnym: **~8 000 drzew w promieniu 2,7 km**
(ok. 350 drzew/km², odstęp ~50 m). Nad polem uprawnym: ~500 drzew + 600 krzewów
+ 200 zabudowań w zasięgu wzroku.

---

## 3. Co widzi gracz — pozostałe sygnały skali

* **Faktura terenu** — `MeshLambertMaterial.map` mnoży się przez kolory wierzchołków,
  więc średnia jasność tekstury (0,8823) przyciemniłaby teren. Materiał jest
  o dokładnie tyle rozjaśniony (`color = 1,1334`), więc **barwa terenu się nie zmieniła**.
  Tekstura zostaje w przestrzeni liniowej (bez `SRGBColorSpace`) — to dane o jasności,
  nie barwa. Bezszwowość: szum liczony na hashu periodycznym (kratka zawija się
  co `period`), trzy oktawy o okresach 8/16/32 na kafel, bez dużych plam, więc
  powtarzalność kafla nie rzuca się w oczy z powietrza. `anisotropy = 8`.
* **Mgła** — `FogExp2` 0,000034: 5 km → 3 %, 10 km → 11 %, 20 km → 37 %,
  30 km → 65 %, 45 km → 90 % zmieszania z barwą nieba. Im wyżej samolot,
  tym dalej do ziemi, tym bardziej blaknie — mgła pracuje też jako wskaźnik wysokości.
* **Kamera pościgowa** — `AGL 0 m`: 194 m za samolotem, 21 m nad nim;
  `AGL 3000 m`: 223 m za, 44 m nad. Nisko kamera siedzi płasko (widać przesuwający
  się teren), wysoko unosi się i patrzy bardziej w dół (widać, ile jest pod spodem).
  FOV bez zmian (60 → 72 z prędkością).
* **Chmury** — dolne piętro od 900 m (rozkład przesunięty w dół wykładnikiem 1,7),
  260 sztuk. Billboard dokręca się w pionie do kamery, a wysokość placka rośnie
  do szerokości, gdy patrzy się z góry — przelot nad warstwą jest widoczny.
* **Cień samolotu** — kładziony na widocznej siatce (`terrainHeightMesh`), więc nie
  tonie w zboczu, a jego zanikanie zgadza się z odczytem RA na HUD-zie.

### Wysokość, na której stoją drzewa

`world.js` używa teraz **`terrainHeightMesh()` z `terrain.js`** (funkcja pojawiła się
równolegle i obsługuje także kolizje w `physics.js`). Powód: `terrainHeight()` opisuje
teren dokładnie, ale narysowana siatka próbkuje go co 281 m i między wierzchołkami
jest płaska. Zmierzony rozjazd — **średnio 1,7 m, maksymalnie 11,5 m**. Drzewo
o wysokości 20 m postawione „na terrainHeight" potrafiłoby wisieć metr nad ziemią
albo po pas tonąć w zboczu, co rujnuje właśnie to, o co chodzi: poczucie, gdzie
jest grunt. `world.js` nie trzyma już własnej kopii tej funkcji ani własnego cache'u —
import z `terrain.js` gwarantuje, że świat widziany i świat dotykany to jedno i to samo.
`TERRAIN_SEGMENTS` jest również importowane z `terrain.js`, więc nie da się
rozjechać rozdzielczości siatki z fizyką.

---

## 4. Budżet wydajnościowy — przed i po

Liczone analitycznie przez `scene.traverse` (skrypt weryfikacyjny, three bez WebGL).

| | przed | po |
|---|---|---|
| obiekty w scenie | 79 | 83 |
| **drawcalle** | **70** | **74** (+4: 6 pól zamiast 2 siatek) |
| instancje (pojemność pul) | 1 192 | 21 434 |
| trójkąty — pojemność pul | 218 314 | 333 304 |
| **trójkąty faktycznie rysowane** | **218 314** | **217 338 – 268 220** (zależnie od miejsca) |
| teren | 204 800 trójkątów, 1 drawcall | bez zmian |
| drzewa | 520 instancji / 6 240 trójkątów | do 17 820 instancji / do ~106 000 trójkątów |

Różnica między „pojemnością" a „rysowanymi" to puste sloty — zdegenerowane
trójkąty o zerowej skali. Kosztują wyłącznie wywołanie vertex shadera, nie dają
ani jednego fragmentu. W najgęstszym zmierzonym miejscu (kompleks leśny) na GPU
idzie 268 tys. trójkątów, czyli **+23 % względem stanu przed zmianami**, przy
**+4 drawcallach**.

Koszt procesora (Node, M-series, three bez WebGL):

| scenariusz | wynik |
|---|---|
| `createWorld()` | 119 ms → **139 ms** (jednorazowo, przy ładowaniu) |
| lot 180 m/s, 1800 klatek | **0,030 ms/klatkę** średnio, **0,41 ms** maksymalnie, zero klatek > 1 ms |
| lot 3000 m/s (17× szybciej niż samolot), 600 klatek | 0,124 ms/klatkę średnio, **0,43 ms** maksymalnie |
| teleportacja (start lotu, zmiana lotniska) | jednorazowo ~20 ms — pełna przebudowa wszystkich pól |

Pełna przebudowa zdarza się w momencie, w którym i tak powstaje model samolotu
(start lotu), więc nie psuje płynności w locie. `timewarp` ×4 (720 m/s) mieści
się w budżecie z zapasem — kafel przekraczany jest co ~50 klatek, a odświeżenie
brzegowego rzędu trwa 5 klatek.

Pamięć: pule macierzy instancji to 21 434 × 64 B ≈ **1,4 MB**, plus podręczna
mapa wysokości siatki (limit 30 000 wpisów, czyszczona po przekroczeniu).

---

## 5. HUD — radiowysokościomierz

Element budowany jest **dynamicznie w JS** (`buildRadioAltimeter()` w `hud.js`),
bo `index.html` i `style.css` należą do innych modułów. Arkusz stylów wstrzykiwany
jest raz, jako `<style id="hud2-style">`, wszystkie klasy mają prefiks `hud2-`.
Blok dokleja się do `#altBox` (zapasowo do rodzica `#alt`).

```
NAD TERENEM
1240 ft RA
TEREN 640 m
```

* widoczny gdy `altAglFt < 8000`,
* rozdzielczość 10 ft do 2500 ft, dalej 50 ft (mniej migotania cyfr),
* `altAglFt < 500` → odczyt na czerwono (`#ff5c5c`, zbliżanie do ziemi),
* `TEREN` = `(altFt − altAglFt) × 0,3048`, zaokrąglone do 10 m;
  powyżej 700 m napis rozjaśnia się i żółknie (`#ffd24c`) — sygnał „lecisz nad terenem wysokim",
* czcionka monospace, etykieta 9 px z rozstrzeleniem 1,5 px, kolor `#4cc2ff` — jak reszta HUD-a.

### Jeśli integrator woli mieć znacznik na stałe w `index.html`

Nie jest to potrzebne — `hud.js` zawsze tworzy element sam i działa bez zmian
w `index.html`. Gdyby jednak znacznik miał trafić na stałe do pliku, należy:

1. wkleić poniższy fragment do `<div class="tape" id="altBox">`,
2. przenieść zawartość `RA_CSS` z `hud.js` do `style.css`,
3. w `createHUD()` zastąpić `buildRadioAltimeter()` odczytem gotowych węzłów
   (`el('hud2Ra')` + `querySelector('b')` itd.) — reszta logiki zostaje bez zmian.

```html
<!-- wewnątrz <div class="tape" id="altBox"> -->
<div class="hud2-ra hud2-off" id="hud2Ra">
  <label>NAD TERENEM</label>
  <b>0</b><small>ft RA</small>
  <div class="hud2-terrain">TEREN <i>0</i> m</div>
</div>
```

---

## 6. Opcjonalne wpięcia w `main.js` (nic z tego nie jest wymagane)

### 6.1. Ostrzeżenie o terenie — już jest, nic nie trzeba robić

`main.js` ma `updateTerrainWarning()` (predykcja po torze lotu + `hintRepeat`),
a `audio.js` własny sygnał dźwiękowy. Odczyt **RA** na HUD-zie jest teraz trzecim,
ciągłym kanałem tej samej informacji — razem tworzą komplet: liczba, barwa, dźwięk.

### 6.2. Tryb oszczędny na słabsze telefony

`createWorld(scene)` celowo **nie** dostał dodatkowego parametru — sygnatura jest
kontraktem. Gdyby potrzebny był przełącznik jakości, najprościej zmienić stałe
na górze `world.js`:

| stała | wartość domyślna | „oszczędna" |
|---|---|---|
| `FIELD_CONIFER.per` | 150 | 80 |
| `FIELD_BROADLEAF.per` | 70 | 36 |
| `FIELD_BUSH.grid` | 5 | 3 |
| `CLOUD_COUNT` | 260 | 140 |

Zejście do kolumny „oszczędnej" obniża pulę instancji z 21 434 do ~11 000
i pulę trójkątów o ~90 tys., bez zmiany liczby drawcalli.

⚠ `TERRAIN_SEGMENTS` **nie** nadaje się na przełącznik jakości — jest importowane
z `terrain.js` i wspólne z fizyką; obniżenie go zmienia teren, po którym jeżdżą koła.

### 6.3. Kolejność wywołań w pętli — już poprawna

`main.js` woła `rig.update(...)` **przed** `world.update(...)`, więc roślinność
strumieniuje się wokół ostatecznej pozycji kamery w tej samej klatce. Nic do zmiany.

---

## 7. Uwagi dla autora `weather.js`

* `scene.getObjectByName('trees')` dalej zwraca główny `InstancedMesh` roślinności
  (iglaste). Doszły **dodatkowe** siatki: `treesBroadleaf`, `bushes`, `farms`, `masts`
  (`rocks` jak dotąd). Jeśli pogoda ma np. przyciemniać roślinność, warto objąć
  wszystkie — ale `'trees'` wystarczy, żeby nic się nie wywróciło.
* Wszystkie pola roślinności mają `frustumCulled = false` i **zmienne macierze
  instancji** — nie należy nadpisywać `instanceMatrix` ani `count`; kolor, materiał
  i `visible` są bezpieczne.
* `terrain.material` ma teraz `map` (faktura detalu) i `color ≈ 1,133` (kompensacja
  jasności tekstury). Przy zmianie barwy terenu przez pogodę trzeba tę kompensację
  uwzględnić — np. mnożąc, a nie ustawiając `color` na wprost.
* **`scene.fog.density` wynosi teraz 0,000034** (dawniej 0,000016) — to jedna
  z czterech głównych napraw wrażenia wysokości. `weather.js` nadpisuje gęstość
  wzorem `FOG_K / visibility` (`FOG_K = 1.73`), więc gdy pogoda jest aktywna,
  decyduje jej `visibility`:

  | preset | `visibility` | wynikowa gęstość | efekt |
  |---|---|---|---|
  | `dzien` (obecnie) | 108 000 m | 0,000016 | **dal znów przestaje blaknąć** — stan sprzed naprawy |
  | **zalecane dla `dzien`** | **51 000 m** | 0,000034 | zgodne z nową bazą `world.js` |
  | `zlota-godzina` | 45 000 m | 0,000038 | w porządku |
  | `swit` | 20 000 m | 0,000087 | w porządku |

  Komentarz przy `dzien` mówi „wartości zgodne z domyślnym stanem world.js" —
  po tej zmianie zgodna jest widzialność ok. 51 km, nie 108 km. Pozostałe presety
  mają już mgłę gęstszą od bazowej, więc nic nie tracą.
* Roślinność nie ma żadnego odpowiednika w `weather.js` i nie trzeba jej dotykać;
  gdyby pogoda miała ją przyciemniać (deszcz, zmierzch), bezpieczne są
  `material.color` wszystkich sześciu siatek wymienionych wyżej.
* `CLOUD_COUNT` wzrosło ze 120 do 260, a chmury są billboardami zwróconymi do kamery
  także w pionie — macierze instancji `'clouds'` są przeliczane **co klatkę**
  w `world.update()`, więc pogoda nie powinna ich nadpisywać (bezpieczne są
  `material.opacity`, `material.color` i `visible`).
* Uniformy nieba (`topColor`, `horizonColor`, `exponent`) i `world.sunLight` bez zmian.

---

## 8. Weryfikacja

```
node --check src/world.js && node --check src/hud.js && node --check src/cameraRig.js
npx vite build          # ✓ built in ~0,6 s
```

Testy uruchamiane na prawdziwym `three` w Node (bez WebGL, atrapa `document`/canvas):

| test | zakres | wynik |
|---|---|---|
| kontrakt świata | zwracane pola, `sunLight`, nazwy obiektów (`trees`, `skyDome`, grupy lotnisk, uniformy nieba) | 9/9 OK |
| strumieniowanie | 600 klatek / 30 km + 1800 klatek z realną prędkością: stała liczba obiektów, drawcalli i instancji, `updateRanges` nie rosną, `dispose()` czyści scenę | 6/6 OK |
| osadzenie na terenie | raycast w siatkę terenu dla 752 instancji sześciu rodzajów — odchylenie równe dokładnie celowemu zagłębieniu | 6/6 OK |
| teren i niebo | tekstura detalu (repeat 620, anisotropy, przestrzeń liniowa, kompensacja jasności), gęstość mgły, chmury widoczne z góry i pionowe z boku | 14/14 OK |
| kamera | kadr zależny od AGL, odporność na brak `altitudeAGL` i `flight = null`, wszystkie cztery tryby | 9/9 OK |
| HUD | pojawianie się i znikanie RA na progach 8000/500 ft, rozdzielczość odczytu, `TEREN` i wyróżnienie terenu wysokiego, brak `altAglFt` | 19/19 OK |
