# Hamulce aerodynamiczne (spoilery) i odwracacze ciągu (rewers)

Dokument powstał przy realizacji zgłoszenia gracza:

> „Jeszcze dorzuć hamulce aerodynamiczne. Jeszcze daj odwracacza ciągu."

Powód był mierzalny: przy ciągu 1 % w zniżaniu 3° samolot utrzymywał prędkość
niemal bez zmian (243 kt → 223 kt przez 2 minuty), bo grawitacja kompensowała
opór. Gracz nie miał czym zgubić prędkości ani skrócić dobiegu.

**Pliki zmienione:** `src/physics.js`, `src/aircraft.js`, `src/input.js`.
**Pliki NIEtknięte:** `src/main.js`, `src/hud.js`, `index.html`, `src/style.css`
i cała reszta `src/` — wszystko, co integrator ma ewentualnie dopisać, jest
w sekcji 6, w postaci gotowej do wklejenia.

> **UWAGA — stan repozytorium.** Commit `91198e4` zabrał już `aircraft.js`,
> `input.js` i większość `physics.js`, ale powstał **przed** poprawką drgania
> odwracaczy (sekcja 1.4). W drzewie roboczym leży niezacommitowana zmiana
> `src/physics.js` — `_updateReverse()` + pole `_reverseCmd`. **Trzeba ją
> zacommitować**, inaczej w wersji oddanej graczowi odwracacze będą
> przełączać się co klatkę przy ok. 15 m/s.

> **Dobra wiadomość dla integratora:** żeby spoilery i rewers DZIAŁAŁY, nie
> trzeba zmieniać ani jednej linii w `main.js`. `physics.js` czyta nowe pola
> wprost z `input.controls`, a `main.js` już przekazuje tam cały ten obiekt
> (`flight.update(step, input.controls)`). Sekcja 6 to wyłącznie **warstwa
> informacyjna**: wskaźniki HUD, komunikaty, dźwięk i spis klawiszy.

---

## 1. Decyzje projektowe i dlaczego takie

### 1.1 Spoilery — wartość ciągła, dźwignia skokowa

Wybrałem **hybrydę**, nie czyste 0/1/2/3 ani czyste 0..1:

| pole | typ | po co |
|---|---|---|
| `flight.spoilers` | 0..1 ciągłe | **to widzi fizyka** — opór rośnie gładko, bez skoku |
| `flight.spoilerNotch` | 0/1/2/3 | **to widzi gracz i HUD** — dźwignia ma wyczuwalne położenia |
| `controls.spoilers` | 0/1/2/3 | polecenie z `input.js` (dźwignia pilota) |

