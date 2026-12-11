# Integracja `src/instruments.js` — sztuczny horyzont i wskaźnik kursu

Moduł dokłada dwa przyrządy, o które prosił gracz:

1. **żyroskop pionowy** — sztuczny horyzont (pochylenie + przechył),
2. **żyroskop poziomy** — busolę/HSI z **kursem podejścia do pasa**.

Nie dotyka żadnego istniejącego pliku: kontener, style (prefiks `inst-`)
i oba `<canvas>` powstają w locie. Nie dubluje też sąsiadów:

| czego tu nie ma | kto to robi |
| --- | --- |
| wysokość nad terenem (radiowysokościomierz) | `src/hud.js` |
| belki ILS / ścieżka schodzenia / PAPI | `src/approach.js` |
| taśmowa busola u góry ekranu | `src/hud.js` + `index.html` |

---

## 1. Najkrótsza integracja (4 linijki)

### a) import — obok pozostałych modułów w `main.js`

```js
import { createHUD } from './hud.js';
import { createInstruments } from './instruments.js';   // <— dodaj
```

### b) utworzenie — obok `createHUD()`

```js
const hud = createHUD();
const inst = createInstruments();          // <— dodaj
```

Skala ustawia się sama na podstawie rozmiaru okna (patrz §5), więc
`setScale()` nie jest potrzebne do działania.

### c) start lotu — w `startFlight()`, obok `hud.show(true)`

```js
  hud.show(true);
  hud.setTimewarp(1);

  inst.setTarget(to);        // kurs podejścia moduł wyliczy sam
  inst.setVisible(true);     // <— dodaj obie linijki
```

### d) pętla klatek — w `frame()`, zaraz po `hud.update(hudData)`

```js
    hud.update(hudData);

    instInfo.destName = toAirport.name;
    instInfo.distanceM = distToDest;
    instInfo.bearingDeg = hudData.bearingDeg;
    inst.update(dtWorld, flight, instInfo);   // <— dodaj
```

gdzie `instInfo` to **jeden obiekt utworzony raz** obok `hudData`
(zero śmieci dla GC w pętli):

```js
const instInfo = {
  destName: '',
  distanceM: NaN,
  bearingDeg: NaN,
  windDirDeg: NaN,
  windSpeedMs: NaN,
  approachState: null,
};
```

`dtWorld` jest już liczone w `frame()`
(`gameState === 'flying' ? dtSim : gameState === 'paused' ? 0 : dtReal`)
— to właściwy krok czasu: w pauzie wynosi 0, więc przyrządy zamierają,
a przy przyspieszeniu czasu (×2, ×4) wygładzanie nadąża za fizyką.

---

## 2. Kurs podejścia — trzy warianty

Moduł musi wiedzieć, **którym z dwóch kierunków pasa** gracz ma podchodzić
(pas ma `heading` i `heading + 180`). Kolejność pierwszeństwa:

### Wariant A — nic nie podajesz (zalecany na start)

```js
inst.setTarget(to);
```

Moduł sam wybiera kierunek: bierze **namiar z samolotu na lotnisko** (gdy
jest dalej niż 1 km) i wskazuje ten koniec pasa, do którego zmiana kursu
jest mniejsza. Jest histereza 20°, więc zakręty w strefie oczekiwania nie
przerzucają podpowiedzi z pasa 09 na 27 i z powrotem.

### Wariant B — liczysz kurs sam z danych lotniska

```js
import { pickApproachCourse } from './instruments.js';

const course = pickApproachCourse(
  to,                      // lotnisko z AIRPORTS
  flight.position.x,
  flight.position.z,
  flight.headingDeg
);
inst.setTarget(to, course);
```

Albo zupełnie ręcznie, jeśli chcesz narzucić konkretny pas:

```js
inst.setTarget(to, to.heading);        // zawsze pas „w stronę heading"
inst.setTarget(to, to.heading + 180);  // zawsze pas odwrotny
```

