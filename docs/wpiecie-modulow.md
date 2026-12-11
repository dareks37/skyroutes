# Wpięcie sześciu modułów w grę — raport integratora

Dokument opisuje, co i gdzie zostało podłączone w `src/main.js`, `src/hud.js`
i `index.html`, jakie decyzje projektowe podjęto po drodze i co zostało do
zrobienia. Żaden inny plik nie był modyfikowany.

Wpięte moduły: `audio.js`, `approach.js`, `weather.js`, `vfx.js`,
`instruments.js`, `pwa.js`. Dodatkowo naprawione migotanie tafli wody
i rozbudowany HUD (wiatr, hamulec postojowy).

---

## 1. Kolejność wywołań w klatce

To jest najważniejsza część integracji. Kolejność jest zapisana także
w komentarzu nad funkcją `frame()` w `main.js`.

| # | Wywołanie | Dlaczego tutaj |
|---|---|---|
| 1 | `input.update(dtReal)` | świeże wychylenia sterów przed fizyką |
| 2 | `handleActions()` | akcje dyskretne (pauza, podwozie, klapy, kamera) |
| 3 | pętla podkroków fizyki **+ wiatr** | wiatr dokładany w KAŻDYM podkroku, nie raz na klatkę |
| 4 | synchronizacja `model.group` z `flight` | pozycja modelu musi być gotowa przed (8) |
| 5 | `updateGearAnimation`, `updateBeacon` | niezależne od reszty |
| 6 | kamera: `rig.update(dtReal, flight)` albo orbita menu, potem `applyNearPlane` | ustala ostateczną pozycję kamery w tej klatce |
| 7 | `audio.update(dtReal, …)` | **po (6)** — czyta `rig.modeId` (w kokpicie inny miks) |
| 8 | `vfx.update(dtReal, flight, camera)` | **po (4)** — czyta macierz świata samolotu; **po (6)** — wstęgi obraca do aktualnej, a nie poprzedniej pozycji kamery |
| 9 | `world.update(dtWorld, …)` | strumieniuje roślinność wokół kamery z (6) |
| 10 | `weather.update(dtWorld, camera, flight, elapsedSim)` | **po (9)** — `world.update` ustawia pozycję kopuły nieba (pogoda dokłada do niej gwiazdy) i co klatkę przepisuje krycie wody oraz macierze chmur; pogoda jest właścicielem ich **barw** |
| 11 | `vfx.setNight(weather.nightFactor > 0.5)` | **po (10)** — czyta świeży `nightFactor` |
| 12 | `approach.update(dtReal, flight)` | **po (4)**; zwracany stan zasila (13), (14) i (15) |
| 13 | logika lotu + podpowiedzi | podpowiedzi ILS korzystają ze stanu z (12) |
| 14 | `hud.update(hudData)` | |
| 15 | `inst.update(dtWorld, flight, instInfo)` | **po (14)**, zgodnie z kontraktem `instruments.js` |
| 16 | `renderer.render(scene, camera)` | |

### Kroki czasu — który moduł dostaje co

| moduł | krok | powód |
|---|---|---|
| `audio` | `dtReal` | dźwięk płynie w czasie rzeczywistym; przyspieszenie czasu przekazujemy polem `timewarp`, które moduł sam interpretuje |
| `vfx` | `dtReal` (w pauzie `0`) | efekty mają płynąć w tempie obrazu |
| `approach` | `dtReal` | animacje belek ILS mają być płynne także przy ×2/×4 |
| `world`, `weather` | `dtWorld` (`dtSim` w locie, `0` w pauzie, `dtReal` w menu) | świat żyje w czasie symulacji |
| `instruments` | `dtWorld` | w pauzie wskazania zamierają, przy ×4 wygładzanie nadąża za fizyką |
| fizyka | `dtSim` w podkrokach po maks. 0,02 s | bez zmian względem stanu sprzed integracji |

---

## 2. Wiatr — jak jest dokładany

`physics.js` liczy ruch **względem powietrza** i nic o wietrze nie wie.
Wiatr to ruch całej masy powietrza, więc wystarczy dosunąć samolot razem z nią:

```js
if (!flight.onGround) {
  const w = weather.getWindAt(flight.altitudeAGL);
  flight.position.x += w.x * step;
  flight.position.z += w.z * step;
}
```

Dzieje się to **w podkroku fizyki**, nie raz na klatkę — przy `timewarp ×4`
jedna klatka to do 10 podkroków i znoszenie jest całkowane tak samo dokładnie
jak reszta ruchu.