Powód jest praktyczny: gdyby fizyka pracowała na wartości skokowej, skok 0→3
w jednej klatce dawałby natychmiastowy przyrost oporu i utratę nośnej, a to
dokładnie ten scenariusz, który miał nie zabijać gracza tuż nad pasem.
Gdyby z kolei dźwignia była ciągła, gracz nie miałby żadnego punktu odniesienia
(„ile mam tych spoilerów?").

Czasy ruchu powierzchni — **zmierzone na gotowym modelu**:

| przejście | czas |
|---|---|
| 0 → 3 (pełne wysunięcie) | **1,70 s** |
| 3 → 0 (pełne schowanie) | **1,50 s** |
| 0 → 1 (jedno położenie) | **0,58 s** |

### 1.2 Trzy osobne skutki spoilerów

| skutek | realizacja | stała |
|---|---|---|
| wzrost oporu | `dragMul += spoilers * perf.spoilerDrag` | `spoilerDrag` per samolot |
| utrata nośnej w locie | wyższa `stallSpeedEffective` + stałe tonięcie | `SPOILER_STALL_PENALTY`, `SPOILER_SINK` |
| docisk do pasa | skuteczność hamulców kół zależna od obciążenia podwozia | `GROUND_LIFT`, `SPOILER_LIFT_DUMP` |

Trzeci punkt jest najważniejszy i wymaga wyjaśnienia, bo zmienia zachowanie
hamulców także wtedy, gdy spoilerów nie ma.

**`FlightModel._wheelLoad()`** liczy, jaki ułamek ciężaru faktycznie spoczywa
na kołach:

```
lift      = GROUND_LIFT * (v / Vs)² * (1 − SPOILER_LIFT_DUMP * spoilers)
wheelLoad = clamp(1 − lift, MIN_WHEEL_LOAD, 1)
hamowanie = perf.brakeForce * 4.5 * wheelLoad
```

Tuż po przyziemieniu samolot leci przy 1,2-1,4 Vs, więc skrzydło niesie jeszcze
prawie cały jego ciężar i hamulce kół **nie mają w co gryźć** — to jest realny
powód, dla którego spoilery są na pasie ważniejsze od własnego oporu. Dopiero
ich wysunięcie zrzuca maszynę na podwozie.

Trzy skutki uboczne, wszystkie sprawdzone:

* **hamulec postojowy działa jak dotąd** — przy `v = 0` wychodzi `wheelLoad = 1,0`,
  czyli dokładnie poprzednia siła. Test T7(a) z `naprawa-kolizji.md` przechodzi
  bez zmian (patrz 5.6);
* **rozbieg przy starcie bez zmian** — na rozbiegu hamulce nie są wciśnięte;
* **dobieg bez spoilerów wydłużył się 2-3×**. To jest zamierzone i to jest
  właśnie ta „luka w rozgrywce", o którą prosił gracz (porównanie w 5.2).

### 1.3 Rewers — dlaczego 0,24 … 0,45 i dlaczego A380 ma najmniej

```
revFade   = clamp(v / REVERSE_FADE_SPEED, 0, 1)
revFactor = 1 − reverse * revFade * (1 + perf.reverseEfficiency)
thrust    = spool * perf.thrust * ρ^0,85 * revFactor
```

Przy pełnym rozłożeniu i prędkości powyżej 25 m/s `revFactor = −reverseEfficiency`,
czyli ciąg działa **przeciwnie** i jest proporcjonalny do `spool`.
**Gracz musi dodać gazu, żeby mocniej hamować** — o to chodziło w zgłoszeniu.

Zróżnicowanie maszyn nie jest wzięte z liczby silników wprost (to byłoby mylące),
tylko z tego, **ile silników ma w ogóle odwracacz**:

| samolot | silników | z rewersem | `reverseEfficiency` | uzasadnienie |
|---|---|---|---|---|
| B737 | 2 | 2 | **0,45** | oba silniki, rewers kaskadowy — pełne ok. 45 % ciągu nominalnego |
| A380 | 4 | 2 | **0,24** | **w A380 odwracacze mają tylko dwa wewnętrzne silniki** — zewnętrzne wiszą poza krawędzią pasa i zasysałyby brud |
| An-225 | 6 | 4 | **0,36** | rewers na czterech silnikach z sześciu |

Efekt w rozgrywce: najcięższa maszyna NIE jest automatycznie najlepsza
w hamowaniu, a A380 wymaga wcześniejszego użycia kół i spoilerów.

### 1.4 Rewers nie może cofać samolotu — trzy zabezpieczenia

1. **`revFade`** — poniżej 25 m/s siła hamująca maleje liniowo do zera.
   Przy `v = 0` wynosi dokładnie 0, więc `Math.max(0, …)` nigdy nie jest
   „napierane" od dołu.
2. **Progi prędkości** — odwracacze w ogóle się nie rozłożą poniżej 20 m/s,
   a rozłożone chowają się poniżej 15 m/s (realne silniki robią tak, żeby nie
   zassać własnych spalin).
3. **Zatrzask histerezy** (`_reverseCmd`) zamiast testu bieżącego rozłożenia.

Punkt 3 to realny błąd, który znalazłem w pierwszej wersji i naprawiłem.
Warunek `const deployed = this.reverse > 0.01` powodował, że przy prędkości
dokładnie na progu chowania stan przełączał się **co klatkę**:

```
PRZED (test 6, B737, rewers + pełny gaz, bez hamulców kół):
t=15.5 v=15.054 rev=0.617      t=17.5 v=15.017 rev=0.960
t=16.0 v=14.966 rev=0.890      t=18.0 v=15.023 rev=0.723
t=16.5 v=15.050 rev=0.863      t=18.5 v=14.963 rev=0.907
```

Klapy odwracaczy furkotałyby, a dźwięk terkotał. Po naprawie stan zmienia się
tylko na progach i cykl trwa ok. 4 s (15 → 21 → 15 m/s), co jest zachowaniem
fizycznie poprawnym dla kogoś, kto trzyma rewers i pełny gaz bez hamulców.

### 1.5 Automatyczne wysunięcie po przyziemieniu

Zasada: **jeśli pilot wysunął spoilery choć raz w powietrzu, po przyziemieniu
wychodzą same na maksimum.** To odwzorowanie realnego uzbrajania spoilerów
przed lądowaniem.

```
uzbrojenie:  !onGround && ctrl.spoilers > 0   =>  spoilersArmed = true
wyzwolenie:  moment przyziemienia              =>  _autoSpoilers = true, notch = 3
skasowanie:  JAKAKOLWIEK zmiana ctrl.spoilers  =>  _autoSpoilers = false
```

Ostatnia linia jest ważna: **pilot zawsze ma ostatnie słowo**. Naciśnięcie `X`
albo `Z` po przyziemieniu natychmiast odbiera sterowanie automatowi.

`update()` zwraca w kroku przyziemienia `spoilersAuto: true` — na tej podstawie
`main.js` może pokazać komunikat (sekcja 6.3).

---

## 2. Nowe parametry w `aircraft.js`

Dodane **wyłącznie nowe pola**; żadne istniejące nie zostało zmienione.

| samolot | `spoilerDrag` | `reverseEfficiency` |
|---|---|---|
| An-225 | **1,5** | **0,36** |
| A380 | **1,4** | **0,24** |
| B737 | **1,2** | **0,45** |

`spoilerDrag` to przyrost mnożnika oporu przy pełnym wysunięciu. Dla
odniesienia: podwozie daje `+0,35`, każde położenie klap `+0,18`. Pełne
spoilery są więc 3-4 razy „droższe" od wypuszczonego podwozia — i o to chodzi.

Wartości rosną z rozpiętością skrzydła (więcej powierzchni na płyty), ale
charakter maszyn wychodzi z połączenia z masą: An-225 ma najwyższy `spoilerDrag`
i mimo to hamuje najwolniej, bo waży 520 t.

`physics.js` czyta oba pola przez `?? wartość domyślna` (`1.3` i `0.4`), więc
specyfikacja bez tych pól nadal działa.

---

## 3. Sterowanie — wybrane klawisze i dlaczego

### 3.1 Przegląd zajętości

Przeszedłem **cały** `src/` pod kątem nasłuchów klawiatury. Nasłuchy są
dokładnie dwa: `src/input.js` (`keydown`/`keyup` na `window`) i `src/ui.js:244`
(`Enter` na `document`, tylko przy widocznym menu). Pozostałe moduły klawiatury
nie dotykają.

| kod | zajęte przez |
|---|---|
| `KeyW` `KeyS` `KeyA` `KeyD` `KeyQ` `KeyE` | osie sterowe |
| `Arrow*` | osie sterowe (duplikat W/S/A/D) |
| `Space` | hamulce (trzymane) |
| `KeyG` `KeyF` `KeyC` `KeyT` | podwozie / klapy / kamera / czas |
| `KeyP` `Escape` | pauza |
| `Shift*` `Control*` | ciąg płynny |
| `Digit0-9` `Numpad0-9` `NumpadAdd` `Equal` | ciąg skokowy |
| `Enter` | `ui.js` — start lotu z menu |
| **`KeyB` `KeyI`** | **zarezerwowane** w `docs/integracja-approach.md` (bramki podejścia, wskaźnik ILS) |
| **`KeyM`** | **zarezerwowane** w `docs/integracja-audio.md` (wyciszenie) |

### 3.2 Wybór

| klawisz | akcja | uzasadnienie |
|---|---|---|
| **`X`** | spoilery: cykl **0 → 1 → 2 → 3 → 0** | wolny, blisko lewej ręki trzymającej WASD, jedno naciśnięcie = jedno położenie; zawijanie pozwala obsłużyć całą dźwignię jednym klawiszem i jednym przyciskiem dotykowym |
| **`Z`** | spoilery: **natychmiast 0** | droga ucieczki. Przy zawijaniu z położenia 2 do zera trzeba by nacisnąć `X` dwa razy — za wolno, gdy gracz zorientuje się, że wysunął spoilery za nisko nad pasem. `Z` sąsiaduje z `X`, więc obie ręce zostają na miejscu |
| **`R`** (trzymany) | rewers | mnemonika („**R**ewers"), wolny, i — co ważniejsze — **akcja trzymana musi wyglądać jak hamulec**, bo tak działa `Space`. Gracz uczy się jednego wzorca: trzymasz = hamuje, puszczasz = przestaje |

Kolizji nie ma: `KeyX`, `KeyZ`, `KeyR` nie występują w żadnym pliku `src/`
ani w żadnej rezerwacji z `docs/`.

### 3.3 Architektura w `input.js` — dlaczego NIE `consumeActions()`

| pole | sposób | powód |
|---|---|---|
| `controls.reverse` | boolean trzymany | 1:1 jak `controls.brakes` — ten sam wzorzec, ten sam cykl życia |
| `controls.spoilers` | liczba 0..3 | **to położenie dźwigni, nie zdarzenie** |

`consumeActions()` jest dla zdarzeń jednorazowych, które `main.js` musi
przetworzyć (`gear`, `flaps`, `view`, `timewarp`). Spoilery to stan ciągły,
a nie zdarzenie — gdyby przechodziły przez `consumeActions()`, `main.js`
musiałby trzymać własną kopię położenia dźwigni i przy każdym restarcie lotu
ją synchronizować. Trzymanie stanu w `input.js` i czytanie go wprost przez
`physics.js` jest o jedną warstwę krótsze i **nie wymaga żadnej zmiany
w `main.js`**.

Konsekwencja projektowa, świadoma: **dźwignia spoilerów przeżywa `releaseAll()`**
(utratę fokusu okna, pauzę, ukrycie karty). Dźwignia w prawdziwym samolocie nie
wraca do zera dlatego, że pilot odwrócił wzrok. Zeruje ją dopiero `reset()`,
czyli początek nowego lotu. `controls.reverse` — przeciwnie — jest zwalniany
przez `releaseAll()`, `releaseKeys()`, `releaseNonModifiers()` i `setEnabled(false)`,
dokładnie jak `kbBrake`.

### 3.4 Sterowanie dotykowe

`index.html` jest poza moim zakresem, więc oba przyciski powstają **dynamicznie**
w `input.js` (`ensureTouchButton()`) i są dopinane do istniejącego
kontenera `#touchBtns`:

```
<button data-act="spoilers">SPOIL</button>
<button data-act="reverse">REW</button>
```

Reguły `#touchBtns button` i `#touchBtns button.on` ze `style.css` (linie 365-372)
działają na **każdy** przycisk-potomek, więc nowe elementy dziedziczą wygląd,
rozmiar i podświetlenie bez żadnej zmiany w arkuszu. Przyciski są tworzone
PRZED pętlą `btnsEl.querySelectorAll('button[data-act]')`, więc dostają
identyczny komplet nasłuchów (`pointerdown`/`up`/`cancel`/`lostpointercapture`/
`contextmenu`) co przyciski z `index.html`.

Dwa niuanse obsłużone w kodzie:

* `REW` zachowuje się jak `HAM` — podświetlenie na czas dotknięcia;
* `SPOIL` to dźwignia, więc podświetlenie **zostaje** przy położeniu > 0,
  a napis pokazuje położenie (`SPOIL`, `SPOIL 1`, `SPOIL 2`, `SPOIL 3`).
  `btnUp()` zdejmuje klasę `on` z każdego przycisku, dlatego `releaseAct()`
  i `releaseTouch()` wołają `paintSpoilers()`, żeby ją przywrócić.

### 3.5 Nowe API `input.js`

```js
input.setSpoilers(0..3)   // ustawia dźwignię z zewnątrz; OPCJONALNE
```

Fizyka ma własny automat ziemny i tego wywołania **nie potrzebuje**. Przydaje
się tylko, gdy integrator chce, żeby po samoczynnym wysunięciu spoilerów
dźwignia gracza pokazywała to samo położenie (patrz 6.3).

---

## 4. Stałe strojeniowe w `physics.js`

| stała | wartość | znaczenie i dlaczego tyle |
|---|---|---|
| `SPOILER_NOTCHES` | 3 | liczba położeń dźwigni; **musi się zgadzać** ze stałą o tej samej nazwie w `input.js` |
| `SPOILER_EXTEND_TIME` | 1,7 s | mieści się w wymaganych 1,5-2 s; chowanie jest nieco szybsze, bo to manewr ratunkowy |
| `SPOILER_RETRACT_TIME` | 1,5 s | j.w. |
| `SPOILER_STALL_PENALTY` | 0,10 | podejście leci się przy ok. 1,3 Vs; 1,3 / 1,10 = **1,18 Vs**, więc pełne spoilery nie wpychają w przeciągnięcie nawet na finale |
| `SPOILER_SINK` | 1,8 m/s | ok. 354 ft/min przy pełnym wysunięciu — tyle daje realna dźwignia speedbrake. **Próbowałem 2,5 m/s i odrzuciłem** (sekcja 5.4) |
| `SPOILER_LIFT_DUMP` | 0,90 | ile nośnej na pasie kasują pełne spoilery |
| `GROUND_LIFT` | 0,90 | ułamek ciężaru niesiony przez skrzydło przy Vs po opuszczeniu dziobu |
| `MIN_WHEEL_LOAD` | 0,06 | hamulce nigdy nie są całkiem martwe |
| `REVERSE_DEPLOY_TIME` | 1,5 s | zgodnie z wymaganiem |
| `REVERSE_STOW_TIME` | 1,2 s | chowanie szybsze niż rozkładanie |
| `REVERSE_ARM_SPEED` | 20 m/s (~39 kt) | poniżej odwracacze się nie rozłożą |
| `REVERSE_STOW_SPEED` | 15 m/s (~29 kt) | rozłożone chowają się same |
| `REVERSE_FADE_SPEED` | 25 m/s | poniżej siła rewersu liniowo zanika do zera |

`GROUND_LIFT` i `MIN_WHEEL_LOAD` były strojone pod tabelę dobiegu z 5.2
(0,85/0,08 → 0,88/0,07 → **0,90/0,06**).

---

## 5. Weryfikacja — wszystkie liczby

Skrypty żyły w katalogu roboczym i zostały po sobie posprzątane; każdy test
da się odtworzyć z opisu poniżej. Krok całkowania `dt = 0,02 s`
(= `MAX_PHYSICS_STEP` z `main.js`).

### 5.1 Składnia i build

```
node --check src/physics.js src/aircraft.js src/input.js   -> OK
npx vite build                                             -> ✓ built in 596 ms
  dist/assets/index-*.js   580,15 kB │ gzip: 155,63 kB   (przed: 578,17 kB)
```

### 5.2 Hamowanie w locie poziomym

Lot poziomy wymuszony na 3000 m, prędkość startowa 125 m/s, ciąg 1 %,
podwozie schowane, klapy 0, 60 s.

Prędkość w **m/s** (w nawiasie węzły):

| samolot | spoilery | 0 s | 10 s | 20 s | 30 s | 40 s | 50 s | 60 s |
|---|---|---|---|---|---|---|---|---|
| An-225 | brak | 125,0 | 120,7 | 116,7 | 113,0 | 109,5 | 106,3 | **103,2** |
| An-225 | **pełne** | 125,0 | 115,1 | 106,2 | 98,6 | 92,1 | 86,3 | **81,3** |
| A380 | brak | 125,0 | 121,3 | 117,8 | 114,5 | 111,4 | 108,5 | **105,8** |
| A380 | **pełne** | 125,0 | 116,6 | 109,0 | 102,3 | 96,4 | 91,2 | **86,5** |
| B737 | brak | 125,0 | 119,0 | 113,6 | 108,7 | 104,2 | 100,1 | **96,3** |
| B737 | **pełne** | 125,0 | 112,9 | 102,5 | 93,9 | 86,6 | 80,5 | **75,2** |

W węzłach (243 kt na starcie):

| samolot | bez spoilerów po 60 s | z pełnymi po 60 s | różnica |
|---|---|---|---|
| An-225 | 201 kt | **158 kt** | **−43 kt** |
| A380 | 206 kt | **168 kt** | **−38 kt** |
| B737 | 187 kt | **146 kt** | **−41 kt** |

Ocena: w minutę gracz gubi dodatkowe 38-43 kt. Odczuwalne (wskaźnik prędkości
wyraźnie schodzi), ale nie absurdalne — żadna maszyna nie zbliża się do
prędkości przeciągnięcia w tym czasie.

### 5.3 Dobieg po przyziemieniu

Teren płaski, klapy 2, podwozie wysunięte, prędkość przyziemienia = 0,9 ×
`maxLandingSpeed` (czyli typowa dla tej gry — regresja z 5.6 przyziemia przy
0,9-0,93 `maxLandingSpeed`). Spoilery startują od zera, więc 1,7 s wysuwania
jest wliczone. Warianty z rewersem: pełny gaz (bez tego rewers nic nie robi —
o to w nim chodzi).

| samolot | v przyziemienia | same koła | + spoilery | + rewers (bez spoilerów) | **wszystko razem** |
|---|---|---|---|---|---|
| An-225 | 86,4 m/s (168 kt) | **2070 m** | 1064 m | 1536 m | **999 m** |
| A380 | 81,0 m/s (157 kt) | **1821 m** | 878 m | 1460 m | **845 m** |
| B737 | 70,2 m/s (136 kt) | **1213 m** | 538 m | 776 m | **487 m** |

**Porównanie z rzeczywistością.** Podane w zadaniu widełki (B737 1200-1600 m,
A380 1800-2100 m, An-225 1800-2200 m) to **certyfikowane długości lądowania** —
zawierają odcinek powietrzny od 50 ft i margines bezpieczeństwa, a nie sam
dobieg kół. W tej skali:

| samolot | kolumna „same koła" | widełki z zadania | w widełkach? |
|---|---|---|---|
| An-225 | 2070 m | 1800-2200 | **TAK** |
| A380 | 1821 m | 1800-2100 | **TAK** |
| B737 | 1213 m | 1200-1600 | **TAK** |

Kolumna „wszystko razem" (999 / 845 / 487 m) odpowiada z kolei **realnemu
dobiegowi przy pełnym hamowaniu** — dla 737 przy maksymalnym hamowaniu
z rewersem jest to ok. 600-900 m, więc jesteśmy w dolnej części zakresu.
Dla orientacji, dystans od przelotu 50 ft (= dobieg + 15 m / tg 3° ≈ 286 m):

| samolot | wszystko razem + odcinek powietrzny |
|---|---|
| An-225 | 1285 m |
| A380 | 1131 m |
| B737 | 773 m |

**Nie dostrajałem tego w dół przez osłabienie `brakeForce`** — to istniejące
pole, którego nie wolno mi było ruszać, a jego obniżenie zepsułoby hamulec
postojowy i kołowanie. Całe zróżnicowanie wzięło się z nowego członu
`_wheelLoad()` i nowych pól.

**Wniosek dla rozgrywki:** spoilery skracają dobieg **2,0-2,3×**. To największa
pojedyncza dźwignia, jaką gracz ma na pasie — dokładnie ta luka, którą
zgłoszenie miało zasypać. Rewers dokłada od tego jeszcze 6-9 % (przy spoilerach),
a sam, bez spoilerów, skraca dobieg o 26-36 %.

### 5.4 Bezpieczeństwo — pełne spoilery 50 m nad pasem

Samolot na ścieżce 3°, prędkość podejścia 1,3 × `stallSpeedEffective`
(klapy 2, podwozie wysunięte), ciąg 30 %, **pilot nie rusza sterami po
wysunięciu spoilerów** (najgorszy możliwy przypadek — brak wyrównania).

| samolot | v | v/s PRZED | v/s po 2 s | v/s najgorsze | dotknięcie po | katastrofa |
|---|---|---|---|---|---|---|
| An-225 | 83,2 m/s | −4,35 m/s (−857 ft/min) | −6,21 m/s (−1223 ft/min) | −6,26 m/s | 5,1 s | **NIE** |
| A380 | 78,9 m/s | −4,13 m/s (−813 ft/min) | −6,00 m/s (−1181 ft/min) | −6,09 m/s | 5,5 s | **NIE** |
| B737 | 68,3 m/s | −3,57 m/s (−704 ft/min) | −5,46 m/s (−1076 ft/min) | −5,63 m/s | 6,9 s | **NIE** |

Zapas do progu katastrofy z `main.js` (`vs > maxLandingVs * 1,8`):

| samolot | v/s przyziemienia | próg katastrofy | zapas |
|---|---|---|---|
| An-225 | 6,26 m/s | 7,2 m/s | 0,94 m/s |
| A380 | 6,10 m/s | 8,1 m/s | 2,00 m/s |
| B737 | 5,63 m/s | 9,0 m/s | 3,37 m/s |

Gracz dostanie „TWARDE PRZYZIEMIENIE" i stratę punktów, ale **nie katastrofę**
— i to przy zerowej reakcji na stery. Każde wyrównanie przed progiem usuwa
problem całkowicie.

**Dlaczego `SPOILER_SINK = 1,8`, a nie 2,5.** Pierwsza wersja miała 2,5 m/s
i w tym samym teście dawała:

| samolot | v/s przyziemienia przy 2,5 m/s | próg katastrofy | wynik |
|---|---|---|---|
| An-225 | **7,54 m/s** | 7,2 m/s | **KATASTROFA** |
| A380 | 7,34 m/s | 8,1 m/s | przeszło |
| B737 | 6,74 m/s | 9,0 m/s | przeszło |

An-225 rozbijał się — czyli dokładnie to, czego zabraniało wymaganie. Zjechałem
do 1,8 m/s, co nadal mieści się w realnym zakresie dźwigni speedbrake
(300-500 ft/min) i daje zapas we wszystkich trzech maszynach.

Kontrola przeciągnięcia: przy pełnych spoilerach `stallSpeedEffective` rośnie
o 10 %, więc podejście przy 1,3 Vs daje efektywne **1,18 Vs** — człon
przeciągnięcia (`liftRatio < 1`) w ogóle się nie załącza.

### 5.5 Rewers przy małej prędkości — brak cofania i brak drgań

Dobieg z 30 m/s, hamulce kół wciśnięte, spoilery 3, rewers trzymany,
**pełny gaz przez cały czas** (najtrudniejszy przypadek dla stabilności).

| samolot | v końcowa | klatek z przyrostem v | klatek z ruchem wstecz | klatek v < 0 | rewers schowany |
|---|---|---|---|---|---|
| An-225 | **0,000000 m/s** | 0 | 0 | 0 | t = 5,66 s |
| A380 | **0,000000 m/s** | 0 | 0 | 0 | t = 5,32 s |
| B737 | **0,000000 m/s** | 0 | 0 | 0 | t = 4,32 s |

Ostatnie sekundy dobiegu (An-225, pełny gaz, rewers trzymany):

```
t=19 s  v=2,998 m/s  rev=0,00  s=222,4 m
t=20 s  v=2,263 m/s  rev=0,00  s=225,0 m
t=21 s  v=1,529 m/s  rev=0,00  s=226,9 m
t=22 s  v=0,795 m/s  rev=0,00  s=228,0 m
t=23 s  v=0,060 m/s  rev=0,00  s=228,5 m
```

Prędkość maleje monotonicznie, przebyta droga rośnie monotonicznie, prędkość
końcowa to dokładne zero. `Math.max(0, …)` nie jest w ogóle potrzebne jako
ostatnia linia obrony — `revFade` wygasza siłę wcześniej.

Start poniżej progu uzbrojenia (18 m/s, pełny gaz, hamulce, rewers trzymany):

| samolot | maks. rozłożenie rewersu | zatrzymanie |
|---|---|---|
| An-225 | **0,000** | 16,5 s / 108,9 m |
| A380 | **0,000** | 9,5 s / 67,6 m |
| B737 | **0,000** | 9,2 s / 67,6 m |

Odwracacze nie rozłożyły się ani razu — zgodnie z progiem 20 m/s.

Przypadek graniczny (rewers + pełny gaz **bez** hamulców kół): prędkość ustala
się w cyklu 15 → 21 → 15 m/s o okresie ok. 4 s, bo po schowaniu odwracaczy
pełny ciąg znów rozpędza maszynę. Jest to zachowanie poprawne (realny samolot
zrobiłby to samo), a nie drganie numeryczne. Warto wspomnieć o tym graczowi
w podpowiedzi — patrz 6.4.

### 5.6 REGRESJA — testy z `docs/naprawa-kolizji.md` (T5)

Metodyka jak w T5: 3 samoloty × 3 lotniska, start z pasa oraz ustabilizowane
podejście z 11 km po ścieżce 3° do przyziemienia i zatrzymania. Ten sam skrypt
uruchomiłem **na fizyce sprzed zmiany** (`git show 8bac8f8:src/physics.js`),
żeby mieć odniesienie.

| zestaw | wynik |
|---|---|
| Starty (9) | **9/9 PASS** |
| Lądowania bez spoilerów (9) | **9/9 PASS** (fizyka sprzed zmiany: też 9/9) |
| Lądowania ze spoilerami 3 (9) | **9/9 PASS** |
| Lądowania spoilery + rewers (9) | **9/9 PASS** |
| **RAZEM** | **36/36** |

Obowiązkowe 18/18 (9 startów + 9 lądowań w konfiguracji bez nowych układów)
przechodzi bez zmian. Pozostałe 18 to nowe przypadki.

Lądowania bez spoilerów — porównanie z fizyką sprzed zmiany (ten sam skrypt):

| samolot | lotnisko | v przyziemienia | dobieg PRZED | dobieg PO |
|---|---|---|---|---|
| An-225 | WAW | 174 kt | 1090 m | **2233 m** |
| An-225 | ALP | 177 kt | 1133 m | **2306 m** |
| An-225 | ISL | 173 kt | 1078 m | **2209 m** |
| A380 | WAW | 171 kt | 950 m | **2201 m** |
| A380 | ALP | 176 kt | 1005 m | **2320 m** |
| A380 | ISL | 170 kt | 940 m | **2177 m** |
| B737 | WAW | 140 kt | 493 m | **1279 m** |
| B737 | ALP | 143 kt | 520 m | **1339 m** |
| B737 | ISL | 139 kt | 488 m | **1265 m** |

Te same podejścia ze spoilerami 3: 872-921 m (An-225), 755-786 m (A380),
385-413 m (B737) — czyli **krócej niż przed zmianą**.

### 5.7 Automat spoilerów

| scenariusz | wynik |
|---|---|
| A) dźwignia 1 w powietrzu, po przyziemieniu pilot nie rusza niczym | `spoilersAuto=true`, `notch` 1 → **3**, `spoilers` dochodzi do 1,00 |
| B) dźwignia 0 przez całe podejście | `spoilersAuto=false`, `notch=0`, `spoilers=0,00` — automat się nie uzbroił |
| C) automat wysunął, pilot natychmiast chowa dźwignię | automat skasowany w tej samej klatce, `notch=0`, `spoilers` wraca do 0 |

