# Integracja modułu `src/approach.js`

System wspomagania podejścia i lądowania: krzyż ILS na ekranie, dynamiczne PAPI 3D,
bramki ścieżki schodzenia i przedłużona oś pasa w powietrzu.

Moduł jest **w pełni samodzielny** — nie modyfikuje `index.html`, `style.css`, `hud.js`
ani `world.js`. Interfejs buduje dynamicznie w DOM (wszystkie klasy z prefiksem `ap-`,
własny `<style id="ap-approach-style">`), a obiekty 3D trzyma w jednej grupie
`THREE.Group` o nazwie `approach`, dodanej do przekazanej sceny.

---

## 1. Linijki do wklejenia w `main.js`

### 1.1. Import (sekcja importów, po `import { createUI } ...`)

```js
import { createApproach } from './approach.js';
```

### 1.2. Utworzenie — zaraz po `createWorld`

```js
const world = createWorld(scene);
const approach = createApproach(scene);   // <-- NOWE
```

### 1.3. Stan modułu (sekcja „3. STAN GRY”, obok `let timewarp = 1;`)

```js
let approachVisible = true;   // wskaźnik ILS na ekranie
let approachGates = false;    // bramki 3D (pomoc dla początkującego)

// statystyki podejścia — do oceny lotu
const approachStats = { samples: 0, stable: 0, maxVert: 0, maxLat: 0, lastGlide: NaN };
```

### 1.4. Ustawienie celu — w `startFlight`, zaraz po `world.setDestination(to.id);`

```js
  world.setDestination(to.id);
  approach.setTarget(to);                      // <-- NOWE: próg wybrany automatycznie
  approach.setVisible(approachVisible);
  approach.setGatesVisible(approachGates);
  approachStats.samples = 0;
  approachStats.stable = 0;
  approachStats.maxVert = 0;
  approachStats.maxLat = 0;
  approachStats.lastGlide = NaN;
```

Bez drugiego argumentu moduł sam wybiera próg **bliższy samolotowi** (dopóki samolot
jest dalej niż 8 km od środka lotniska, wybór jest na bieżąco korygowany — potem się
blokuje, żeby wskazania nie „przeskakiwały” na finalnym).

Jeśli chcesz wymusić konkretny kierunek lądowania:

```js
  approach.setTarget(to, { preferredHeading: to.heading });        // pas „w kierunku kursu”
  approach.setTarget(to, { preferredHeading: to.heading + 180 });  // pas przeciwny
```

### 1.5. Czyszczenie — w `showMenuScreen`, obok `world.setDestination(null);`

```js
  world.setDestination(null);
  approach.clear();        // <-- NOWE
```

### 1.6. Pętla gry — w `frame()`, wewnątrz `if (flight) { ... }`,
**przed** blokiem wypełniania `hudData` (czyli zaraz po `phase = computePhase(distToDest);`)

```js
    // Wskaźnik aktualizujemy czasem RZECZYWISTYM (dtReal), nie symulacyjnym —
    // animacje interfejsu mają płynąć normalnie także przy przyspieszeniu czasu.
    const appr = approach.update(dtReal, gameState === 'flying' ? flight : null);

    if (appr.active) {
      approachStats.samples++;
      if (appr.onLocalizer && appr.onGlideslope) approachStats.stable++;
      if (appr.distanceToThreshold < 8000) {
        const av = Math.abs(appr.verticalDeviation);
        const al = Math.abs(appr.lateralDeviation);
        if (av > approachStats.maxVert) approachStats.maxVert = av;
        if (al > approachStats.maxLat) approachStats.maxLat = al;
        approachStats.lastGlide = appr.glideAngle;
      }
    }
```

> `update()` zwraca **ten sam obiekt** co klatkę (zero alokacji dla GC).
> Jeśli potrzebujesz zapamiętać wartości, skopiuj je — nie trzymaj referencji.

### 1.7. Wykorzystanie stanu — podpowiedzi (opcjonalnie, w `updateHints`)

