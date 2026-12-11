# Integracja modułu `src/weather.js`

Moduł pogody i pory dnia działa jako **nakładka** na świat zbudowany przez `createWorld()`.
Nie tworzy drugiego świata — odszukuje w scenie gotowe obiekty (kopułę nieba, światła,
mgłę, chmury, wodę, grupy lotnisk) i zmienia ich parametry z zewnątrz. Od siebie dokłada
tylko to, czego w `world.js` nie ma: gwiazdy, światła miasteczek, poświatę nad lotniskami,
warstwę chmur nad głową i deszcz.

Nic w `world.js`, `physics.js`, `main.js`, `index.html` ani `style.css` nie zostało zmienione —
poniżej są dokładne fragmenty do wklejenia.

---

## 1. Kontrakt

```js
import { createWeather, WEATHER_PRESET_LIST } from './weather.js';

const weather = createWeather(scene, world);   // world = obiekt z createWorld (ma .sunLight)

weather.setPreset('noc');                      // patrz lista presetów niżej
weather.setWind({ directionDeg: 240, speedMs: 6, gusts: 2 });
weather.randomWind(seed);                      // losowy, ale deterministyczny dla danego seeda

weather.getWindAt(altitudeAGL)                 // -> { x, z, speed } w m/s, układ świata
weather.getCrosswindFor(headingDeg, altAGL)    // -> { headwind, crosswind } w m/s

weather.update(dt, camera, flight, elapsed);

weather.preset         // 'noc'
weather.presetLabel    // 'Noc'
weather.visibility     // widzialność w metrach (w trakcie przejścia interpolowana)
weather.nightFactor    // 0..1 — jak bardzo jest noc (np. do przygaszenia HUD)
weather.flash          // 0..1 — chwilowa jasność błyskawicy
weather.windDirectionDeg / weather.windSpeedMs / weather.windGusts
weather.describe()     // 'Zmierzch, wiatr 240°/12 kt, widzialność 30 km'
weather.dispose();
```

### Presety

| id | etykieta | widzialność | domyślny wiatr | cechy |
|---|---|---|---|---|
| `swit` | Świt | 20 km | 3,0 m/s, porywy 0,8 | niskie pomarańczowe słońce, chłodne cienie, mgiełka |
| `dzien` | Dzień | 108 km | 5,0 m/s, porywy 1,2 | stan domyślny, 1:1 z `world.js` |
| `zlota-godzina` | Złota godzina | 45 km | 4,0 m/s, porywy 1,0 | niskie ciepłe słońce od zachodu |
| `zmierzch` | Zmierzch | 30 km | 4,5 m/s, porywy 1,2 | granatowo-fioletowe niebo, pierwsze światła |
| `noc` | Noc | 25 km | 3,5 m/s, porywy 0,9 | księżyc, gwiazdy, pełne światła miast i lotnisk |
| `pochmurno` | Pochmurno | 14 km | 8,0 m/s, porywy 2,5 | zwarta warstwa chmur, rozproszone światło, mżawka |
| `mgla` | Mgła | 1,5 km | 1,0 m/s, porywy 0,2 | prawie bezwietrznie, dramatyczne podejście |
| `burza` | Burza | 3,5 km | 16,0 m/s, porywy 7,0 | ciemno, deszcz, silny porywisty wiatr, błyskawice |

`WEATHER_PRESET_LIST` to gotowa tablica `[{ id, label }]` do zbudowania menu.
`weather.presets` zwraca to samo.

**`setPreset` zmienia też wiatr** — ustawia prędkość i porywy z presetu, ale **zostawia
dotychczasowy kierunek**. Dzięki temu kolejność `setPreset(...)` → `setWind({ directionDeg })`
albo `setPreset(...)` → `randomWind(seed)` zawsze daje przewidywalny wynik.

---

## 2. Zmiany w `main.js`

### 2.1. Import (obok pozostałych importów, ok. linii 17)

```js
import { createWorld } from './world.js';
import { createWeather } from './weather.js';   // <-- DODAJ
```

### 2.2. Utworzenie — **bezpośrednio po `createWorld`** (ok. linii 157)

```js
const world = createWorld(scene);
const weather = createWeather(scene, world);    // <-- DODAJ (musi być PO createWorld)
```

Kolejność jest obowiązkowa: `createWeather` przeszukuje scenę jeden raz, w momencie
utworzenia. Gdyby świat jeszcze nie istniał, moduł wypisze jedno ostrzeżenie i będzie
działał w okrojonym zakresie (sam wiatr).

### 2.3. Preset i wiatr przy starcie lotu — w `startFlight(selection)`