### 5.8 REGRESJA `input.js` — ustalenia z `docs/naprawa-sterowania.md`

Atrapa DOM, `dt = 1/60 s`. **42/42 OK.** Najważniejsze:

| test | wynik |
|---|---|
| D trzymane 1 s → `roll = 1` | OK |
| `roll = 0` po puszczeniu D | **13 klatek** (tak jak w `naprawa-sterowania.md` 1.4) |
| klatek w przedziale (0, 0.05) | **0** (`CONTROL_DEADZONE` nietknięte) |
| `roll` to dokładne 0, nie resztka | OK |
| `blur` zeruje osie | OK (1 klatka) |
| `document.hidden` zwalnia klawisze | OK |
| Cmd/Meta zwalnia klawisze (zgubiony keyup) | OK — **w tym nowy `R`** |
| `G` jednorazowe + autorepeat | OK |
| gaz skokowy `7`→0,700, `0`→0,000 | OK |
| gaz płynny Shift 1 s → 0,4500 | OK |
| `Space` = hamulce, wciśnięcie/puszczenie | OK |

Nowe testy:

| test | wynik |
|---|---|
| `X` → 1, `X X` → 3, `X` → 0 (zawijanie) | OK |
| `Z` chowa natychmiast z dowolnego położenia | OK |
| autorepeat `X` nie przestawia dźwigni | OK |
| `R` trzymany / puszczony / po `blur` | OK |
| `blur` zwalnia rewers, **ale NIE dźwignię spoilerów** | OK (celowe, patrz 3.3) |
| `#touchBtns` ma 8 przycisków, w tym `spoilers` i `reverse` | OK |
| `SPOIL` cykluje, zostaje podświetlony, napis `SPOIL 1/2/3` | OK |
| `REW` trzymany; `pointerup` w `window` go zwalnia | OK |
| `setSpoilers(2)` / przycinanie `setSpoilers(9)` → 3 | OK |
| `reset()` zeruje dźwignię i rewers | OK |