```js
  // sygnatura: updateHints(distToDest, appr)
  if (appr && appr.active && appr.distanceToThreshold < 8000) {
    if (!appr.onGlideslope && appr.verticalDeviation > 120) {
      hintRepeat('gs-high', 'ZA WYSOKO NA ŚCIEŻCE — zmniejsz ciąg', 'warn', 2200);
    } else if (!appr.onGlideslope && appr.verticalDeviation < -120) {
      hintRepeat('gs-low', 'ZA NISKO — dodaj ciągu', 'bad', 2200);
    }
    if (!appr.onLocalizer) {
      hintRepeat('loc', appr.lateralDeviation > 0 ? 'ZEJDŹ W LEWO DO OSI PASA' : 'ZEJDŹ W PRAWO DO OSI PASA', 'warn', 2400);
    }
  }
```

### 1.8. Ocena lądowania — w `finishLanding()`, przed `rows.push({ label: 'Czas lotu', ... })`

```js
  if (approachStats.samples > 0) {
    const stablePct = Math.round((approachStats.stable / approachStats.samples) * 100);
    const stableBad = stablePct < 50;
    if (stableBad) score -= 10;
    rows.push({ label: 'Podejście w tolerancji ILS', value: `${stablePct}%`, bad: stableBad });
    rows.push({ label: 'Największe odchylenie od ścieżki', value: `${Math.round(approachStats.maxVert)} m` });
  }
```

(Ocena `A` może dodatkowo wymagać `stablePct >= 70` — do decyzji.)

---

## 2. Klawisz do włączania bramek

Sprawdziłem `src/input.js` — zajęte kody to:
`KeyW, KeyS, KeyA, KeyD, KeyQ, KeyE, KeyG, KeyF, KeyC, KeyT, KeyP, Escape, Space,
Arrow*, Digit0-9, Numpad0-9, NumpadAdd, Equal, Shift*, Control*`.

**Wolne i czytelne: `B` (bramki) oraz `I` (wskaźnik ILS).** Oba wybieram do użycia.

Ponieważ nie wolno mi ruszać `input.js`, najprościej dołożyć w `main.js` własny
nasłuch (sekcja „5. AKCJE GRACZA” albo tuż przy `document.addEventListener('visibilitychange', ...)`):

```js
/* --- przełączniki pomocy w podejściu: B = bramki, I = wskaźnik ILS --- */
window.addEventListener('keydown', (e) => {
  if (e.repeat || gameState !== 'flying') return;
  if (e.code === 'KeyB') {
    approachGates = !approachGates;
    approach.setGatesVisible(approachGates);
    hud.message(approachGates ? 'BRAMKI PODEJŚCIA: WŁĄCZONE' : 'BRAMKI PODEJŚCIA: WYŁĄCZONE', 'info', 1800);
  } else if (e.code === 'KeyI') {
    approachVisible = !approachVisible;
    approach.setVisible(approachVisible);
    hud.message(approachVisible ? 'WSKAŹNIK ILS: WŁĄCZONY' : 'WSKAŹNIK ILS: WYŁĄCZONY', 'info', 1800);
  }
});
```

To nie koliduje z `input.js` — ten moduł wrzuca nieznane kody do zbioru `keys`
i nic z nimi nie robi.

**Wariant docelowy** (gdy `input.js` będzie można rozszerzyć): dodać w `onKeyDown`
w bloku `if (!e.repeat)` linijki
`else if (id === 'KeyB') actions.gates = true;` oraz
`else if (id === 'KeyI') actions.ils = true;`,
dopisać oba pola do `actions` i do `consumeActions()`, a obsługę przenieść do
`handleActions()`. Warto też dopisać wiersze do listy `.keys` w `index.html`:
`<div><b>B</b><span>bramki ścieżki podejścia</span></div>` i
`<div><b>I</b><span>wskaźnik ILS</span></div>`.

---

## 3. API modułu