Wartości dla trzech lotnisk w grze:

| lotnisko | `heading` | pasy | samolot nadlatuje z… | kurs podejścia |
| --- | --- | --- | --- | --- |
| WAW | 90 | 09 / 27 | zachodu | **090** |
| WAW | 90 | 09 / 27 | wschodu | **270** |
| ALP | 150 | 15 / 33 | północnego zachodu | **150** |
| ALP | 150 | 15 / 33 | południowego wschodu | **330** |
| ISL | 20 | 02 / 20 | południa | **020** |
| ISL | 20 | 02 / 20 | północy | **200** |

### Wariant C — bierzesz kurs z `approach.js` (najlepsza spójność)

Jeśli w projekcie działa już asystent podejścia, przekaż jego stan — HSI
pokaże **dokładnie ten sam próg**, co wskaźnik ILS, zamiast własnego wyboru:

```js
const apSt = approach.update(dtWorld, flight);  // approach.js
instInfo.approachState = apSt;                  // zawiera approachCourse
inst.update(dtWorld, flight, instInfo);
```

`instruments.js` czyta z tego obiektu wyłącznie `approachState.approachCourse`
(liczba w stopniach). Jeśli pole jest `NaN` albo obiektu nie ma — moduł
wraca do wariantu A. Jawny kurs z `setTarget(ap, kurs)` ma pierwszeństwo
nad `approachState`.

---

## 3. Wiatr (opcjonalnie, ale bardzo przydatne przy lądowaniu)

`src/weather.js` udostępnia kierunek i siłę wiatru. Jeśli moduł pogody jest
już podpięty, wystarczy dopisać dwa pola w pętli:

```js
instInfo.windDirDeg = weather.windDirectionDeg;  // skąd wieje [°]
instInfo.windSpeedMs = weather.windSpeedMs;      // [m/s]
```

Wtedy HSI pokazuje strzałkę wiatru (dokąd wieje, względem dzioba) oraz
składową boczną w węzłach, liczoną **względem kursu podejścia**, np.:

```
WIATR 240°/14 kt • BOCZNY 7 kt Z PRAWEJ
```

Powyżej 12 kt wiatru bocznego napis robi się żółty. Bez tych pól linijka
wiatru po prostu się nie pokazuje — nic nie trzeba wyłączać.

---

## 4. Menu, pauza, koniec lotu

`setVisible(false)` nie tylko chowa przyrządy — **zatrzymuje całe
przeliczanie i przerysowywanie** (potwierdzone testem: 120 klatek po
ukryciu = 0 przerysowań). Warto więc podpiąć go wszędzie tam, gdzie
`hud.show(...)`:

```js
function pauseGame()      { ...; inst.setVisible(false); }
function resumeGame()     { ...; inst.setVisible(true);  }
function showMenuScreen() { ...; inst.setVisible(false); }
function finishLanding()  { ...; inst.setVisible(false); }   // modal wyniku
function handleTerrainCrash() { ...; inst.setVisible(false); }
```

Po `setVisible(true)` przyrząd **nie dojeżdża** do wartości — wskazuje
prawdę od pierwszej klatki (wygładzanie startuje od bieżącego stanu).

Przy powrocie do menu warto wyczyścić cel:

```js
inst.setTarget(null);
```

`inst.dispose()` jest potrzebne tylko przy całkowitym zamykaniu gry
(usuwa kontener z DOM i odpina nasłuch `resize`/`orientationchange`).

---

## 5. Skala: telefon kontra monitor

Domyślnie moduł skaluje się sam przy każdej zmianie rozmiaru okna:

```
skala = clamp( min(szerokość/1200, wysokość/880), 0.44, 1 )
```