---

## 6. DO WKLEJENIA PRZEZ INTEGRATORA

Wszystko poniżej jest **opcjonalne dla działania** i obowiązkowe dla
czytelności. Kolejność od najważniejszego.

### 6.1 `src/main.js` — dane dla HUD

W obiekcie `hudData` (`src/main.js:486` w stanie po commicie 91198e4), **po** linii:

```js
  parkingBrake: false,
```

dopisz:

```js
  // Hamulce aerodynamiczne: `spoilers` to faktyczne wysunięcie 0..1 (do animacji),
  // `spoilerNotch` to położenie dźwigni 0..3 (do napisu na HUD).
  spoilers: 0,
  spoilerNotch: 0,
  // Odwracacze ciągu: `reverse` to faktyczne rozłożenie 0..1.
  reverse: 0,
```

A w sekcji przepisywania stanu (`src/main.js:1516`), **po** linii:

```js
    hudData.parkingBrake = flight.parkingBrake;
```

dopisz:

```js
    hudData.spoilers = flight.spoilers;
    hudData.spoilerNotch = flight.spoilerNotch;
    hudData.reverse = flight.reverse;
```

### 6.2 `src/hud.js` — wskaźniki

`index.html` nie jest potrzebny: `hud.js` ma już gotowy wzorzec dobudowywania
elementów z JS (`buildRadioAltimeter()`, prefiks klas `hud2-`). Najprościej
dopisać dwie flagi do istniejącego kontenera `.flags`.

