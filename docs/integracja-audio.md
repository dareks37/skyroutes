# Integracja modułu dźwięku (`src/audio.js`)

Moduł jest **gotowy i samodzielny** — nie modyfikuje niczego poza sobą.
Żeby zaczął grać, trzeba go wpiąć w `src/main.js`. Poniżej dokładne linijki
do wklejenia wraz z cytatem sąsiadującego kodu, żeby trafić w odpowiednie miejsce.

Wszystkie dźwięki są **syntezowane w locie** (oscylatory + szum z `AudioBuffer` + filtry).
Zero plików do pobrania, zero zależności, gra działa offline.

---

## 1. Kontrakt API

```js
import { createAudio } from './audio.js';

const audio = createAudio();

await audio.unlock();               // po pierwszym geście użytkownika
audio.setAircraft(spec);            // barwa silnika zależna od typu samolotu
audio.update(dt, flight, info);     // co klatkę; info = { paused, timewarp, cameraMode, distToRunwayThreshold }
audio.touchdown(hardness);          // 0..1 — siła przyziemienia
audio.event(name);                  // 'gear-down' | 'gear-up' | 'flaps' | 'brake-on'
                                    // | 'warning-stall' | 'warning-terrain' | 'crash'

audio.setEnabled(bool);             // wycisz / włącz (zapisywane w localStorage)
audio.setVolume(0..1);              // głośność (zapisywana w localStorage)
audio.setVoiceCallouts(bool);       // zapowiedzi głosem przez SpeechSynthesis — DOMYŚLNIE WYŁĄCZONE
audio.suspend();  audio.resume();   // zatrzymanie / wznowienie kontekstu
audio.resetFlight();                // czyści stan jednego lotu (zapowiedzi, nierówności)
audio.dispose();                    // zwolnienie wszystkich zasobów

audio.enabled, audio.volume, audio.voiceCallouts, audio.available   // gettery
```

Moduł jest **odporny na brak Web Audio API** — na starej przeglądarce `available`
zostaje `false`, a wszystkie metody po prostu nic nie robią (żadnych wyjątków).

---

## 2. Co słychać — warstwy dźwięku

| # | Warstwa | Źródło sygnału | Sterowane przez |
|---|---------|----------------|-----------------|
| 1 | **Silniki** | szum różowy przez `lowpass` + 3 oscylatory (`sawtooth`/`triangle`, harmoniczne 1 / 2 / 3.02) z rozjazdem `detune` | `flight.spool` (nie `throttle`!), liczba par silników z `spec.engines.positions`, `spec.perf.mass` |
| 2 | **Wiatr / opływ** | szum biały przez `bandpass` + dodatkowy `highpass` (świst) | `(flight.speed / spec.perf.maxSpeed)²`; w kokpicie głośniej (`info.cameraMode`) |
| 3 | **Toczenie po pasie** | szum brązowy przez `lowpass` + LFO na amplitudzie + deterministyczne stuki co 18–42 m | `flight.onGround && flight.speed > 1` |
| 4 | **Przyziemienie** | niski impuls szumu brązowego (uderzenie) + opadające pasmo szumu białego (pisk opon) | `audio.touchdown(hardness)` |
| 5 | **Hamulce / rewers** | szum biały przez `bandpass` | `flight.brakes && onGround && speed > 10` |
| 6 | **Ostrzeżenia** | `square` 400 Hz pulsujący 4 Hz (stall) / 620 Hz pulsujący 7 Hz (teren) | `flight.stalled`, oraz AGL < 150 m przy opadaniu |
| 7 | **Zapowiedzi wysokości** | ćwierknięcia `sine`/`triangle`, każdy próg pół tonu niżej; „50" to charakterystyczny dwutonowy gong, „10" opadający świst | `flight.gearDown && !onGround && opadanie`, progi 500/100/50/40/30/20/10 ft |
| 8 | **UI** | krótkie kliki `square` + szum siłownika | `audio.event('gear-down' / 'gear-up' / 'flaps' / 'brake-on')` |

Magistrala: wszystkie warstwy → `masterGain` → `duckGain` → `DynamicsCompressor` → `destination`.
Kompresor (próg −18 dB, ratio 7) pilnuje, żeby ostrzeżenia i huk katastrofy nie zagłuszyły reszty.

**Barwa zależna od samolotu** (`spec.engines.positions.length` = liczba par silników):

| Samolot | Pary | Częstotliwość bazowa | Charakter |
|---------|------|----------------------|-----------|
| An-225 | 3 (6 silników) | ~28 Hz | ciężki, basowy, gęsty rdzeń szumu |
| A380 | 2 (4 silniki) | ~36 Hz | pełny, ale jaśniejszy |
| B737 | 1 (2 silniki) | ~53 Hz | lekki, wysoki, przejrzysty |