`getWindAt()` zwraca **współdzielony obiekt** (zero alokacji w pętli), więc
pola są odczytywane natychmiast i nigdzie nie trzymamy referencji. To samo
dotyczy `getCrosswindFor()` w bloku HUD.

Na ziemi wiatru nie dokładamy — koła trzymają nawierzchnię, a `physics.js`
nie ma modelu tarcia bocznego opon.

**Zmierzone znoszenie** (scenariusz z zadania: kurs 090, wiatr z 180 o sile
15 m/s, 60 s, przebieg z przypiętą wysokością i kursem):

| AGL | mnożnik profilu pionowego | oczekiwane | zmierzone | błąd |
|---|---|---|---|---|
| 10 m (odniesienie) | 1,000 | 900 m | **900,0 m w lewo** | 0,000 % |
| 100 m | 1,380 | 1242 m | 1242,3 m w lewo | 0,000 % |
| 300 m | 1,610 | 1449 m | 1448,9 m w lewo | 0,000 % |
| 600 m | 1,774 | 1597 m | 1596,6 m w lewo | 0,000 % |
| 1000 m | 1,905 | 1715 m | 1714,9 m w lewo | 0,000 % |

Surowe 15 m/s × 60 s = 900 m zgadza się dokładnie na wysokości odniesienia
10 m AGL. Wyżej wiatr jest silniejszy zgodnie z profilem potęgowym
`v(h) = v10·(h/10)^0,14` z `weather.js` — stąd większe wartości.

Kierunek: wiatr „z 180°" płynie ku 360°, czyli ku **−Z** (na północ).
Samolot lecący kursem 090 (ku +X) jest więc znoszony w swoje **lewo** — zgadza się.

W swobodnym locie z autopilotem współrzędna `z` samolotu jest **co do metra**
równa całce wiatru (np. −825 m przy całce 825 m), a przebieg bez wiatru
kończy na `z ≈ 0`. Znoszenie faktycznie bierze się z wiatru, a nie z błędu
sterowania.

---

## 3. Migotanie wody — obie zmiany wykonane

### 3.1. Płaszczyzna bliska

Stan zastany to `PerspectiveCamera(60, 1, 1, 70000)`. Rozdzielczość
24-bitowego bufora głębokości na dystansie `z` to w przybliżeniu
`dz ≈ z² / near · 2⁻²⁴`, czyli zysk jest **wprost proporcjonalny do `near`**.

Przy `near = 1` na 10 km nierozróżnialne były powierzchnie bliższe sobie niż
**5,96 m**, a na 20 km niż **23,8 m**. Tafla wody leży na `SEA_LEVEL = 0`,
brzeg terenu tuż obok — stąd migotanie.

**Wyliczenie dla trybu KOKPIT.** Zbudowałem każdy z trzech samolotów na
prawdziwym `three`, postawiłem kamerę dokładnie tam, gdzie robi to
`cameraRig.updateCockpit()` — offset `(0, B.radius*0.55, -B.length/2 + B.noseLen*0.45)`
— i puściłem siatkę 221 × 221 promieni przez całe pole widzenia
(`FOV_COCKPIT = 70°`, 16:9). `Raycaster` honoruje `material.side`, więc liczone
są wyłącznie powierzchnie **zwrócone do kamery**.

Kluczowe odkrycie: kamera kokpitu siedzi **na poszyciu nosa**. Promień stożka
nosa w jej miejscu to `0,549·R`, a kamera jest na `0,550·R` — ok. 2 mm nad skórą.
Dlatego geometria samolotu jest obcinana już dziś i podniesienie `near` niczego
nie psuje:

| `near` | An-225 | A380 | B737 |
|---|---|---|---|
| 1 m (stan zastany) | 12,97 % kadru | 11,72 % | 19,15 % |
| 6 m | 13,19 % | 11,93 % | 19,18 % |
| 12 m | 13,19 % | 11,93 % | 19,18 % |

Koszt podniesienia 1 → 12 m to **+0,03…+0,22 punktu procentowego kadru**.

Prawdziwym ograniczeniem jest **ziemia wchodząca w dolną krawędź kadru**
podczas zniżania. Najciaśniejszy jest B737 (kamera 4,54 m nad pasem):

| pochylenie | odległość do pasa na dolnej krawędzi kadru |
|---|---|
| 0° | 7,91 m |
| −3° (typowe podejście) | 7,37 m |
| −8° | 6,65 m |
| −12° | 6,20 m |
| −20° (nurkowanie) | 4,96 m |