W `createHUD()` (`src/hud.js:344`), **po** linii:

```js
  const ra = buildRadioAltimeter();
```

dopisz:

```js
  /* --- flagi spoilerów i rewersu (dobudowane z JS, jak radiowysokościomierz) --- */
  const extraFlags = (() => {
    const host = nodes.flagBrake && nodes.flagBrake.parentNode;
    if (!host || !host.appendChild) return null;
    const make = (id, text) => {
      const s = document.createElement('span');
      s.className = 'flag';
      s.id = id;
      s.textContent = text;
      host.appendChild(s);
      return s;
    };
    return { spoilers: make('flagSpoilers', 'SPOILERY'), reverse: make('flagReverse', 'REWERS') };
  })();
```

W `update(data)` (`src/hud.js:552`), **po** linii:

```js
    setClass(nodes.flagBrake, 'on', data.brakes || parking);
```

dopisz:

```js
    if (extraFlags) {
      const notch = Math.max(0, Math.round(Number(data.spoilerNotch) || 0));
      setText(extraFlags.spoilers, notch > 0 ? `SPOILERY ${notch}` : 'SPOILERY');
      // Zapala się już w trakcie wysuwania — gracz widzi, że dźwignia działa.
      setClass(extraFlags.spoilers, 'on', (Number(data.spoilers) || 0) > 0.02);
      setClass(extraFlags.reverse, 'on', (Number(data.reverse) || 0) > 0.02);
    }
```