---

## 3. Gdzie to wpiąć w `main.js` — krok po kroku

### 3.1. Import

Dopisz na końcu bloku importów.

**Kontekst (istniejący kod, ok. linia 21):**
```js
import { createHUD } from './hud.js';
import { createUI } from './ui.js';
```

**Do wklejenia tuż pod spodem:**
```js
import { createAudio } from './audio.js';
```

---

### 3.2. Utworzenie obiektu

**Kontekst (sekcja `2. MODUŁY GRY`, ok. linia 163):**
```js
const input = createInput();
const rig = createCameraRig(camera);
const hud = createHUD();
```

**Do wklejenia pod `const hud = createHUD();`:**
```js
const audio = createAudio();
```

Obiekt można tworzyć od razu — `AudioContext` powstaje dopiero przy `unlock()`.

---

### 3.3. `unlock()` + `setAircraft()` — w `startFlight()`

`startFlight()` jest wywoływane z `onStart`, czyli **bezpośrednio z obsługi kliknięcia
przycisku „ROZPOCZNIJ LOT"** (`ui.js`, `nodes.startBtn.addEventListener('click', start)`).
To jest poprawny gest użytkownika w rozumieniu polityki autoplay.

**Kontekst (w `startFlight`, ok. linia 278) — szukaj linii `config = { aircraftId: ... }`:**
```js
  config = { aircraftId: aircraftSpec.id, fromId: from.id, toId: to.id };
  spec = aircraftSpec;
  toAirport = to;

  /* --- model 3D --- */
```

**Do wklejenia pomiędzy `toAirport = to;` a komentarzem `/* --- model 3D --- */`:**
```js
  /* --- dźwięk: odblokowanie kontekstu po geście użytkownika --- */
  audio.unlock();                 // celowo bez await — nie blokujemy startu lotu
  audio.setAircraft(aircraftSpec);
  audio.resetFlight();
```

> `unlock()` zwraca Promise, ale `startFlight` nie jest `async` — wystarczy wywołać
> bez `await`. Jeżeli wolisz: `audio.unlock().then(() => audio.setAircraft(aircraftSpec));`
> (`setAircraft` i tak działa poprawnie przed i po `unlock`).

---

### 3.4. `update()` — w pętli gry

**Kontekst (funkcja `frame`, ok. linia 775):**
```js
  updateGearAnimation(dtReal);
  updateBeacon();

  /* --- kamera --- */
  if (gameState === 'menu' || !flight) updateMenuCamera(dtReal);
  else rig.update(dtReal, flight);
```

**Do wklejenia tuż pod blokiem kamery (musi być PO `rig.update`, bo czytamy `rig.modeId`):**
```js
  /* --- dźwięk --- */
  audio.update(dtReal, gameState === 'menu' ? null : flight, {
    paused: gameState !== 'flying',
    timewarp,
    cameraMode: rig.modeId,
    distToRunwayThreshold: toAirport && flight
      ? Math.hypot(toAirport.x - flight.position.x, toAirport.z - flight.position.z)
      : Infinity,
  });
```

Uwagi:
- przekazujemy **`dtReal`**, nie `dtSim` — dźwięk ma płynąć w czasie rzeczywistym,
  a przyspieszenie czasu obsługuje pole `timewarp` (lekko podbija wysokość tonu
  i przytłumia całość),
- `cameraMode` przyjmuje zarówno `rig.modeId` (`'cockpit'`), jak i `rig.modeName`
  (`'KOKPIT'`) — moduł rozpoznaje oba zapisy,
- gdy `flight === null` (menu, ekran wyniku) moduł sam płynnie wycisza wszystko,
- zakładka w tle (`document.hidden`) jest wykrywana wewnątrz modułu — nic nie trzeba robić.

---

### 3.5. `touchdown()` — w `handleTouchdown()`

**Kontekst (ok. linia 544):**
```js
  const vs = Math.abs(td.verticalSpeed);
  const perf = spec.perf;

  // wstrząs kamery proporcjonalny do twardości przyziemienia
  rig.shake(clamp(vs / Math.max(1, perf.maxLandingVs), 0.15, 3) * 1.4);
```

**Do wklejenia tuż pod `rig.shake(...)`:**
```js
  // dźwięk przyziemienia — ta sama skala twardości co wstrząs kamery
  audio.touchdown(clamp(vs / Math.max(1, perf.maxLandingVs), 0, 1));
```

---

### 3.6. `event()` — zdarzenia dyskretne

#### a) podwozie — `toggleGear()`