| Wywołanie | Działanie |
|---|---|
| `createApproach(scene)` | tworzy instancję; `scene` może być `null` (wtedy tylko matematyka + DOM) |
| `setTarget(airport, opts?)` | ustawia aktywny próg; `airport` = obiekt z `AIRPORTS` **albo** jego `id` |
| `setTarget(ap, { preferredHeading })` | wymusza próg o kursie najbliższym podanemu |
| `setTarget(ap, { x, z })` | wybiera próg bliższy podanemu punktowi |
| `update(dt, flight)` | wołane co klatkę; zwraca obiekt stanu (patrz niżej) |
| `setVisible(bool)` | całość (DOM + 3D) widoczna / ukryta |
| `setGatesVisible(bool)` | same bramki 3D |
| `clear()` | kasuje cel, chowa wszystko, zeruje stan |
| `dispose()` | zwalnia geometrie, materiały, teksturę, usuwa DOM i grupę ze sceny |
| `.state` | ostatni obiekt stanu (bez wywoływania `update`) |
| `.threshold` | `{ x, y, z, course, label, t }` aktywnego progu |
| `.object3d` | grupa 3D (gdyby trzeba było sterować nią ręcznie) |

### Obiekt zwracany przez `update()`

| Pole | Jednostka | Znaczenie |
|---|---|---|
| `active` | bool | samolot w powietrzu, w stożku podejścia (patrz p. 4) |
| `distanceToThreshold` | m | odległość **wzdłuż osi pasa** do progu; **dodatnia przed progiem**, ujemna po jego minięciu |
| `lateralDeviation` | m | odległość od osi localizera; **dodatnia = samolot na PRAWO od osi** (patrząc w kierunku lądowania) |
| `verticalDeviation` | m | wysokość rzeczywista − idealna; **dodatnia = za wysoko** |
| `glideAngle` | ° | kąt z aktualnej pozycji do **punktu przyziemienia** (300 m za progiem) |
| `onGlideslope` | bool | `|glideslopeAngle − 3°| < 0,7°` |
| `onLocalizer` | bool | `|localizerAngle| < 2,5°` |
| `papiLights` | `['white'|'red'] × 4` | kolory świateł, indeks 0 = światło najbliższe pasa |
| `timeToThreshold` | s | `max(0, distance) / max(speed, 1)` |
| `altitudeAtThreshold` | m | przewidywana wysokość **nad progiem** w chwili jego minięcia (ekstrapolacja V/S) |

Dodatkowo (poza kontraktem, ale przydatne):

| Pole | Jednostka | Znaczenie |
|---|---|---|
| `glideslopeAngle` | ° | kąt z aktualnej pozycji **do progu** — to jest odniesienie ścieżki 3° i PAPI |
| `glideslopeError` | ° | `glideslopeAngle − 3` |
| `localizerAngle` | ° | kątowe odchylenie od osi, dodatnie = w prawo |
| `closureSpeed` | m/s | prędkość zbliżania do progu (rzut wektora prędkości na oś pasa) |
| `heightAboveThreshold` | m | bieżąca wysokość nad poziomem progu |
| `runwayLabel` / `approachCourse` | — / ° | np. `"09"` / `90` |
| `airportId` | — | id aktywnego lotniska |

> **Uwaga na `glideAngle` vs `glideslopeAngle`.** Zgodnie z zadaniem ścieżka idealna
> jest zdefiniowana względem **progu** (`h = elewacja + d · tan 3°`), a `glideAngle`
> liczony jest do **punktu przyziemienia** oddalonego o 300 m. Te dwa odniesienia
> różnią się o stałe 300 m, więc samolot dokładnie na ścieżce ma
> `glideslopeAngle = 3,000°`, ale `glideAngle ≈ 2,83°` (5 km) i ≈ 2,31° (1 km).
> Wskaźnik na ekranie i PAPI używają `glideslopeAngle` — dzięki temu przy idealnym
> podejściu zawsze widać „3,0°” i 2 białe + 2 czerwone.

---

## 4. Przyjęte tolerancje i progi