Klasa `.flag` i `.flag.on` istnieją już w `style.css` — nic tam nie trzeba
zmieniać.

### 6.3 `src/main.js` — komunikat o automatycznym wysunięciu

`flight.update()` zwraca teraz `spoilersAuto`. W pętli podkroków fizyki
(`src/main.js:1390`), **przed** blokiem:

```js
      if (res && res.touchedDown) {
        handleTouchdown();
        break;
      }
```

wstaw:

```js
      if (res && res.spoilersAuto) {
        // Spoilery uzbrojone w powietrzu wyszły same przy kontakcie z pasem.
        // Synchronizacja dźwigni jest opcjonalna, ale bez niej kolejne
        // naciśnięcie X rusza od ostatniego położenia wybranego przez gracza.
        input.setSpoilers(3);
        hud.message('SPOILERY — WYSUNIĘTE AUTOMATYCZNIE', 'info', 2200);
      }
```

> Jeśli wolisz nie synchronizować dźwigni (żeby `X` po przyziemieniu chował
> spoilery jednym naciśnięciem), usuń linię `input.setSpoilers(3)`.

### 6.4 `src/main.js` — podpowiedzi

W `updateHints()`, przed `if (flight.stalled) {` (`src/main.js:991`):

```js
  // Podejście bez uzbrojonych spoilerów — dobieg wydłuży się dwukrotnie.
  if (
    !flight.onGround &&
    distToDest < APPROACH_DIST &&
    flight.gearDown &&
    flight.flaps > 0 &&
    flight.spoilerNotch === 0
  ) {
    hintOnce('spoilers', 'SPOILERY (X) — uzbrój je, wyjdą same po przyziemieniu', 'info', 3600);
  }

  // Rewers działa tylko na ziemi i powyżej ok. 39 kt.
  if (!flight.onGround && input.controls.reverse) {
    hintRepeat('reverse-air', 'ODWRACACZE DZIAŁAJĄ TYLKO NA ZIEMI', 'warn', 2000);
  }

  // Rewers trzymany, ale gaz na zerze — gracz nie wie, że to ciąg hamuje.
  if (flight.reverse > 0.5 && flight.throttle < 0.2) {
    hintRepeat('reverse-idle', 'REWERS — DODAJ CIĄGU, ŻEBY MOCNIEJ HAMOWAĆ', 'info', 2400);
  }
```