| okno | skala | szerokość przyrządów |
| --- | --- | --- |
| 1920 × 1080 | 1,00 | 660 px |
| 1280 × 800 | 0,91 | 600 px |
| 1024 × 700 | 0,80 | 528 px |
| iPhone 14 poziomo (844 × 390) | 0,44 | 290 px |
| iPhone SE poziomo (667 × 375) | 0,44 | 290 px |

Jeśli integrator chce decydować sam:

```js
inst.setScale(window.innerWidth < 760 ? 0.7 : 1);  // ręcznie
inst.setScale(0);                                  // powrót do automatu
```

albo wyłączyć automat już przy tworzeniu:

```js
const inst = createInstruments({ autoScale: false });
```

---

## 6. Gdzie to siedzi na ekranie i jak to przenieść

Kontener `.inst-wrap` jest `position:fixed`, wyśrodkowany poziomo
(`left:50%`), a pionowo stoi na **60 % wysokości okna** (55 % przy oknie
niższym niż 560 px, 48 % poniżej 440 px). Dwa panele rozchodzą się na boki,
zostawiając **szczelinę 280 px na osi ekranu** — to korytarz dla wskaźnika
ILS z `approach.js` (ten ma 140 px szerokości).

Zajęte miejsca, które układ omija:

| miejsce | kto tam jest |
| --- | --- |
| góra-lewo / góra-środek / góra-prawo | prędkość, busola taśmowa, wysokość |
| lewa krawędź, 50 % wysokości | ciąg, V/S, flagi (`.hud-left`) |
| prawa krawędź, 50 % wysokości | minimapa i nawigacja (`.hud-right`) |
| środek, 53 % wysokości | wskaźnik ILS (`approach.js`) |
| 18 % od dołu, środek | komunikaty (`#message`) |
| dolne rogi | sterowanie dotykowe |

### Przeniesienie przyrządów gdzie indziej

Wszystko siedzi w jednej regule CSS w `instruments.js` (stała `CSS`,
selektor `.inst-wrap`). Trzy rzeczy, które trzeba wtedy ruszyć:

1. **`top`** (i progi `@media (max-height: …)`) — pionowe położenie.
2. **`gap`** — szerokość korytarza na wskaźnik ILS. Jeśli przenosisz
   przyrządy poza oś ekranu, korytarz przestaje być potrzebny i `gap`
   można zmniejszyć do kilkunastu pikseli.
3. **Szerokość paneli** — `.inst-adi, .inst-hsi { width:190px }`.
   **Obie muszą być równe.** Kontener jest wyśrodkowany, więc przy różnych
   szerokościach szczelina zjeżdża z osi ekranu i jeden z przyrządów
   wchodzi na wskaźnik ILS (dokładnie ten błąd wyszedł w testach układu).

Chcąc rozdzielić przyrządy (np. horyzont nisko po lewej, HSI nisko po
prawej), najprościej zmienić `.inst-wrap` na:

```css
.inst-wrap{ left:0; right:0; width:100%; justify-content:space-between;
            padding:0 4vw; transform:none; gap:0; }
```

i w `applyScale()` zamienić `transform` na `zoom`/skalowanie paneli —
`transform:none` na kontenerze znosi obecne `translate(-50%,-50%)`.

Alternatywnie można też podpiąć kontener pod inny element:

```js
const inst = createInstruments({ parent: document.getElementById('hud') });
```

(wtedy przyrządy znikają razem z `#hud` po dodaniu mu klasy `hidden`).

---

## 7. Pełne API

```js
const inst = createInstruments(opts?);
```