| Parametr | Wartość | Uzasadnienie |
|---|---|---|
| Kąt ścieżki | 3,0° | standard ILS/PAPI |
| Punkt przyziemienia | 300 m za progiem | typowy aiming point |
| Tolerancja localizera | ±2,5° (pełne wychylenie) | klasyczny ILS; w metrach to ±436 m na 10 km i ±44 m na 1 km — im bliżej, tym ciaśniej |
| Tolerancja glideslope | ±0,7° | klasyczny ILS; ±61 m na 5 km, ±12 m na 1 km |
| Kropki skali | 5 na stronę | 1 kropka = 0,5° (LOC) / 0,14° (GS) |
| Kolor zielony | w tolerancji (`onLocalizer` / `onGlideslope`) | |
| Kolor żółty | do 2× tolerancji | |
| Kolor czerwony + pulsowanie | powyżej 2× tolerancji | |
| `active` | wysokość AGL < 3000 m, odległość < 25 km, różnica kursu < 90°, samolot w powietrzu, nie dalej niż 400 m **za** progiem | |
| Progi PAPI | 2,5° / 2,833° / 3,167° / 3,5° | 4 białe > 3,5°; 2+2 w 2,833–3,167°; 4 czerwone < 2,5° |
| Bramki | 12 sztuk, co 1 km od 12 km do 1 km | bok 300 m (12 km) → 120 m (1 km), liniowo |
| Ocena bramki | zielona gdy błąd < 25 % boku, żółta < 50 %, czerwona powyżej | błąd = `hypot(lateralDeviation, verticalDeviation)` w chwili mijania bramki |
| Oś pasa w powietrzu | 15 km, przerywana (30 odcinków), 3 m nad poziomem lotniska | |

---

## 5. Kolizja z PAPI z `world.js` — rozwiązana

`world.js` (funkcja `buildAirport`, linie ~527–536) stawia **statyczne** światła PAPI
na wspólnym `InstancedMesh`:

```js
// PAPI — po lewej stronie progu, patrząc z podchodzącego samolotu
const papiColors = [0xffffff, 0xffffff, 0xff3322, 0xff3322];
for (const sign of [-1, 1]) {
  const s = sign * (L / 2 - 330);
  for (let k = 0; k < 4; k++) {
    const d = -sign * (W / 2 + 28 + k * 11);
    add(s, d, 1.6, papiColors[k], 4.2);
  }
}
```

W układzie lokalnym lotniska (`grp.rotation.y = -heading`) lokalne `+x` odpowiada
**prawej stronie** kierunku lądowania. Dla progu `s = -L/2` (lądowanie kursem pasa)
wychodzi `d = +(W/2 + 28 + …)`, czyli **po prawej stronie pilota** — mimo komentarza
w kodzie. Analogicznie dla drugiego progu.

Dlatego moje dynamiczne PAPI stoi:

* po **lewej** stronie pasa względem kierunku lądowania (`side = -(W/2 + 28 + i·11)`) —
  zgodnie z prawdziwą normą ICAO i po przeciwnej stronie niż światła z `world.js`;
* **300 m** za progiem (statyczne są 330 m za progiem);
* na wysokości **elewacja + 2,1 m** (statyczne: elewacja + 1,6 m).

Trzy niezależne różnice (strona, odległość, wysokość) → **z-fighting jest wykluczony**.

Konwencja kolorów jest ta sama co w `world.js` (światło najbliższe pasa świeci na
biało, gdy jesteś powyżej 2,5°), więc przy idealnym podejściu obie strony pasa
pokazują `biały, biały, czerwony, czerwony` i obraz jest spójny. Przy odchyleniu
reaguje tylko strona lewa (dynamiczna) — statycznej z `world.js` nie da się zmienić
bez ruszania tamtego pliku, bo kolory siedzą w `instanceColor` wspólnego mesha.

**Jeśli w przyszłości statyczne PAPI ma zniknąć**, wystarczy w `world.js` usunąć
pętlę z komentarzem `// PAPI` (reszta świateł zostaje nienaruszona, bo `defs`
budowane jest dynamicznie).

---

## 6. Wydajność

* Jedna grupa `THREE.Group` na instancję, `visible = false` gdy `active === false`
  (wtedy renderer całkowicie ją pomija).
* Bramki: **jedna współdzielona** `EdgesGeometry` + **4 współdzielone** materiały
  liniowe; 12 obiektów `LineSegments` zmienia tylko referencję `material`.
  Przeliczane wyłącznie gdy `gatesVisible && active`.