**Kontekst (ok. linia 370):**
```js
  flight.gearDown = !flight.gearDown;
  gearTarget = flight.gearDown ? 1 : 0;
  hud.message(flight.gearDown ? 'PODWOZIE WYSUWANE' : 'PODWOZIE CHOWANE', 'info', 1800);
```

**Do wklejenia pod `gearTarget = ...` (lub pod `hud.message`):**
```js
  audio.event(flight.gearDown ? 'gear-down' : 'gear-up');
```

#### b) klapy — `cycleFlaps()`

**Kontekst (ok. linia 376):**
```js
  flight.flaps = (flight.flaps + 1) % 3;
  hud.message(`KLAPY ${flight.flaps}`, 'info', 1500);
```

**Do wklejenia pomiędzy te dwie linie:**
```js
  audio.event('flaps');
```

#### c) hamulce — nowe wykrywanie zbocza

Hamulce nie mają własnej funkcji (`input.controls.brakes` to stan ciągły),
więc potrzebny jest detektor zbocza. **Do wklejenia w sekcji `3. STAN GRY`:**

```js
let prevBrakes = false; // do wykrycia momentu zaciągnięcia hamulców
```

a w funkcji `frame`, w bloku `if (gameState === 'flying')`, tuż przed `updateHints(distToDest);`:

```js
      if (flight.brakes && !prevBrakes) audio.event('brake-on');
      prevBrakes = flight.brakes;
```

(opcjonalne — hamulce mają już warstwę ciągłą, klik jest tylko dodatkiem).

#### d) katastrofa — `finishWithCrash()`

**Kontekst (ok. linia 504):**
```js
function finishWithCrash(reason, extraRows = []) {
  if (flight) flight.crashed = true;
  gameState = 'result';
```

**Do wklejenia zaraz po `if (flight) flight.crashed = true;`:**
```js
  audio.event('crash');
```

> Zdarzenia `'warning-stall'` i `'warning-terrain'` **nie wymagają wpięcia** —
> moduł sam wykrywa przeciągnięcie (`flight.stalled`) i zbliżanie się do terenu
> (niskie AGL + duże opadanie) w `update()`. Wywołuj je ręcznie tylko wtedy,
> gdyby gra chciała wymusić dodatkowy sygnał.

---

### 3.7. Pauza i powrót do menu (opcjonalne, ale zalecane)

Moduł sam wycisza się przy `info.paused`, więc nic nie jest konieczne.
Jeżeli chcesz dodatkowo **oszczędzić baterię** przy dłuższej pauzie:

**W `pauseGame()`**, pod `ui.showPause(true);`:
```js
  audio.suspend();
```

**W `resumeGame()`**, pod `input.setEnabled(true);`:
```js
  audio.resume();
```

**W `showMenuScreen()`**, obok `hud.show(false);`:
```js
  audio.resetFlight();
```

---

### 3.8. Uchwyt diagnostyczny (opcjonalnie)

**Kontekst (ok. linia 854):**
```js
window.skyRoutes = {
  get flight() {
    return flight;
  },
```

**Można dopisać do obiektu:**
```js
  audio,
```

---

## 4. Propozycja przycisku wyciszenia w UI (NIE dodany — do wykonania przez integratora)

Moduł sam zapamiętuje preferencję w `localStorage` pod kluczem **`skyroutes.audio`**
(`{ "enabled": bool, "volume": 0..1, "voice": bool }`), więc przycisk musi tylko
wywołać `setEnabled()` / `setVolume()` i odświeżyć swój wygląd.

### 4.1. HTML — `index.html`

Wstawić obok `<div id="timewarp" class="hidden">×1</div>` (wewnątrz `#hud`):

```html
<button id="muteBtn" class="hud-btn" type="button" aria-pressed="false" title="Dźwięk (M)">
  <span id="muteIcon">🔊</span>
</button>
```

Dla menu głównego wariant z suwakiem — obok `<button id="startBtn">`:

```html
<label class="vol-row">
  <span>Głośność</span>
  <input id="volSlider" type="range" min="0" max="100" step="1" value="80">
</label>
```

### 4.2. CSS — `style.css`

```css
#muteBtn {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(10, 16, 26, 0.55);
  color: #dfe8f4;
  font-size: 17px;
  cursor: pointer;
  pointer-events: auto;
}
#muteBtn[aria-pressed='true'] { opacity: 0.45; }
#muteBtn:hover { background: rgba(20, 30, 48, 0.75); }
```

### 4.3. JS — `main.js` (albo lepiej: `ui.js`)