Dodatkowo, w `handleTouchdown()` (`src/main.js:1159`), komunikat można rozszerzyć:

```js
  else hud.message('PRZYZIEMIENIE — hamuj (spacja), rewers (R)', 'info', 2600);
```

### 6.5 `index.html` — spis klawiszy

W bloku `<div class="keys">`, po wierszu z `<b>spacja</b>` (`index.html:70`):

```html
          <div><b>X / Z</b><span>spoilery: więcej / schowaj</span></div>
          <div><b>R</b><span>odwracacze ciągu (trzymaj)</span></div>
```

### 6.6 `src/audio.js` — proponowane nazwy zdarzeń

**Nie dotykałem `audio.js`.** Istniejące zdarzenia to `gear-down`, `gear-up`,
`flaps`, `brake-on`, `warning-stall`, `warning-terrain`, `crash`. Spójnie z tą
konwencją proponuję:

| nazwa | kiedy wołać | charakter dźwięku |
|---|---|---|
| `spoilers-out` | `flight.spoilerNotch` rośnie | szum siłowników + narastający szum opływu |
| `spoilers-in` | `flight.spoilerNotch` maleje do 0 | krótszy szum siłowników |
| `reverse-deploy` | `flight.reverse` przekracza 0,02 rosnąco | metaliczny szczęk klap + narastanie szumu silników |
| `reverse-stow` | `flight.reverse` spada poniżej 0,02 | szczęk zamykania |

Wołanie (`main.js`, obok innych `audio.event(...)`), na zboczach:

