# Ściągawka sterowania — `src/cheatsheet.js`

Moduł odpowiada na prośbę gracza:

> „Dodaj gdzieś na ekranie jakąś ściągawkę, w jaki sposób sterować.
> Na telefonie pewnie nie powinno być to widoczne, bo zakryje cały ekran."

Nowy plik: **`src/cheatsheet.js`**. Nie zmieniono ani jednego istniejącego pliku —
cały interfejs powstaje w JS (`document.createElement` + wstrzyknięty `<style>`
z prefiksem klas `cs-`).

---

## 1. API

```js
import { createCheatsheet } from './cheatsheet.js';

const cs = createCheatsheet();      // sam się NIE pokazuje
```

| wywołanie | co robi |
|---|---|
| `cs.show()` / `cs.hide()` | włącza / wyłącza obecność ściągawki na ekranie |
| `cs.toggle()` | przełącza widoczność (to samo co `setVisible(!isVisible)`) |
| `cs.setVisible(bool)` | **to wywołuje integrator** przy zmianie ekranu gry |
| `cs.isVisible` | getter — czy ściągawka jest w trybie „w locie" |
| `cs.setAircraft(spec)` | podaje wybrany samolot (element `AIRCRAFT[]`); `null` = nieznany |
| `cs.open()` / `cs.close()` / `cs.toggleOpen()` | rozwija / zwija panel; **zapisuje** wybór w `localStorage` |
| `cs.isOpen` | getter — czy panel jest rozwinięty |
| `cs.isCompact` | getter — czy jesteśmy w trybie telefonu / małego okna |
| `cs.refresh()` | ręczne przeliczenie trybu kompaktowego (zwykle zbędne) |
| `cs.element` | węzeł główny (do testów) |
| `cs.hotkey` | `'H'` — do podpowiedzi w interfejsie |
| `cs.dispose()` | usuwa DOM i **wszystkie** nasłuchy |

Opcje fabryki (wszystkie opcjonalne):

```js
createCheatsheet({
  mount: document.body,  // rodzic węzła
  autoCollapseS: 12,     // po ilu sekundach panel zwija się sam
  forceCompact: false,   // wymuszenie trybu telefonu (do testów)
});
```

### Dwa niezależne stany — to najważniejsze

* **`visible`** — czy ściągawka *w ogóle* może być na ekranie. Steruje tym
  integrator: `true` na starcie lotu, `false` w menu, w pauzie i na wyniku.
* **`open`** — czy panel jest rozwinięty, czy zwinięty do uchwytu
  „? STEROWANIE". Przestawia to **gracz** (klawisz `H`, klik w uchwyt, krzyżyk)
  i tylko to trafia do `localStorage` pod kluczem `skyroutes.cheatsheet`
  (`{"collapsed":true|false}`).

Dzięki rozdzieleniu `setVisible(false)` przy wejściu do menu **nie kasuje**
preferencji gracza.

---

## 2. Gotowe linijki do `src/main.js`

### 2.1 Import — obok pozostałych modułów (po linii z `createPwa`)

```js
import { createCheatsheet } from './cheatsheet.js';
```

### 2.2 Atrapa (opcjonalnie, w sekcji z pozostałymi `*_STUB`)

```js
/** Atrapa ściągawki sterowania. */
const CHEATSHEET_STUB = {
  show() {}, hide() {}, toggle() {}, setVisible() {},
  open() {}, close() {}, toggleOpen() {},
  setAircraft() {}, refresh() {}, dispose() {},
  isVisible: false, isOpen: false, isCompact: true,
  element: null, hotkey: 'H',
};
```

### 2.3 Utworzenie — w sekcji „2. MODUŁY GRY", obok `createHUD()` / `createInstruments()`

```js
/* Ściągawka sterowania. Na telefonie i na małym oknie chowa się sama —
   widoczność w trakcie lotu ustawia startFlight()/showMenuScreen(). */
const cheatsheet = createSafe('cheatsheet.js', () => createCheatsheet(), CHEATSHEET_STUB);
```

### 2.4 Start lotu — w `startFlight(selection)`