* PAPI: 4 `Mesh` (wspólna `BoxGeometry`) + 4 `Sprite` ze **wspólną** teksturą
  poświaty. Materiał zmienia kolor tylko w momencie przełączenia biały↔czerwony.
* Sprite’y mają `sizeAttenuation: false` — stały rozmiar na ekranie (~2 % szerokości
  okna), dzięki czemu światła widać tak samo z 500 m i z 20 km, bez przeliczania
  skali co klatkę.
* Oś pasa: jeden `LineSegments` z buforem przeliczanym tylko w `setTarget`.
* DOM: pozycje belek to 2 zapisy `transform` na klatkę; kolory, klasy i liczby
  zapisywane **tylko przy zmianie**, a teksty odświeżane co 0,12 s.
* `update()` nie alokuje obiektów (wspólne wektory robocze, stały obiekt stanu).

---

## 7. Umiejscowienie wskaźnika na ekranie

`.ap-wrap` jest pozycjonowany `position: fixed; left: 50%; top: 53%` z `z-index: 11`
i `pointer-events: none`:

* nad nim (góra ekranu) — `.hud-top` z prędkością, busolą i wysokością,
* po bokach na środku — `.hud-left` / `.hud-right`,
* pod nim — `#message` (`bottom: 18%`),
* niżej po bokach — sterowanie dotykowe (`#stick`, `#throttle`, `#touchBtns`).

Dla niskich (`max-height: 620px`) i wąskich (`max-width: 420px`) ekranów wskaźnik
jest zmniejszany transformacją `scale()`.

Wszystkie kolory i tła są zgodne ze `style.css`:
`#4cc2ff`, `#ffd24c`, `#58e08a`, `#ff5c5c`, tła `rgba(6,16,28,.55)`,
ramki `rgba(120,190,255,.28)`, czcionka monospace.

---

## 8. Ryzyka i rzeczy do sprawdzenia w przeglądarce

1. **Nie uruchamiałem gry ani buildu** (zakaz w zleceniu) — matematyka i ścieżka DOM
   są przetestowane w Node na atrapach, ale wygląd wskaźnika i jasność świateł PAPI
   wymagają oceny „na oko” w przeglądarce. Rozmiar poświaty reguluje stała
   `halo.scale.set(0.034, 0.034, 1)` w `approach.js`.
2. **Blending additive** poświaty świateł może blednąć na jasnym niebie. Gdyby
   przeszkadzało — zmienić `blending: THREE.AdditiveBlending` na `THREE.NormalBlending`
   w `SpriteMaterial`.
3. **Grubość linii** (`LineBasicMaterial`) to zawsze 1 px — taka jest specyfikacja
   WebGL. Bramki i oś pasa będą cienkie. Jeśli to za mało, trzeba zamienić ramki na
   cztery cienkie `BoxGeometry` (kosztem kilkunastu dodatkowych drawcalli).
4. **Przyspieszenie czasu**: do `approach.update()` przekazuj `dtReal`, nie `dtSim`.
   Przy ×4 i tak nie ma to znaczenia, bo `timewarpAllowed()` blokuje przyspieszenie
   bliżej niż 15 km od celu, a wskaźnik włącza się przy 25 km.
5. **Automatyczny wybór progu** blokuje się przy 8 km od środka lotniska. Jeśli gracz
   zrobi „odejście na drugi krąg” i zawróci na przeciwny próg, trzeba wywołać
   `approach.setTarget(toAirport, { preferredHeading: nowyKurs })` ręcznie.
6. **Dwie instancje** modułu współdzielą jeden `<style>`; `dispose()` usuwa arkusz
   dopiero wtedy, gdy w dokumencie nie ma już żadnego `.ap-wrap`.
7. `world.js` ma swoje statyczne PAPI — patrz p. 5. Przy bardzo dużym odchyleniu
   gracz zobaczy dwie różne informacje po dwóch stronach pasa. To celowe
   (nie wolno mi modyfikować `world.js`), ale warto to kiedyś ujednolicić.