```js
// stan pomocniczy obok `gearPos` / `gearTarget`:
let lastSpoilerNotch = 0;
let lastReverseOn = false;

// w pętli klatki, po aktualizacji fizyki:
if (flight) {
  if (flight.spoilerNotch !== lastSpoilerNotch) {
    audio.event(flight.spoilerNotch > lastSpoilerNotch ? 'spoilers-out' : 'spoilers-in');
    lastSpoilerNotch = flight.spoilerNotch;
  }
  const revOn = flight.reverse > 0.02;
  if (revOn !== lastReverseOn) {
    audio.event(revOn ? 'reverse-deploy' : 'reverse-stow');
    lastReverseOn = revOn;
  }
}
```

(`lastSpoilerNotch` / `lastReverseOn` trzeba wyzerować w `startFlight()`.)

### 6.7 Opcjonalnie — animacja 3D

`aircraft.js` nie buduje płyt spoilerów ani klap odwracaczy; dodawałem tylko
parametry osiągowe. Gdyby ktoś chciał je pokazać, `flight.spoilers` (0..1)
i `flight.reverse` (0..1) są gotowymi, wygładzonymi wartościami do sterowania
obrotem/przesunięciem siatek — nic więcej nie trzeba liczyć.

### 6.8 Ocena lądowania — propozycja

W `finishLanding()` można dołożyć wiersz, który uczy gracza nowego układu:

```js
  if (!L.spoilersUsed) {
    rows.push({ label: 'Spoilery', value: 'nieużyte — dobieg dwa razy dłuższy', bad: true });
  }
```

Wymaga zapamiętania `spoilersUsed: flight.spoilerNotch > 0` w `pendingLanding`
(w `handleTouchdown()`). Punktów bym za to nie odejmował — to podpowiedź,
nie kara.

---

## 7. Ryzyka i rzeczy do obserwacji

1. **Dobieg bez spoilerów wydłużył się 2-3×** (5.6). To zamierzone, ale jest to
   największa zmiana odczuwalna dla gracza, który nie dotknie nowych klawiszy.
   Na **ALP** (pas 3000 m, `flatRadius` 2600 m) An-225 i A380 bez spoilerów
   potrzebują 2230-2320 m i w teście wytaczają się za koniec pasa na płaską
   trawę. Nie kończy się to katastrofą (teren wokół lotniska jest płaski,
   a `main.js` nie karze za wytoczenie), ale jest o włos. **Jeśli uznasz to za
   zbyt surowe**, najtańsza regulacja to `GROUND_LIFT` w `physics.js`
   (0,90 → 0,85 skraca dobieg bez spoilerów o ok. 5 %, nie ruszając
   pozostałych wariantów).

2. **`main.js` nie wie o wytoczeniu się za pas.** Dotychczas nie miało to
   znaczenia, bo dobiegi były krótkie. Teraz warto rozważyć osobny komunikat
   albo karę w ocenie — to zadanie poza moim zakresem.

3. **Dźwignia spoilerów przeżywa utratę fokusu** (świadoma decyzja, 3.3).
   Jeśli testerzy uznają to za mylące, wystarczy dopisać `spoilerNotch = 0`
   do `releaseAll()` w `input.js`.

4. **`SPOILER_NOTCHES` jest zdublowane** w `physics.js` i `input.js` (3 w obu).
   Nie ma między tymi modułami importu (celowo — `input.js` nie ma żadnych
   zależności), więc pilnuje tego komentarz przy obu stałych.

5. **Rewers + pełny gaz bez hamulców kół** utrzymuje maszynę w cyklu
   15 → 21 m/s (5.5). Fizycznie poprawne, ale gracz może nie rozumieć, czemu
   nie może się zatrzymać — stąd podpowiedź z 6.4.

6. **An-225 na finale z pełnymi spoilerami ma najmniejszy zapas** do progu
   katastrofy: 0,94 m/s (5.4). Przy jednoczesnym twardym przyziemieniu i pełnych
   spoilerach da się ten zapas wyczerpać. Gdyby zgłoszenia o tym wpłynęły,
   obniż `SPOILER_SINK` z 1,8 do 1,5.

7. **Automat spoilerów uzbraja się ponownie przy odbiciu** od pasa. Jeśli
   samolot podskoczy po pierwszym kontakcie z dźwignią > 0, przy drugim
   kontakcie automat zadziała jeszcze raz. Zachowanie jest nieszkodliwe
   (spoilery i tak są już wysunięte), ale `spoilersAuto` zwróci `true`
   dwukrotnie — komunikat z 6.3 może się powtórzyć. Jeśli to przeszkadza,
   opakuj go w `hintOnce()`.

---

## 8. Kompatybilność wsteczna

| element | stan |
|---|---|
| `flight.update(dt, ctrl)` bez pól `spoilers`/`reverse` | działa — `Number(undefined) \|\| 0` → 0, `!!undefined` → false |
| wartość zwracana `update()` | dodano `spoilersAuto`; `touchedDown` i `crashed` bez zmian |
| `spec.perf` bez `spoilerDrag`/`reverseEfficiency` | działa — wartości domyślne `1.3` i `0.4` |
| `flight.brakes`, `flight.parkingBrake` | bez zmian — HUD i audio działają jak dotąd |
| `stallSpeedEffective` | przy `spoilers = 0` zwraca dokładnie tę samą wartość co przed zmianą |
| `controls.pitch/roll/yaw/throttle/brakes` | bez zmian; `CONTROL_DEADZONE` i `AXIS_SNAP` nietknięte |
| `input.consumeActions()` | bez zmian — nie dodałem tam ani jednego pola |
| `#touchBtns` z `index.html` | bez zmian; nowe przyciski są dopinane, nie podmieniane |
| `style.css` | bez zmian — nowe przyciski łapią się na `#touchBtns button` |