Pierwsze obcięcie pasa pojawia się przy `near = 9` (0,08 % kadru przy −12°),
przy `near = 12` to już 10,93 %.

**Przyjęte rozwiązanie** (we współpracy z agentem od grafiki, który równolegle
dodał `applyNearPlane()` i opisał całość w `docs/poprawa-grafiki.md`):
płaszczyzna bliska zależna od trybu kamery — `6 m` w kokpicie i na wieży,
`12 m` w pozostałych trybach.

Moje pomiary **niezależnie potwierdzają oba progi**: 6 m ma ponad dwukrotny
zapas wobec najgorszego pochylenia w kokpicie (6,20 m przy −12°), a 12 m
dotyczy wyłącznie trybów, w których kamera jest kilkadziesiąt metrów od
czegokolwiek (chase: 25 m, orbita: 27 m). Rozjazdu między dokumentami nie ma —
gdyby 12 m zastosować globalnie, B737 traciłby 10,93 % kadru w kokpicie przy
stromym zniżaniu, i właśnie dlatego podział na tryby jest konieczny.

Zysk: na 10 km `5,96 m → 0,497 m`, na 20 km `23,8 m → 1,99 m`.

### 3.2. `logarithmicDepthBuffer` — WŁĄCZONY

W pierwszym podejściu zmiana była **odrzucona**, bo `vfx.js` (linia ~396)
tworzy własny `THREE.ShaderMaterial` dla cząstek (`vfxParticles`) z
`depthTest: true`, a jego shadery nie zawierały fragmentów `logdepthbuf_*`.
Przy włączonym buforze logarytmicznym reszta sceny pisze
`gl_FragDepth = log2(vFragDepth)·logDepthBufFC·0,5`, a taki shader zostaje przy
zwykłym `gl_FragCoord.z`. Dla `far = 70 000` i punktu w 100 m teren zapisuje
**0,414**, a cząstka liczy **0,950** — cząstka przegrywa test głębokości
praktycznie zawsze, więc dym spod opon i kurz przy kołowaniu **znikają**.

Autor `vfx.js` dołożył w międzyczasie komplet czterech fragmentów
(`logdepthbuf_pars_vertex`, `_vertex`, `_pars_fragment`, `_fragment`,
`vfx.js` ~402–436), więc blokada zniknęła i flaga jest **włączona**.

Przegląd pozostałych materiałów z własnymi shaderami:

| materiał | ryzyko | stan |
|---|---|---|
| `skyDome` (`world.js`) | `ShaderMaterial` bez fragmentów logdepth | **bezpieczny** — `depthTest: false` i `depthWrite: false`, bufor głębokości go nie dotyczy |
| `vfxParticles` (`vfx.js`) | `ShaderMaterial` + `depthTest: true` | **naprawiony** — ma komplet fragmentów |
| reszta `vfx.js`, `weather.js`, `approach.js`, `world.js` | `Mesh`, `Points`, `Sprite`, `LineSegments`, `InstancedMesh` na materiałach three | fragmenty logdepth wstrzykiwane automatycznie przez `WebGLProgram` |

Koszt: zapis `gl_FragDepth` wyłącza na GPU wczesny test głębokości. W tej scenie
nadrysowanie jest małe (niebo bez testu głębokości rysowane jako pierwsze,
teren to jeden nieprzezroczysty mesh), więc strata powinna być niewielka.
**Jeśli na słabszym telefonie widać spadek płynności**, wystarczy zmienić flagę
w `main.js` na `!isTouchDevice` — płaszczyzny bliskie 6/12 m same załatwiają
większość migotania.

---

## 4. Wybór pogody w menu — podjęta decyzja

`src/ui.js` buduje menu, ale jest poza moim zakresem i jego `onStart` przekazuje
wyłącznie `{ aircraftId, fromId, toId }`. Rozważałem dwa warianty:

1. **Znacznik w `index.html` + renderowanie z `main.js`** ← wybrany.
2. Zbudowanie całej sekcji dynamicznie z `main.js`.

Wariant 1 jest prostszy: `<h2>4. Pogoda i pora dnia</h2>` + pusty
`<div id="weatherPicker" class="picker small">` leżą w `index.html` obok
pozostałych pickerów i korzystają z gotowych klas `.picker.small` i `.card`
ze `style.css` (którego też nie wolno mi ruszać — i nie trzeba). Wariant 2
wymagałby wstrzykiwania nagłówka i kontenera w cudzy panel oraz pilnowania
kolejności względem `#startBtn`.