Wstaw tuż obok `world.setDestination(to.id);` (ok. linii 302):

```js
  /* --- świat, kamera, sterowanie --- */
  world.setDestination(to.id);

  // POGODA: preset z menu (patrz pkt 4) + wiatr losowany deterministycznie dla tego lotu.
  weather.setPreset(selection.weatherId || 'dzien');
  // seed z konfiguracji lotu — ten sam lot = ten sam wiatr, także przy „Powtórz lot".
  weather.randomWind(hashSeed(`${aircraftSpec.id}|${from.id}|${to.id}|${selection.weatherId}`));
  hud.message(weather.describe(), 'info', 5000);
```

…oraz w sekcji pomocniczych (pkt 2 pliku) prosty hash tekstu na liczbę:

```js
/** Stabilny seed liczbowy z tekstu — ten sam lot zawsze dostaje ten sam wiatr. */
function hashSeed(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
```

Nie chcesz losowania? Zamiast `randomWind` użyj wprost:

```js
weather.setWind({ directionDeg: to.heading + 30, speedMs: 7, gusts: 2 }); // 30° bocznego wiatru
```

Pamiętaj też o `weather.setPreset('dzien')` w `showMenuScreen()`, jeśli menu ma zawsze
pokazywać świat w dzień.

### 2.4. Pętla gry — `weather.update` zaraz po `world.update` (ok. linii 785)

```js
  const dtWorld = gameState === 'flying' ? dtSim : gameState === 'paused' ? 0 : dtReal;
  elapsedSim += dtWorld;
  world.update(dtWorld, flight ? flight.position : null, camera, elapsedSim);
  weather.update(dtWorld, camera, flight, elapsedSim);   // <-- DODAJ
```

`weather.update` musi iść **po** `world.update`, bo `world.update` ustawia pozycję kopuły
nieba, a pogoda dokłada do niej gwiazdy, i bo barwa wody jest nadpisywana przez pogodę
(`world.update` rusza tylko jej krycie i offset tekstury — nie kolidują).

Argument `elapsed` jest używany jako zegar porywów i błyskawic: te same `elapsedSim`
dają te same porywy. `dt` steruje wyłącznie płynnym przejściem między presetami,
animacją deszczu i dryfem warstwy chmur.

### 2.5. Aplikacja wiatru w integratorze — **gotowy fragment**

`physics.js` nie wie nic o wietrze i **nie wolno go zmieniać**. Wiatr to ruch całej masy
powietrza, więc wystarczy dosunąć samolot razem z nią. Podmień pętlę podkroków fizyki
(ok. linii 755-767) na:

```js
  /* --- fizyka w podkrokach: przy ×4 całkowanie nadal jest stabilne --- */
  if (simulating && dtSim > 0) {
    const steps = Math.max(1, Math.ceil(dtSim / MAX_PHYSICS_STEP));
    const step = dtSim / steps;
    for (let i = 0; i < steps; i++) {
      const res = flight.update(step, input.controls);
      flightTime += step;

      /* WIATR: znoszenie przez masę powietrza. physics.js liczy ruch względem
         powietrza, więc wystarczy dodać przesunięcie samego powietrza.
         Na ziemi koła trzymają nawierzchnię — wtedy wiatru nie dokładamy. */
      if (!flight.onGround) {
        const w = weather.getWindAt(flight.altitudeAGL);
        flight.position.x += w.x * step;
        flight.position.z += w.z * step;
      }

      if (res && res.touchedDown) {
        handleTouchdown();
        break;
      }
      if (flight.crashed) break;
    }
  }
```

Konsekwencje, których nie trzeba dopisywać — wychodzą same:

* lecąc na wprost z bocznym wiatrem samolot **znosi z toru** — gracz musi lecieć
  z poprawką na znoszenie (crab), żeby trafić w oś pasa;
* w ocenie lądowania (`finishLanding`) odchylenie od osi pasa i odchylenie kursu
  wprost pokażą, czy gracz poradził sobie z bocznym wiatrem — nic tam nie trzeba zmieniać;
* wiatr czołowy skraca rozbieg i dobieg (mierzone po ziemi), tylny — wydłuża;
* przyziemienie następuje przy `onGround == false`, więc wiatr działa do samego kontaktu
  z pasem. Dopiero po przyziemieniu znika — to świadome uproszczenie (brak modelu tarcia
  bocznego opon w `physics.js`).

Chcesz, żeby wiatr szarpał samolotem także na ziemi (np. 25 % siły podczas rozbiegu)?
Zamiast `if (!flight.onGround)` użyj:

```js
      const k = flight.onGround ? 0.25 : 1;
      const w = weather.getWindAt(flight.altitudeAGL);
      flight.position.x += w.x * step * k;
      flight.position.z += w.z * step * k;
```

### 2.6. Pola do przekazania do HUD

W `hudData` (ok. linii 207) dopisz:

```js
  windDirDeg: 0,       // skąd wieje [°]
  windKts: 0,          // prędkość wiatru na wysokości samolotu [kt]
  headwindKts: 0,      // > 0 czołowy, < 0 tylny
  crosswindKts: 0,     // > 0 znosi w prawo, < 0 w lewo
  visibilityM: 0,
  weatherLabel: '',
  nightFactor: 0,
```

…a w bloku aktualizacji HUD (ok. linii 816-835):

```js
    // wiatr względem kursu samolotu — do wskaźnika na HUD i do podejścia
    const windNow = weather.getWindAt(flight.altitudeAGL);
    const cw = weather.getCrosswindFor(flight.headingDeg, flight.altitudeAGL);
    hudData.windDirDeg = weather.windDirectionDeg;
    hudData.windKts = windNow.speed * MS_TO_KTS;
    hudData.headwindKts = cw.headwind * MS_TO_KTS;
    hudData.crosswindKts = cw.crosswind * MS_TO_KTS;
    hudData.visibilityM = weather.visibility;
    hudData.weatherLabel = weather.presetLabel;
    hudData.nightFactor = weather.nightFactor;
```

Na ekranie wyniku (`finishLanding`) warto dopisać wiersz, żeby gracz wiedział,
z czym walczył:

```js
  const cwLand = weather.getCrosswindFor(toAirport.heading, 10);
  rows.push({
    label: 'Wiatr boczny przy lądowaniu',
    value: `${Math.abs(cwLand.crosswind * MS_TO_KTS).toFixed(0)} kt ` +
           `z ${cwLand.crosswind >= 0 ? 'prawej' : 'lewej'}`,
  });
```

> **Uwaga na współdzielone obiekty.** `getWindAt()` i `getCrosswindFor()` zwracają
> **ten sam obiekt** przy każdym wywołaniu (zero alokacji w pętli klatek). Odczytaj pola
> od razu albo podaj własny cel trzecim/drugim argumentem:
> `weather.getWindAt(alt, mojWektor)`, `weather.getCrosswindFor(hdg, alt, mojWynik)`.

### 2.7. Sprzątanie

`weather.dispose()` przywraca światu wartości sprzed włączenia pogody (pozycja, barwa
i moc słońca, światło nieba i otoczenia, uniformy kopuły, mgła, tło, barwa chmur i wody),
usuwa własną grupę ze sceny i zwalnia swoje geometrie, materiały i tekstury.
Wywołaj go **przed** `world.dispose()`.

---

## 3. Model wiatru — liczby

* `speedMs` to **prędkość odniesienia na 10 m AGL** (tak jak w METAR), nie przy ziemi.
* `directionDeg` to kierunek, **Z KTÓREGO** wieje (konwencja lotnicza). Wiatr 150° płynie ku 330°.
* Profil pionowy: potęgowy, wykładnik **0,14**, wysokość odniesienia 10 m,
  `v(h) = v10 · (h/10)^0,14`, z sufitem ×2,6 (osiąganym ok. 10 km).
  Przy samej ziemi (h = 0) wiatr jest zerowy — warunek przylegania warstwy przyziemnej.
* `getWindAt(altitude)` oczekuje **wysokości nad terenem** (`flight.altitudeAGL`),
  bo warstwa przyziemna liczy się od gruntu, a nie od poziomu morza.

Zmierzone wartości dla wiatru odniesienia **20 kt**:

| h [m] | mnożnik | prędkość |
|---|---|---|
| 0 | 0,00 | 0 kt |
| 1 | 0,72 | 14,5 kt |
| 3 (koła przy przyziemieniu) | 0,84 | 16,9 kt |
| 10 (odniesienie) | 1,00 | 20,0 kt |
| 50 | 1,25 | 25,1 kt |
| 100 | 1,38 | 27,6 kt |
| 600 | 1,77 | 35,5 kt |
| 1000 | 1,91 | 38,1 kt |
| 5000 | 2,39 | 47,7 kt |
| ≥ 10000 | 2,60 (sufit) | 52,0 kt |

**Porywy** to suma trzech sinusoid o niewspółmiernych okresach (≈ 45,9 s / 19,5 s / 73,5 s)
o amplitudzie `gusts` [m/s], plus odchyłka kierunku do ±9° skalowana stosunkiem
`gusts / speedMs`. Zero `Math.random()` — przy tym samym `elapsed` wynik jest identyczny,
więc powtórka lotu przebiega tak samo.