Obok istniejącego `input.showTouchUI(input.isTouch);` (ok. linii 667) oraz
obok `audio.setAircraft(aircraftSpec); vfx.setAircraft(...)` (ok. linii 613–623):

```js
cheatsheet.setAircraft(aircraftSpec);   // obok audio.setAircraft(aircraftSpec)
...
cheatsheet.setVisible(true);            // obok input.showTouchUI(input.isTouch)
```

> `setAircraft()` najlepiej **przed** `setVisible(true)` — wtedy panel od razu
> pokazuje prędkość obrotu właściwej maszyny.

### 2.5 Menu — w `showMenuScreen(preset)` (ok. linii 544–559)

```js
cheatsheet.setVisible(false);   // obok input.showTouchUI(false)
```

### 2.6 Pauza — w `pauseGame()` / `resumeGame()` (ok. linii 716–727)

```js
function pauseGame() {
  ...
  cheatsheet.setVisible(false);
}

function resumeGame() {
  ...
  cheatsheet.setVisible(true);
}
```

> Uwaga: `setVisible(true)` po pauzie znów odpali 12-sekundowy automat
> zwijania. Jeśli to przeszkadza, w `pauseGame()` zamiast `setVisible(false)`
> wystarczy nie robić nic — nakładka pauzy (`z-index 20`) i tak przykrywa
> ściągawkę (`z-index 9`).

### 2.7 Ekran wyniku — we wszystkich trzech miejscach, gdzie pada `gameState = 'result'`
(ok. linii 1041, 1058, 1278 — tam, gdzie już jest `input.showTouchUI(false)`)

```js
cheatsheet.setVisible(false);
```

### 2.8 Podsumowanie — pełna lista wstawek

| miejsce w `main.js` | linijka |
|---|---|
| nagłówek importów | `import { createCheatsheet } from './cheatsheet.js';` |
| sekcja atrap | `const CHEATSHEET_STUB = { … };` |
| sekcja „2. MODUŁY GRY" | `const cheatsheet = createSafe('cheatsheet.js', () => createCheatsheet(), CHEATSHEET_STUB);` |
| `startFlight()` | `cheatsheet.setAircraft(aircraftSpec);` + `cheatsheet.setVisible(true);` |
| `showMenuScreen()` | `cheatsheet.setVisible(false);` |
| `pauseGame()` / `resumeGame()` | `cheatsheet.setVisible(false);` / `cheatsheet.setVisible(true);` |
| 3 × `gameState = 'result'` | `cheatsheet.setVisible(false);` |

Nic więcej nie trzeba — moduł nie ma `update()` i nie wchodzi do pętli klatek.

---

## 3. Klawisz wywołania: **H**

Przeszukano **cały** `src/` pod kątem nasłuchów klawiatury. Są dokładnie trzy:

| plik | linia | co obsługuje |
|---|---|---|
| `src/input.js` | 523–524 | `keydown` / `keyup` — całe sterowanie lotem |
| `src/main.js` | 842 | `keydown` — `M`, `B`, `I` |
| `src/ui.js` | 244 | `keydown` — `Enter` w menu |

Zajęte klawisze: `W A S D Q E`, strzałki, `Shift`, `Control`, `Meta/Alt`
(obsługa zgubionych `keyup`), `Space`, `G F C T X Z R P M B I`, `Escape`,
`Enter`, `Digit0-9` + `Numpad0-9`, `Equal`, `NumpadAdd`.

**`H` jest wolne** — żaden moduł go nie czyta (`input.js` tylko odkłada nieznany
kod do zbioru `keys` i nic z nim nie robi, więc kolizji nie ma).
Dodatkowo moduł reaguje na **`/`** i **`?`** (`Slash`, `NumpadDivide`) — też wolne.

Zabezpieczenia nasłuchu (`src/cheatsheet.js`, `onKeyDown`):

* `e.repeat` — ignorowany (bez autorepeatu),
* `ctrlKey` / `metaKey` / `altKey` — ignorowane, żeby `Cmd+H` (ukryj okno)
  i `Ctrl+H` dalej należały do systemu,