```js
const muteBtn = document.getElementById('muteBtn');
const muteIcon = document.getElementById('muteIcon');
const volSlider = document.getElementById('volSlider');

function refreshAudioUI() {
  if (muteBtn) muteBtn.setAttribute('aria-pressed', String(!audio.enabled));
  if (muteIcon) muteIcon.textContent = audio.enabled ? '🔊' : '🔇';
  if (volSlider) volSlider.value = String(Math.round(audio.volume * 100));
}

muteBtn?.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  refreshAudioUI();
});

volSlider?.addEventListener('input', (e) => {
  audio.setVolume(Number(e.target.value) / 100);
  if (!audio.enabled && Number(e.target.value) > 0) audio.setEnabled(true);
  refreshAudioUI();
});

refreshAudioUI();
```

### 4.4. Skrót klawiszowy (wymaga zmiany w `input.js` — NIE wykonanej)

W `input.js` trzeba dodać akcję `mute` pod klawiszem `KeyM` (analogicznie do
istniejących `gear` / `flaps` / `view` / `timewarp` w `consumeActions()`), a w
`handleActions()` w `main.js`:

```js
  if (a.mute) {
    audio.setEnabled(!audio.enabled);
    hud.message(audio.enabled ? 'DŹWIĘK WŁĄCZONY' : 'DŹWIĘK WYCISZONY', 'info', 1400);
  }
```

---

## 5. Zmiany w cudzych plikach, których **nie** wykonałem

Zgodnie z zasadami pracy równoległej moduł nie dotknął niczego poza
`src/audio.js` i tym plikiem. Do wykonania przez integratora:

1. **`src/main.js`** — wszystkie wklejki z sekcji 3 (import, `createAudio()`,
   `unlock`/`setAircraft`, `update` w pętli, `touchdown`, `event`).
2. **`index.html`** — znaczniki przycisku wyciszenia / suwaka głośności (sekcja 4.1).
3. **`src/style.css`** — style `#muteBtn` i `.vol-row` (sekcja 4.2).
4. **`src/input.js`** — opcjonalna akcja `mute` pod `KeyM` (sekcja 4.4).
5. **`src/ui.js`** — jeżeli przycisk ma żyć w menu, a nie na HUD, logikę z 4.3
   lepiej umieścić tutaj i wystawić przez handlery (`onToggleMute`, `onVolume`).

---

## 6. Zapowiedzi wysokości — sygnały dźwiękowe vs. głos

Domyślnie progi 500/100/50/40/30/20/10 ft to **syntezowane ćwierknięcia**
(każdy kolejny o pół tonu niżej, „50" ma odrębny dwutonowy gong, „10" opadający
świst). Dzięki temu nie ma żadnych plików z głosem, a sygnał daje się rozpoznać
bez patrzenia na HUD.

Moduł ma już **gotową, opcjonalną ścieżkę głosową** przez `window.speechSynthesis`
z polskim głosem (`lang: 'pl-PL'`, teksty: „pięćset", „sto", „pięćdziesiąt"…).
Jest **domyślnie wyłączona**, bo jakość i dostępność polskich głosów bywa losowa,
a syntezator czasem spóźnia się o ułamek sekundy.

Włączenie:

```js
audio.setVoiceCallouts(true);   // preferencja zapisuje się w localStorage
```

Gdy głos jest niedostępny (brak API, brak polskiego głosu, wyjątek), moduł
automatycznie wraca do ćwierknięć — nie ma ryzyka ciszy.

Dalsza rozbudowa: zamiast `SpeechSynthesis` można wygenerować pakiet krótkich
próbek i podmienić `playCallout()` na `AudioBufferSourceNode` z `decodeAudioData`
— struktura (jedna funkcja na próg) jest już pod to przygotowana.

---

## 7. Weryfikacja

```bash
cd /Users/darekswiezynski/Sites/gra && node --check src/audio.js
```

Dodatkowo przetestowano na atrapie `AudioContext` (600 klatek symulacji:
rozbieg → wznoszenie → przeciągnięcie → podejście z zejściem 2000 → 0 ft →
przyziemienie → dobieg z hamulcami, w tym pauza i `timewarp ×4`):

- **brak wyjątków**,
- **bilans węzłów 96 / 96** — zero wycieków po `dispose()`,
- **każdy z 7 progów zapowiedzi odtworzony dokładnie raz**; oscylacja wokół 50 ft
  (60 klatek 48↔52 ft) nie wywołała ani jednego powtórzenia,
- reset powyżej 1000 ft poprawnie uzbraja progi na kolejne podejście,
- brak `AudioContext` → moduł milczy, żadna metoda nie rzuca wyjątku,
- preferencje poprawnie zapisywane pod kluczem `skyroutes.audio`.