`ui.js` o tym elemencie nie wie i go nie nadpisuje — `renderAll()` dotyka
wyłącznie `planePicker`, `fromPicker` i `toPicker`.

Stan trzyma `main.js` w zmiennej `weatherId` (domyślnie `'dzien'`), kliknięcie
kafelka od razu woła `weather.setPreset()`, więc gracz widzi wybraną porę dnia
na orbicie kamery w menu. `weatherId` wędruje do `config`, dzięki czemu
„Powtórz lot" i „Następny lot" zachowują pogodę.

Wiatr jest losowany deterministycznie:
`weather.randomWind(hashSeed('<samolot>|<start>|<cel>|<pogoda>'))` — ten sam lot
zawsze dostaje ten sam wiatr, więc powtórka jest uczciwa.

---

## 5. Lista zmian w `main.js` — co i po co

| # | Miejsce | Zmiana | Uzasadnienie |
|---|---|---|---|
| 1 | blok importów | `createAudio`, `createApproach`, `createWeather` + `WEATHER_PRESET_LIST`, `createVfx`, `createInstruments`, `createPwa` | sześć wpinanych modułów |
| 2 | sekcja „Pomocnicze" | `createSafe(label, factory, stub)` | wymóg odporności: wyjątek w jednej fabryce nie może zabić gry |
| 3 | sekcja „Pomocnicze" | sześć atrap (`AUDIO_STUB`, `APPROACH_STUB`, `WEATHER_STUB`, `VFX_STUB`, `INSTRUMENTS_STUB`, `PWA_STUB`) | pozwalają wołać moduł bez `if`-ów, gdy go nie ma |
| 4 | sekcja „Pomocnicze" | `hashSeed(text)` | deterministyczny wiatr dla danego lotu |
| 5 | `WebGLRenderer` | `logarithmicDepthBuffer: true` + komentarz z uzasadnieniem | naprawa migotania wody, część 2 |
| 6 | po `createWorld` | `createWeather(scene, world)` | pogoda przeszukuje scenę raz, przy tworzeniu — musi być po świecie |
| 7 | po `createWorld` | `createVfx(scene)` + `setQuality(isTouchDevice ? 'low' : 'high')` | na telefonie najdroższe efekty odpadają |
| 8 | po `createWorld` | `createApproach(scene)` | moduł dokłada własną grupę 3D do sceny |
| 9 | sekcja „2. MODUŁY GRY" | `createAudio()` | obiekt może powstać od razu, `AudioContext` dopiero przy `unlock()` |
| 10 | sekcja „2. MODUŁY GRY" | `createInstruments()` | własny kontener w DOM |
| 11 | sekcja „2. MODUŁY GRY" | `createPwa()` + `register()` + `installPromptUi()` + `onUpdateAvailable` | rejestracja service workera i baner instalacji; aktualizacja podmieniana dopiero poza lotem |
| 12 | sekcja „3. STAN GRY" | `prevBrakes` | detektor zbocza do `audio.event('brake-on')` |
| 13 | sekcja „3. STAN GRY" | `approachVisible`, `approachGates`, `approachStats` | przełączniki wskaźnika ILS i statystyki do oceny lądowania |
| 14 | sekcja „3. STAN GRY" | `weatherId` | wybór pogody z menu, zapamiętywany między lotami |
| 15 | `hudData` | 7 pól pogody i wiatru | HUD pokazuje wiatr |
| 16 | obok `hudData` | `instInfo` | jeden obiekt na życie gry — zero śmieci dla GC w pętli |
| 17 | `clearAircraft()` | `vfx.setAircraft(null, null)` **przed** `disposeObject` | moduł trzyma referencję do modelu i przenosi jego dzieci do podgrupy; bez tego wskazywałby na zwolnioną geometrię |
| 18 | `showMenuScreen()` | `approach.clear()`, `inst.setVisible(false)` + `setTarget(null)`, `audio.resetFlight()`, `pwa.keepAwake(false)`, ewentualne `pwa.applyUpdate()`, `weather.setPreset(weatherId)`, `renderWeatherPicker()` | sprzątanie po locie i podgląd pogody w menu |
| 19 | `backToMenu()`, `nextFlight()` | przepisanie `weatherId` | pogoda przeżywa powrót do menu |
| 20 | `startFlight()` | `weatherId` w `config` | „Powtórz lot" zachowuje pogodę i wiatr |
| 21 | `startFlight()` | `audio.unlock()` + `setAircraft()` + `resetFlight()` | **jedyny** poprawny moment na odblokowanie `AudioContext` — jesteśmy w obrębie kliknięcia „ROZPOCZNIJ LOT" |
| 22 | `startFlight()` | `vfx.setAircraft(model.group, spec)` + `vfx.reset()` po `scene.add` | podpięcie efektów do świeżego modelu, wyczyszczenie śladów po poprzednim locie |
| 23 | `startFlight()` | `approach.setTarget(to)` + `setVisible` + `setGatesVisible` + zerowanie `approachStats` | asystent podejścia na nowy cel |
| 24 | `startFlight()` | `weather.setPreset(weatherId)` + `weather.randomWind(hashSeed(...))` | pogoda i deterministyczny wiatr dla tego lotu |
| 25 | `startFlight()` | `pwa.enterFullscreen()` + `pwa.keepAwake(true)` | pełny ekran wymaga gestu gracza, a ten właśnie trwa |
| 26 | `startFlight()` | `inst.setTarget(to)` + `inst.setVisible(true)` | przyrządy na czas lotu |
| 27 | `startFlight()` | `prevBrakes = false` | detektor zbocza startuje od zera |
| 28 | `pauseGame()` | `audio.suspend()`, `inst.setVisible(false)` | pauza nie zużywa baterii; ukrycie przyrządów zatrzymuje też ich przeliczanie |
| 29 | `resumeGame()` | `audio.resume()`, `inst.setVisible(true)` | symetrycznie |
| 30 | sekcja „5. AKCJE GRACZA" | picker pogody: `renderWeatherPicker()` + delegacja kliknięć | wybór pogody w menu |
| 31 | sekcja „5. AKCJE GRACZA" | przycisk wyciszenia + `refreshAudioUI` + `toggleMute` | gracz musi móc wyciszyć grę |
| 32 | sekcja „5. AKCJE GRACZA" | nasłuch `keydown`: **M** (wyciszenie), **B** (bramki), **I** (wskaźnik ILS) | `input.js` nie zna tych kodów (odkłada je do zbioru `keys` i nic z nimi nie robi), więc nie ma kolizji z pracą drugiego agenta |
| 33 | `toggleGear()` | `audio.event('gear-down' / 'gear-up')` | dźwięk siłowników |
| 34 | `cycleFlaps()` | `audio.event('flaps')` | j.w. |
| 35 | `updateHints()` | nowy argument `appr` + trzy podpowiedzi ILS | „za wysoko / za nisko / zejdź do osi pasa" |
| 36 | `finishWithCrash()` | `audio.event('crash')`, `pwa.vibrate([...])`, `inst.setVisible(false)` | huk, wibracja i zgaszenie przyrządów pod modalem |
| 37 | `finishWithFailure()` | `inst.setVisible(false)` | j.w. |
| 38 | `handleTouchdown()` | `audio.touchdown(h)`, `vfx.touchdown(h, td.position)`, `pwa.haptics.touchdown(h)` | jedna skala twardości (0…1) zasila dźwięk, dym spod opon i wibrację |
| 39 | `finishLanding()` | wiersze „Podejście w tolerancji ILS", „Największe odchylenie od ścieżki", „Wiatr boczny przy lądowaniu"; `-10` pkt za niestabilne podejście | ocena lądowania korzysta z danych `approach.js` i `weather.js` |
| 40 | `finishLanding()` | `inst.setVisible(false)` | modal wyniku przykrywa ekran |
| 41 | `frame()` | komentarz blokowy z kolejnością 1–16 | kolejność jest krytyczna i musi być udokumentowana w kodzie |
| 42 | `frame()`, pętla podkroków | dokładanie wiatru w każdym podkroku | patrz sekcja 2 |
| 43 | `frame()` | `audio.update(dtReal, …)` po bloku kamery | czyta `rig.modeId` |
| 44 | `frame()` | `vfx.update(…)` po synchronizacji modelu i po kamerze | czyta macierz świata samolotu i pozycję kamery |
| 45 | `frame()` | `weather.update(dtWorld, …)` zaraz po `world.update` | wymóg kontraktu `weather.js` |
| 46 | `frame()` | `vfx.setNight(weather.nightFactor > 0.5)` | reflektory lądowania po zmierzchu |
| 47 | `frame()` | `approach.update(dtReal, …)` + zbieranie `approachStats` | stan podejścia dla podpowiedzi, HSI i oceny |
| 48 | `frame()` | `audio.event('brake-on')` na zboczu `flight.brakes` | klik siłownika hamulców |
| 49 | `frame()` | siedem pól wiatru i pogody w `hudData` | HUD |
| 50 | `frame()` | `inst.update(dtWorld, flight, instInfo)` po `hud.update` | wymóg kontraktu `instruments.js`; `instInfo.approachState` daje wspólny próg z ILS |
| 51 | `window.skyRoutes` | `audio`, `weather`, `approach`, `vfx`, `inst`, `pwa` | uchwyty diagnostyczne do konsoli |