| wywołanie | opis |
| --- | --- |
| `inst.setTarget(airport, approachHeadingDeg?)` | lotnisko (obiekt z `AIRPORTS` albo id) i kurs pasa; bez kursu moduł wybiera sam. Zwraca wybrany kurs. |
| `inst.update(dt, flight, info?)` | jedna klatka. `flight` może być `null`, `info` pominięte. |
| `inst.setVisible(bool)` | pokazuje/chowa **i** włącza/wyłącza przerysowywanie. |
| `inst.setScale(number)` | skala ręczna; `0` wraca do automatycznej. |
| `inst.dispose()` | usuwa z DOM, odpina nasłuch okna. |
| `inst.state` | bieżące wskazania (ten sam obiekt co klatkę). |
| `inst.approachCourse` | pokazywany kurs podejścia [°]. |
| `inst.drawCount` | liczba przerysowań od startu (diagnostyka). |
| `inst.element` | kontener DOM. |
| `pickApproachCourse(ap, x, z, hdg, prev?)` | eksport pomocniczy, czysta funkcja. |

`opts`: `{ parent, autoScale }`.

`info` (wszystkie pola opcjonalne):

| pole | jednostka | gdy brak |
| --- | --- | --- |
| `destName` | tekst | nazwa z lotniska celu |
| `distanceM` | metry | liczone z pozycji samolotu i lotniska |
| `bearingDeg` | stopnie | liczony z pozycji samolotu i lotniska |
| `windDirDeg` | stopnie (skąd wieje) | linijka wiatru ukryta |
| `windSpeedMs` | m/s | linijka wiatru ukryta |
| `approachState` | obiekt z `approach.js` | wybór kursu wariantem A |

`inst.state`:

```js
{
  headingDeg, pitchDeg, bankDeg,      // wskazania (wygładzone)
  approachCourseDeg, runwayLabel,     // np. 90 i '09'
  turnDeg,                            // + = skręć w prawo, - = w lewo
  turnSide,                           // 'L' | 'R' | 'ON'
  bearingDeg, distanceNm,
  headwindKt,                         // + czołowy, - tylny
  crosswindKt,                        // + z prawej, - z lewej
  drawCount
}
```

Przydaje się do podsumowania lotu, np. „podszedłeś pasem 09 przy wietrze
bocznym 11 kt z lewej".

---

## 8. Założenia, na których moduł stoi

- **Znak przechyłu**: `flight.bank > 0` = przechył **w prawo**
  (konwencja z `physics.js`). Linia horyzontu obraca się o `-bank`, więc
  przy przechyle w prawo ziemia wychodzi po prawej stronie tarczy.
  Gdyby `physics.js` kiedyś zmienił konwencję, wystarczy odwrócić znak
  w jednym miejscu: `raw.bank = num(flight.bank) * RAD`.
- **Znak pochylenia**: `flight.pitch > 0` = dziób w górę.
- **Kurs**: `flight.headingDeg` 0–360, 0 = północ, 90 = wschód.
- **Pozycja**: `flight.position.x/z` w metrach, `-Z` = północ.
- **Wygładzanie**: `1 - exp(-k·dt)`, `k = 12` dla pochylenia i przechyłu
  (τ ≈ 83 ms), `k = 9` dla kursu, `k = 5` dla namiaru, `k = 2` dla wiatru.
- **Odświeżanie**: maksymalnie 30 razy na sekundę, niezależnie od FPS gry.
- **devicePixelRatio**: ograniczony do 2.

## 9. Co sprawdzono

| test | wynik |
| --- | --- |
| `node --check src/instruments.js` | OK |
| 600 klatek lotu (pochylenie ±30°, przechył ±60°, kurs 0–360°) | bez wyjątków, bez NaN w argumentach rysowania |
| limit 30 FPS | 301 przerysowań na 600 klatek (10,0 s) = 30,1/s |
| `setVisible(false)` | 0 przerysowań na 120 klatek |
| `update(dt, null)` / brak `info` / `dt = NaN` | bez wyjątku |
| kursy podejścia WAW/ALP/ISL | zgodne z tabelą z §2 |
| „skręć w lewo/prawo" przez 0/360° | 350° → 010° daje **w prawo 20°** |
| znak przechyłu | `bank = +30°` przesuwa ziemię w prawo, `x = sin 30° = 0,500` |