**Rozkład na kurs** (`getCrosswindFor`): `headwind > 0` = czołowy, `crosswind > 0` = znosi
w prawo (wiatr z prawej strony). Sprawdzone: kurs pasa 110°, wiatr 150°/20 kt na 10 m →
**czołowy 15,3 kt, boczny 12,9 kt z prawej** (kąt między kursem a wiatrem to 40°;
20·cos40° = 15,32, 20·sin40° = 12,86). Dla kursu przeciwnego (290°) oba znaki się odwracają.

---

## 4. Wybór pogody w menu — co trzeba dodać (NIE zrobione)

Moduł udostępnia `WEATHER_PRESET_LIST` = `[{ id: 'swit', label: 'Świt' }, …]`.
Żeby gracz mógł wybrać pogodę, potrzeba trzech drobnych zmian — wszystkie poza `weather.js`:

1. **`index.html`** — nowa sekcja w panelu menu, pod „3. Lotnisko docelowe"
   (przed `<button id="startBtn">`):

   ```html
   <h2>4. Pogoda i pora dnia</h2>
   <div id="weatherPicker" class="picker small"></div>
   ```

2. **`ui.js`** — identycznie jak istniejące pickery:
   * `import { WEATHER_PRESET_LIST } from './weather.js';`
   * do `nodes` dopisz `weatherPicker: el('weatherPicker')`,
   * do `state` dopisz `weatherId: 'dzien'`,
   * funkcja renderująca kafelki (ten sam wzorzec co `renderPlanes`):

     ```js
     function renderWeather() {
       if (!nodes.weatherPicker) return;
       nodes.weatherPicker.innerHTML = WEATHER_PRESET_LIST.map(
         (w) =>
           `<button type="button" class="card${w.id === state.weatherId ? ' sel' : ''}" ` +
           `data-id="${esc(w.id)}"><b>${esc(w.label)}</b></button>`
       ).join('');
     }
     ```

   * wywołanie `renderWeather()` w `renderAll()`,
   * delegacja kliknięć (kopia bloku `nodes.planePicker.addEventListener`, z `state.weatherId`),
   * `weatherId: state.weatherId` w obiekcie przekazywanym do `handlers.onStart(...)`,
   * obsługa `preset.weatherId` w `showMenu(preset)`.

3. **`main.js`** — `config` o jedno pole więcej, żeby „Powtórz lot" zachował pogodę:

   ```js
   config = { aircraftId: aircraftSpec.id, fromId: from.id, toId: to.id, weatherId: selection.weatherId };
   ```

   oraz przepisanie `weatherId` w `backToMenu()` i `nextFlight()`.

Stylowania nie trzeba dotykać — klasy `.picker.small` i `.card` z `style.css` wystarczą.

---

## 5. Na czym w `world.js` polega `weather.js`

To jest lista rzeczy, które **psują pogodę, gdy zmieni się `world.js`**. Każdy brak
kończy się jednym `console.warn` z listą nieznalezionych elementów — moduł działa dalej,
pomijając tę część. Nic nie rzuca wyjątku.

| co | jak jest znajdowane | co się stanie, gdy zniknie |
|---|---|---|
| `world.sunLight` (`DirectionalLight`) | pole zwracane przez `createWorld`; zapasowo pierwsze `isDirectionalLight` w scenie | brak sterowania słońcem/księżycem i rozbłyskami błyskawic |
| `HemisphereLight` | `scene.traverse`, `o.isHemisphereLight` | brak sterowania światłem nieba |
| `AmbientLight` | `scene.traverse`, `o.isAmbientLight` | brak sterowania światłem otoczenia |
| kopuła nieba — mesh o nazwie **`skyDome`** | `o.name === 'skyDome'`; zapasowo pierwszy materiał z uniformami `topColor`/`horizonColor` | niebo zostaje w domyślnych barwach, reszta (mgła, tło, światła) działa |
| uniformy `ShaderMaterial` kopuły: **`topColor`**, **`horizonColor`** (wymagane, typ `THREE.Color`) oraz **`exponent`** (opcjonalny, `float`) | odczyt `mesh.material.uniforms` | j.w. — zmiana nazw uniformów wyłącza przemalowanie nieba |
| `scene.fog` typu **`FogExp2`** (pole `.density`) | bezpośrednio; obsłużona jest też mgła liniowa (`.near`/`.far`) | brak sterowania widzialnością |
| `scene.background` będące **`THREE.Color`** | bezpośrednio; tekstura jako tło jest pomijana | tło nie zmienia barwy razem z mgłą |
| `InstancedMesh` chmur o nazwie **`clouds`** | `o.name === 'clouds'` | chmury `world.js` nie zmieniają barwy razem z porą dnia |
| mesh wody o nazwie **`water`** | `o.name === 'water'` | woda zostaje w dziennym błękicie |
| grupy lotnisk o nazwach **`ap.id`** (`WAW`, `ALP`, `ISL`) | `o.isGroup && o.name === ap.id`, pozycja przez `getWorldPosition()` | halo nad lotniskami ustawiane z danych `AIRPORTS` (`x`, `elevation`, `z`) — czyli nadal działa |
| `AIRPORTS` z `airports.js` (`x`, `z`, `elevation`, `heading`, `runwayLength`, `flatRadius`) | import | j.w. |
| `terrainHeight`, `WORLD_SIZE` z `terrain.js` | import | bez nich nie da się rozstawić świateł miasteczek |