### Zmiany w `index.html`

* `theme-color` ujednolicony `#0a1626` → **`#07101d`** (zgodnie z manifestem i `--bg`).
* Blok PWA: `link rel="manifest"`, trzy ikony, cztery metatagi Apple/mobile.
  Sprawdzone, czego **nie** dublować: `charset`, `viewport` z `viewport-fit=cover`,
  `theme-color`, `<title>` i arkusz stylów już były.
* Przycisk wyciszenia `#muteBtn` + `#muteIcon` — **poza `#hud`**, żeby działał
  także w menu, w pauzie i na ekranie wyniku. Style wpisane wprost w atrybucie,
  bo `style.css` należy do innego modułu. Umieszczony przy prawej krawędzi,
  128 px od góry: celowo **poniżej** taśmy wysokościomierza (`#altBox` razem
  z dobudowanym przez `hud.js` radiowysokościomierzem zajmuje ok. 120 px)
  i **powyżej** minimapy (`.hud-right` zaczyna się od 50 % wysokości).
* Sekcja „4. Pogoda i pora dnia" z pustym `#weatherPicker`.
* Blok odczytu wiatru `#windBox` / `#windVal` / `#windCross` w `.hud-left`.
* Trzy nowe wiersze w ściądze sterowania: **I**, **B**, **M**.