* fokus w `INPUT` / `TEXTAREA` / `SELECT` / `contenteditable` — ignorowany,
* `!visible` — w menu, pauzie i na wyniku klawisz nic nie robi (menu ma własną
  sekcję „Sterowanie"),
* `preventDefault()` tylko wtedy, gdy klawisz faktycznie został obsłużony
  (ważne dla `/`, które w Firefoksie otwiera szybkie wyszukiwanie).

---

## 4. Umiejscowienie na ekranie — i dlaczego właśnie tam

### Strefy zajęte (policzone ze `style.css`, `instruments.js`, `approach.js`)

| strefa | prostokąt |
|---|---|
| góra: prędkość, busola, wysokość, mnożnik czasu | `0..W` × `0..96` |
| lewa krawędź: ciąg, V/S, wiatr, flagi | `0..140` × `H/2 ± 150` |
| prawa krawędź: minimapa i nawigacja | `W-180..W` × `H/2 ± 150` |
| przycisk dźwięku (`#muteBtn`) | `W-50..W-12` × `128..166` |
| celownik | `W/2 ± 60` × `H/2 ± 10` |
| przyrządy pokładowe (`instruments.js`, `top:60 %`, 660×266) | `W/2 ± 330` × `0,55H..0,75H` |
| wskaźnik ILS (`approach.js`, `top:53 %`, 140×205) | `W/2 ± 90` × `0,53H..0,53H+205` |
| dolny lewy róg: drążek dotykowy | `0..160` × `H-165..H` |
| dolny prawy róg: suwak ciągu + przyciski | `W-215..W` × `H-180..H` |

Po odjęciu tych stref jedyny **duży, spójny** prostokąt to pas między dolną
krawędzią przyrządów a dolnymi rogami. Lewy dolny obszar „powyżej drążka"
(sugerowany w zleceniu) odpada: na 1024×768 między dolną krawędzią bloku
`hud-left` a drążkiem zostaje mniej niż 30 px.

Stąd reguły w `.cs-root` / `.cs-panel`:

```css
left:50%; transform:translateX(-50%);
bottom:calc(env(safe-area-inset-bottom) + 12px);
width:min(1040px, calc(100vw - 480px));
max-height:min(252px, 17vh);
```

### Warstwa

`z-index: 9` — **pod** `#hud` (10), pod przyrządami i ILS (11), pod nakładkami
menu/pauzy/wyniku (20), ale nad `<canvas id="scene">` (0). Gdyby kiedykolwiek
jakiś element HUD-u urósł, to **on** przykryje ściągawkę, a nie odwrotnie.
Kliknięcia działają mimo to, bo `#hud` ma `pointer-events:none`.
Wyjątek: arkusz kompaktowy (telefon) idzie na `z-index 30` — to świadome
wywołanie gracza, więc ma być widoczny.

### Rachunek kolizji (wymagane 0)

| rozdzielczość | element | prostokąt (x1,y1)-(x2,y2) | rozmiar | kolizje |
|---|---|---|---|---|
| 1920×1080 | panel | (440,884)-(1480,1068) | 1040×184 | **0** |
| 1920×1080 | uchwyt | (893,1044)-(1027,1068) | 134×24 | **0** |
| 1440×900 | panel | (240,735)-(1200,888) | 960×153 | **0** |
| 1440×900 | uchwyt | (653,864)-(787,888) | 134×24 | **0** |
| 1280×800 | panel | (240,652)-(1040,788) | 800×136 | **0** |
| 1280×800 | uchwyt | (573,764)-(707,788) | 134×24 | **0** |
| 1024×768 | panel | (240,625)-(784,756) | 544×131 | **0** |
| 1024×768 | uchwyt | (445,732)-(579,756) | 134×24 | **0** |

Zapas do najbliższej strefy:

| rozdzielczość | nad panelem | z lewej (drążek) | z prawej (suwak ciągu) |
|---|---|---|---|
| 1920×1080 | 74 px | 280 px | 225 px |
| 1440×900 | 53 px | 80 px | 25 px |
| 1280×800 | 23 px | 80 px | 25 px |
| 1024×768 | 13 px | 80 px | 25 px |

Gdy treść nie mieści się w `max-height`, panel **przewija się** w pionie
(`overflow-y:auto`, `overscroll-behavior:contain`) — nigdy nie rośnie poza
wyliczony prostokąt.

---

## 5. Zachowanie

### Komputer

1. `setVisible(true)` → panel rozwinięty, półprzezroczysty (`opacity .9`,
   pełna przy najechaniu myszą).
2. Po **12 s** panel sam zwija się do uchwytu „**? STEROWANIE**" w dolnej
   części ekranu. Najechanie myszą zatrzymuje odliczanie, zjechanie je wznawia.
3. Klik w uchwyt, klik w `×` albo klawisz `H` przełączają stan **i zapisują go**.
4. Automatyczne zwinięcie **nie** jest zapisywane — w kolejnym locie panel
   znów pokaże się na 12 s. Zapisuje się wyłącznie decyzja gracza.

### Telefon / małe okno

Tryb kompaktowy włącza się, gdy spełniony jest **którykolwiek** warunek:

* `('ontouchstart' in window) || navigator.maxTouchPoints > 0`,
* szerokość okna `< 900 px`,
* wysokość okna `< 560 px`.

Wtedy:

* `setVisible(true)` **nic nie rysuje** — ani panelu, ani uchwytu
  (`.cs-root.cs-compact.cs-shut { display:none }`). Zero zajętego miejsca,
  dokładnie jak prosił gracz.
* `cs.toggleOpen()` (albo klawisz `H` z klawiatury zewnętrznej) otwiera
  **wyśrodkowany arkusz**: `min(92vw, 430px)` × `max 74vh`, jedna kolumna,
  przewijalny (`touch-action:pan-y`), z krzyżykiem w nagłówku.
* Zmiana orientacji / rozmiaru okna jest śledzona (`matchMedia` + `resize` +
  `orientationchange`), więc tryb przełącza się w locie.

---

## 6. Proponowany przycisk „?" w interfejsie dotykowym — **NIE dodany**

Nie dokładam go sam, bo `#touchBtns` należy do innego modułu (`input.js`
dopisuje tam `SPOIL` i `REW`), a `index.html` jest zablokowany. Gotowy przepis
dla integratora — jedna z dwóch dróg:

### Wariant A — przycisk w `index.html` (najprostszy)

```html
<!-- wewnątrz <div id="touchBtns"> -->
<button data-act="help">?</button>
```

`input.js` sam podepnie mu nasłuchy (`querySelectorAll('button[data-act]')`),
ale `pressAct()` nie zna akcji `help`, więc nic nie zrobi. Dlatego w `main.js`:

```js
document
  .querySelector('#touchBtns button[data-act="help"]')
  ?.addEventListener('click', () => cheatsheet.toggleOpen());
```

### Wariant B — bez dotykania `index.html` (z poziomu `main.js`)

```js
/* Przycisk „?" w siatce dotykowej. Reguły `#touchBtns button` ze style.css
   obejmują każdy przycisk-potomka, więc nowy element dziedziczy wygląd. */
const btns = document.getElementById('touchBtns');
if (btns && !btns.querySelector('button[data-act="help"]')) {
  const help = document.createElement('button');
  help.type = 'button';
  help.dataset.act = 'help';
  help.textContent = '?';
  help.title = 'Ściągawka sterowania';
  help.addEventListener('click', (e) => {
    e.preventDefault();
    cheatsheet.toggleOpen();
  });
  btns.appendChild(help);
}
```

> **Nie** podpinaj przycisku pod `cheatsheet.toggle()` — to przełącza
> *widoczność* (stan integratora), a nie rozwinięcie panelu.
> Do przycisku „?" służy `toggleOpen()`.

Uwaga do wariantu B: `input.js` podpina nasłuchy do przycisków **w momencie
tworzenia instancji** (`createInput()`), więc przycisk dodany później nie
dostanie `btnDown`/`btnUp`. To dobrze — akcji `help` i tak nie ma w `pressAct()`,
a własny `click` wystarcza.

---

## 7. Pełna lista klawiszy gry — zweryfikowana w kodzie

Źródła: `src/input.js` (osie, ciąg, akcje), `src/main.js` (842–876),
`src/ui.js` (244), `src/cheatsheet.js` (nowy).

### Lot

| klawisz | działanie | źródło |
|---|---|---|
| `W` / `↑` | dziób w dół (`pitch -1`) | `input.js:628` |
| `S` / `↓` | dziób w górę (`pitch +1`) | `input.js:627` |
| `A` / `←` | przechył w lewo | `input.js:632` |
| `D` / `→` | przechył w prawo | `input.js:631` |
| `Q` | ster kierunku w lewo (nos w lewo) | `input.js:636` |
| `E` | ster kierunku w prawo (nos w prawo) | `input.js:635` |

> Kierunek `Q`/`E` potwierdzony w `physics.js:556`
> (`_rotateLocal(AXIS_Y, -ctrl.yaw * …)` → `yaw +1` obraca nos w **prawo**)
> oraz w `physics.js:544` (`heading += steer` przy kołowaniu).

### Moc

| klawisz | działanie | źródło |
|---|---|---|
| `Shift` (lewy/prawy) | ciąg w górę, 0,45/s, trzymany | `input.js:644` |
| `Ctrl` (lewy/prawy) | ciąg w dół, trzymany | `input.js:645` |
| `0` … `9` (także numpad) | ciąg skokowo: `0` = 0 %, `5` = 50 % | `input.js:237-241` |
| `=` / `Numpad +` | ciąg 100 % | `input.js:240` |
| `X` | spoilery o stopień dalej, cykl `0→1→2→3→0` | `input.js:298` |
| `Z` | spoilery schowane natychmiast | `input.js:299` |
| `R` | odwracacze ciągu — **trzymany** | `input.js:285,311` |

### Samolot

| klawisz | działanie | źródło |
|---|---|---|
| `G` | podwozie góra/dół (na ziemi zablokowane) | `input.js:292`, `main.js:738` |
| `F` | klapy `0→1→2→0` | `input.js:293`, `main.js:750` |
| `spacja` | hamulce — **trzymana**; pierwsze naciśnięcie zwalnia hamulec postojowy | `input.js:279`, `physics.js:484` |

### Widok i gra

| klawisz | działanie | źródło |
|---|---|---|
| `C` | kamera: ZA SAMOLOTEM → KOKPIT → Z BOKU → WIEŻA | `input.js:294`, `cameraRig.js:20` |
| `T` | przyspieszenie czasu `×1→×2→×4` (tylko ≥ 500 ft AGL i ≥ 15 km od celu) | `input.js:295`, `main.js:757` |
| `I` | wskaźnik ILS wł./wył. | `main.js:868` |
| `B` | bramki ścieżki podejścia wł./wył. | `main.js:860` |
| `M` | dźwięk wł./wył. (działa też w menu) | `main.js:853` |
| `Esc` / `P` | pauza (działa także przy wyłączonym sterowaniu) | `input.js:251` |
| `Enter` | w menu: „ROZPOCZNIJ LOT" | `ui.js:244` |
| **`H`** (oraz `/`, `?`) | **ściągawka — zwiń / rozwiń** | `cheatsheet.js` |

---

## 8. Rozbieżności wobec sekcji „Sterowanie" w `index.html`

Sekcja `<details class="help">` w `index.html` (linie 63–81) jest
**niekompletna**. Poniżej lista do poprawienia — **poprawia integrator**,
ja `index.html` nie dotykam.

### 8.1 Brakuje całkowicie (8 pozycji)

| klawisz | opis do dopisania | dlaczego |
|---|---|---|
| `X` | spoilery o stopień dalej (0→1→2→3→0) | dodane niedawno, `input.js:298` |
| `Z` | spoilery schowane natychmiast | `input.js:299` |
| `R` | odwracacze ciągu (trzymaj) | `input.js:285` |
| `0` – `9`, `=` | ciąg skokowo (0 = jałowy, 5 = 50 %, `=` = pełny) | `input.js:237-241` |
| `↑ ↓ ← →` | alias dla `W S A D` | `input.js:627-632` |
| `Enter` | w menu: rozpocznij lot | `ui.js:244` |
| `H` | ściągawka sterowania | nowy moduł |
| — | informacja, że **pierwsze naciśnięcie spacji zwalnia hamulec postojowy** | `physics.js:484`, `main.js:694` |

### 8.2 Opisy do doprecyzowania

| obecny wpis w `index.html` | problem | propozycja |
|---|---|---|
| `spacja — hamulce` | pomija hamulec postojowy, przez który gracz stoi na pasie mimo pełnego ciągu | `spacja — hamulce; pierwsze naciśnięcie zwalnia postojowy` |
| `Q / E — ster kierunku (ogon)` | „(ogon)" myli: `E` obraca **nos w prawo** | `Q / E — ster kierunku: nos w lewo / w prawo` |
| `C — zmiana kamery` | nie wiadomo, ile jest trybów | `C — kamera: za samolotem / kokpit / z boku / wieża` |
| `T — przyspieszenie czasu` | nie wspomina o ograniczeniu | `T — przyspieszenie czasu ×1/×2/×4 (wysoko i daleko od lotniska)` |
| `Shift / Ctrl — ciąg + / −` | OK, ale warto dodać „trzymaj" | `Shift / Ctrl — więcej / mniej ciągu (trzymaj)` |

### 8.3 Co się zgadza (sprawdzone w kodzie)

`W/S`, `A/D`, `Shift/Ctrl`, `G`, `F`, `C`, `T`, `M`, `Esc/P` — zgodne.
`I` i `B` z `docs/integracja-approach.md` **są faktycznie podpięte** —
`src/main.js:860` (`KeyB` → `approach.setGatesVisible`) i
`src/main.js:868` (`KeyI` → `approach.setVisible`), oba działają wyłącznie
przy `gameState === 'flying'`.

### 8.4 Komentarz w kodzie (nie blokujące)

Nagłówek `src/input.js` (linia 12) mówi:
`yaw = +1 -> ogon w prawo (klawisz E)`. Zgodnie z `physics.js:556` i `:544`
`yaw = +1` obraca **nos** w prawo (ogon w lewo). Komentarz opisuje odwrotną
konwencję niż implementacja — warto go kiedyś poprawić, zachowanie jest OK.

---

## 9. Weryfikacja

```
$ node --check src/cheatsheet.js
SKLADNIA OK
```

Testy na atrapie DOM (utworzenie, `show`/`hide`/`toggle`, `localStorage`,
reakcja na klawisze, brak `document`, jednokrotność nasłuchów, `dispose()`,
tryb kompaktowy dla telefonu i niskiego okna): **48 OK, 0 FAIL**.

Rachunek kolizji dla 1920×1080, 1440×900, 1280×800 i 1024×768
(panel + uchwyt × 10 stref): **0 kolizji** — tabela w rozdziale 4.

Sprawdzone osobno:

* `createCheatsheet()` bez `document` nie rzuca wyjątku (zwraca API-atrapę),
* arkusz stylów (`#cs-cheatsheet-style`) wstrzykiwany **raz na stronę**,
  także przy drugiej instancji,
* `keydown` podpięty dokładnie raz; `dispose()` zdejmuje `keydown`, `resize`,
  `orientationchange`, nasłuch `matchMedia` oraz 4 nasłuchy na węzłach
  i wypina węzeł z DOM,
* `H` w polu tekstowym, `Cmd+H` i autorepeat — ignorowane,
* automatyczne zwinięcie po czasie **nie** zapisuje `localStorage`,
  ręczne — zapisuje `{"collapsed":true|false}`,
* `setAircraft()` przelicza `perf.rotateSpeed` na węzły
  (An-225: 86 m/s → **167 kt**, A380: 80 → **156 kt**, B737: 68 → **132 kt**);
  bez samolotu pokazuje zakres floty **132–167 kt**.