Dodatkowe założenia o zachowaniu `world.js` w pętli:

* `world.update()` **nie dotyka** barw świateł, uniformów nieba, `scene.fog` ani
  `scene.background` — pogoda jest ich wyłącznym właścicielem po utworzeniu.
* `world.update()` ustawia co klatkę `water.material.opacity` i offset tekstury wody —
  pogoda zmienia tylko `water.material.color`, więc oba moduły sobie nie przeszkadzają.
* `world.update()` przepisuje co klatkę macierze instancji chmur — pogoda zmienia tylko
  `material.color` i `material.opacity` tego samego `InstancedMesh`.
* Kopuła nieba ma `renderOrder = -1000`, `depthTest: false`. Gwiazdy dostają
  `renderOrder = -999` i też `depthTest: false`, żeby lądowały dokładnie na niebie,
  a teren i tak je przykryje.
* `camera.far` = 70 000 (z `main.js`) — gwiazdy są na promieniu 30 000, żeby nie wpadły
  w płaszczyznę odcięcia.

---

## 6. Co moduł dokłada do sceny (grupa `weather`)

Wszystko w jednej grupie o nazwie `weather`, każdy element to **jeden drawcall**:

| obiekt | typ | liczba | widoczny gdy |
|---|---|---|---|
| `weatherStars` | `Points` | 650 gwiazd, promień 30 km, rozkład deterministyczny (seed `0x57a25`) | `stars > 0,02` (zmierzch, noc, lekko o świcie) |
| `weatherCityLights` | `InstancedMesh` | 840 plamek w 26 skupiskach, teren 5-400 m n.p.m., z dala od lotnisk (seed `0xc17e5`) | `night > 0,03` |
| `weatherAirportHalo` | `InstancedMesh` | 4 na lotnisko: leżąca łuna 3 km, pionowa łuna 3,6 × 1,8 km (billboard wokół Y) i dwie zielone plamy nad progami | `night > 0,03` |
| `weatherOvercast` | `Mesh` | płaszczyzna 70 × 70 km na 2800 m, tekstura kafelkowalna, dryfuje z wiatrem | `overcast > 0,02` (pochmurno, burza, mgła) |
| `weatherRain` | `LineSegments` | 900 kresek w sześcianie 140 m wokół kamery, nachylenie zgodne z wiatrem, `setDrawRange` skaluje liczbę kropli intensywnością | `rain > 0,02` (burza, mżawka przy pochmurno) |

Bufory deszczu (`Float32Array`) są alokowane raz przy starcie i tylko przewijane —
w `update()` nie ma ani jednej alokacji ani jednego `Math.random()`.
Kolory dla `AdditiveBlending` mają `fog: false`, bo mgła przy dodawaniu kolorów
rozjaśniałaby zamiast przygaszać.

**Błyskawice**: harmonogram 48 uderzeń policzony raz przy starcie (seed `0xb13a5`),
odstępy 7-22 s, czas trwania 60-120 ms, z migotaniem (kilka pulsów w obrębie uderzenia),
cyklicznie powtarzany. W pomiarze: **22 rozbłyski na 240 s, średnio co 10,9 s**.
Rozbłysk podbija moc światła słonecznego (+2,4), światła nieba (+1,7) i otoczenia (+0,9)
oraz rozjaśnia mgłę, tło, niebo i chmury — na czas trwania uderzenia, po czym wszystko
wraca samo, bo bazowe wartości są przepisywane co klatkę ze stanu presetu.

**Przejścia między presetami** trwają 2 s i są interpolowane `smoothstep` po wszystkich
barwach, intensywnościach, odwrotności widzialności, krycie chmur i współczynnikach
noc/gwiazdy/zachmurzenie/deszcz. Zmiana pogody w menu nigdy nie jest brutalnym cięciem.