### Zmiany w `hud.js`

* **Hamulec postojowy**: flaga pokazuje `HAMULEC POSTOJOWY` zamiast `HAMULCE`
  i dostaje klasę `hud2-park` (żółta obwódka, tło, pogrubienie) — zwykłe
  hamowanie zostaje zielone. `hudData.parkingBrake` jest opcjonalne, bez niego
  HUD działa jak dawniej.
* **Odczyt wiatru**: kierunek i siła (`240° / 14 kt`) oraz składowa boczna
  (`BOCZNY 7 kt Z PRAWEJ`). Przy wietrze niemal czołowym lub tylnym (składowa
  boczna < 1 kt) pokazywany jest `CZOŁOWY`/`TYLNY`, bo to on zmienia długość
  dobiegu. Od 12 kt bocznego napis żółknie, od 20 kt robi się czerwony.
  Przy ciszy (< 0,5 kt) albo bez modułu pogody cały blok znika.
* Nowe reguły CSS dopisane do istniejącego, wstrzykiwanego arkusza `hud2-style`
  — `style.css` nietknięty.

**Czego świadomie NIE zdublowałem**: radiowysokościomierz (już jest w `hud.js`),
sztuczny horyzont i busola kierunkowa (`instruments.js`), belki ILS i PAPI
(`approach.js`).

---

## 6. Odporność na wyłączenie modułu

Każda fabryka idzie przez `createSafe()`:

```js
const weather = createSafe('weather.js', () => createWeather(scene, world), WEATHER_STUB);
```

Gdy fabryka rzuci wyjątek albo zwróci `null`, w konsoli pojawia się jeden
`console.warn`, a `main.js` dostaje atrapę o tym samym kształcie API. Reszta
kodu woła ją dalej bez żadnych `if`-ów — gracz traci tylko ten jeden moduł.

Atrapy są kompletne: test statyczny porównuje wszystkie użycia
`audio.*`, `approach.*`, `weather.*`, `vfx.*`, `inst.*`, `pwa.*` w `main.js`
z kluczami odpowiedniej atrapy. Wynik: 11 + 5 + 10 + 6 + 3 + 8 = **43 użycia,
zero braków**.

Atrapy zwracają sensowne wartości, nie tylko `undefined`:
`APPROACH_STUB.update()` zwraca stały obiekt `{ active: false }`,
`WEATHER_STUB.getWindAt()` zwraca zerowy wektor, `PWA_STUB.haptics` ma trzy metody.

---

## 7. Weryfikacja — wyniki

### 7.1. Build

```
node --check src/main.js   -> OK
node --check src/hud.js    -> OK
npx vite build             -> ✓ built, dist/assets/index-*.js ≈ 700 kB (gzip 196 kB)
```

### 7.2. Test integracyjny (900 klatek, prawdziwy `three`, atrapa DOM)

Wszystkie moduły budowane w tej samej kolejności i z tymi samymi argumentami
co w `main.js`. Scenariusz: postój z hamulcem postojowym → rozbieg → rotacja →
wznoszenie (×4) → przelot (×4) → przeniesienie na prostą do lądowania →
zniżanie po ścieżce 3° → wyrównanie → przyziemienie → dobieg ze spoilerami
i rewersem.

| sprawdzenie | wynik |
|---|---|
| wyjątki | **0** |
| klatki z `NaN` w pozycji samolotu | **0** |
| obiekty w scenie: start / koniec | **176 / 176** (bez przecieku) |
| przyziemienie wykryte | klatka 895 |
| wskaźnik ILS aktywny | 54 klatki |
| katastrofa | brak |
| 60 klatek w menu bez samolotu | bez wyjątków |
| `vfx.setAircraft(null)` przywrócił strukturę modelu | 21 dzieci = tyle, ile przed podpięciem |

### 7.3. Podwozie i beacon po wpięciu `vfx.js`

`vfx.setAircraft()` przenosi wszystkie dzieci grupy samolotu do podgrupy
`vfxBuffet` (dzieci `model.group`: **21 → 1**). Sprawdzone jawnie:

| sprawdzenie | wynik |
|---|---|
| `model.gearGroup` istnieje, ma nowego rodzica `vfxBuffet` | OK |
| `model.beacon` istnieje | OK |
| skala podwozia 0,4 daje **world scale 0,400** (animacja chowania działa przez podgrupę) | OK |
| `model.beacon.visible` daje się przełączać | OK |
| `model.beacon` nadal w poddrzewie `model.group` (czyli `disposeObject` go obejmie) | OK |

### 7.4. Dźwięk (900 klatek, atrapa `AudioContext`)

| sprawdzenie | wynik |
|---|---|
| wyjątki | 0 |
| węzły Web Audio | 84 utworzone, po `dispose()` odłączone **83/84** (jedyny żywy to `ctx.destination`, czyli nie nasz) |
| zapowiedzi wysokości | `[500, 100, 50, 40, 30, 20, 10]` — 7 unikalnych na 7 wywołań, **zero powtórzeń** |
| barwa silnika | B737 → 2 silniki / 1 para (poprawnie ze `spec.engines.positions`) |

### 7.5. HUD

22 sprawdzenia, wszystkie przeszły: treść i klasa flagi dla postojowego
i zwykłego hamowania, gaszenie flagi, ukrywanie bloku wiatru przy ciszy,
format `240° / 14`, `BOCZNY 7 kt Z PRAWEJ` / `Z LEWEJ`, progi 12 i 20 kt,
nienakładanie się klas ostrzeżeń, warianty `CZOŁOWY` / `TYLNY`, odporność na
`hudData` bez nowych pól i na `NaN`.

### 7.6. Wydajność — przed i po

Ten sam scenariusz 900 klatek, raz z pięcioma nowymi modułami, raz bez nich
(`world.js` i fizyka identyczne w obu przebiegach). Node 26, Apple silicon,
`three` bez WebGL — mierzony jest **koszt procesora po stronie JavaScriptu**,
nie czas GPU.

| moduł | przed [ms/klatkę] | po [ms/klatkę] |
|---|---|---|
| fizyka (+ wiatr) | 0,0093 | 0,0099 |
| `cameraRig` | 0,0030 | 0,0039 |
| `audio` | — | 0,0030 |
| `vfx` | — | 0,0090 |
| `world` | 0,0779 | 0,0792 |
| `weather` | — | 0,0022 |
| `approach` | — | 0,0026 |
| `hud` | 0,0030 | 0,0046 |
| `instruments` | — | 0,0113 |
| **razem** | **0,0932** | **0,1256** |
| klatka mierzona (śr. / mediana / p99) | 0,0942 / 0,0357 / 0,484 | 0,1277 / 0,0639 / 0,538 |

Koszt integracji: **+0,033 ms na klatkę**, czyli **0,2 % budżetu klatki 60 FPS**
(16,7 ms). Największą pozycją są przyrządy (0,0113 ms) i efekty (0,0090 ms);
`instruments.js` sam ogranicza się do 30 przerysowań na sekundę, a przy
`setVisible(false)` (menu, pauza, ekran wyniku) schodzi do zera.

Koszt jednorazowy przy ładowaniu: `createWorld` 142 ms, `createWeather` 4,7 ms,
`createVfx` 1,3 ms, `createApproach` 0,9 ms.

### 7.7. Układ ekranu — kolizja wskaźnika ILS z przyrządami

`approach.js` rysuje `.ap-cross` o szerokości `SCALE_PX*2 + 20 = 140 px`
na `left: 50%`. `instruments.js` zostawia `gap: 280px` między panelami
(`.inst-adi` i `.inst-hsi`, po 190 px każdy). Zapas po **70 px z każdej strony**
— kolizji nie ma. Pionowo: wskaźnik ILS od 53 % w dół, przyrządy wyśrodkowane
na 60 % — rozchodzą się w poziomie, więc nachodzenie pionowe nie szkodzi.
Oba moduły mają własne progi `@media` dla niskich okien.

---

## 8. Czego nie udało się wpiąć / co zostaje dla nadzorcy

1. **Weryfikacja w przeglądarce.** Zgodnie ze zleceniem nie uruchamiałem
   serwera deweloperskiego ani przeglądarki. Do obejrzenia „na oko":
   jasność i poświata dynamicznego PAPI, czytelność belek ILS na jasnym niebie,
   wygląd bloku wiatru na HUD, położenie przycisku wyciszenia na telefonie
   w poziomie, oraz **czy migotanie wody faktycznie zniknęło**.

2. **Wydajność GPU po włączeniu `logarithmicDepthBuffer`.** Zapis
   `gl_FragDepth` wyłącza wczesny test głębokości. Pomiaru GPU nie da się
   zrobić w Node. Jeśli na telefonie widać spadek płynności — jedna zmiana
   w `main.js`: `logarithmicDepthBuffer: !isTouchDevice`.

3. **Suwak głośności w menu** (`docs/integracja-audio.md`, pkt 4.1) — nie
   dodany. Przycisk wyciszenia i skrót **M** wystarczają do grania, a suwak
   wymagałby albo stylów w `style.css` (poza moim zakresem), albo kolejnego
   bloku z wpisanymi wprost stylami w `index.html`. Preferencja głośności
   i tak zapisuje się w `localStorage` pod kluczem `skyroutes.audio`,
   więc można ją na razie ustawić z konsoli: `skyRoutes.audio.setVolume(0.5)`.

4. **Zapowiedzi głosem** (`SpeechSynthesis`) zostają domyślnie wyłączone,
   zgodnie z rekomendacją autora `audio.js` — jakość polskich głosów bywa
   losowa. Włączenie: `skyRoutes.audio.setVoiceCallouts(true)`.

5. **Klawisze B / I / M w `input.js`.** Obsługuję je własnym nasłuchem
   `window.keydown` w `main.js`, bo `input.js` należy do innego agenta.
   Docelowo warto przenieść je do `consumeActions()` — wtedy będą działać
   spójnie z resztą (np. respektować `input.setEnabled(false)`).
   Dziś **M** działa zawsze (celowo — wyciszenie ma być dostępne w menu
   i w pauzie), a **B** i **I** tylko w stanie `flying`.

6. **Odejście na drugi krąg a wybór progu.** `approach.js` blokuje
   automatyczny wybór progu przy 8 km od lotniska. Jeśli gracz odejdzie
   na drugi krąg i wróci przeciwnym pasem, wskazania będą dotyczyć starego
   progu. Naprawa wymaga wywołania
   `approach.setTarget(toAirport, { preferredHeading: nowyKurs })` przy
   wykryciu odejścia — zostawiam jako świadomy dług, bo wymaga decyzji
   projektowej, kiedy dokładnie przełączać.

7. **Statyczne PAPI z `world.js`** nadal stoi obok dynamicznego z `approach.js`
   (po przeciwnej stronie pasa, 330 m vs 300 m za progiem). Przy dużym
   odchyleniu gracz zobaczy dwie różne informacje po dwóch stronach pasa.
   Opisane w `docs/integracja-approach.md`, pkt 5 — do ujednolicenia w `world.js`.

8. **Pierwsze uruchomienie PWA musi być z internetem** — service worker
   wpycha paczki Vite do cache dopiero przy pierwszym wejściu, bo ich nazwy
   zawierają hash budowania. Działa wyłącznie po HTTPS albo na `localhost`;
   w trybie `npm run dev` rejestracja jest celowo pomijana. Do testu:
   `npm run build && npm run preview`, potem `http://localhost:4173`.
