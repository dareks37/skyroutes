# Poprawa grafiki — migotanie wody, jakość tafli, koniec świata

Zakres zmian: `src/world.js`, `src/main.js` (wyłącznie sekcja renderera i kamery).
Pliki `terrain.js`, `physics.js`, `weather.js`, `vfx.js`, `cameraRig.js` i pozostałe
**nie zostały ruszone** — `terrain.js` zostaje jedynym źródłem prawdy o kształcie terenu.

Zgłoszenie gracza: *„żeby grafika była lepsza trochę, bo jak lecisz, to woda strasznie migocze"*.

---

## 1. Diagnoza — potwierdzenie i KOREKTA

### 1.1 Precyzja bufora głębokości (potwierdzone co do liczby)

Rozdzielczość bufora na dystansie `z` dla rzutowania perspektywicznego:

```
dz = 2^-bity * z² * (far - near) / (far * near)   ≈  2^-bity * z² / near
```

Dla pierwotnego `PerspectiveCamera(60, 1, 1, 70000)`:

| dystans | 1 km | 5 km | 10 km | 20 km | 40 km | 70 km |
|---|---|---|---|---|---|---|
| **24 bit, near = 1 m** | 0,060 m | 1,49 m | **5,96 m** | 23,8 m | 95,4 m | 292 m |
| 24 bit, near = 6 m | 0,010 m | 0,248 m | 0,993 m | 3,97 m | 15,9 m | 48,7 m |
| **24 bit, near = 12 m** | 0,005 m | 0,124 m | **0,497 m** | 1,99 m | 7,95 m | 24,3 m |
| 24 bit, near = 50 m | 0,001 m | 0,030 m | 0,119 m | 0,476 m | 1,91 m | 5,84 m |
| 24 bit, logarytmiczny | 0,0007 m | 0,003 m | 0,007 m | 0,013 m | 0,027 m | 0,047 m |
| **16 bit, near = 1 m** | 15,3 m | 381 m | 1 530 m | 6 100 m | 24 400 m | 74 800 m |
| 16 bit, near = 6 m | 2,54 m | 63,6 m | 254 m | 1 017 m | 4 069 m | 12 465 m |
| **16 bit, near = 12 m** | 1,27 m | 31,8 m | 127 m | 509 m | 2 030 m | 6 230 m |
| 16 bit, logarytmiczny | 0,170 m | 0,851 m | 1,70 m | 3,40 m | 6,81 m | 11,9 m |

**Szacunek „na 10 km ok. 6 m" był trafiony co do drugiego miejsca znaczącego: 5,96 m.**

Na 16-bitowym buforze sytuacja jest o rząd wielkości gorsza, niż sugerowała intuicja:
na 10 km nierozróżnialne są powierzchnie oddalone o 1,5 **kilometra**. Przy takim buforze
żadna manipulacja płaszczyzną bliską nie wystarcza — ratuje wyłącznie rozwiązanie, które
w ogóle nie polega na precyzji bufora (patrz pkt 2.1 i 2.2).

### 1.2 KOREKTA: „migotanie najsilniejsze w dali" — jest odwrotnie

Twierdzenie z diagnozy, że efekt rośnie z odległością, nie wytrzymuje rachunku.
Dla kamery na wysokości `H` patrzącej na taflę w odległości `D` promień widzenia pada na
wodę pod kątem `H/D`, więc różnica głębokości między taflą a dnem wynosi `głębokość * D/H`.
Pasmo miga, gdy ta różnica mieści się w jednym kwancie bufora, czyli dla dna płytszego niż
`dz(D) * H/D`. Szerokość pasma na ziemi to ta wartość podzielona przez nachylenie dna
(zmierzone: **3,8 %**, patrz 1.3). Po przeliczeniu na wysokość na ekranie:

```
piksele ∝ H² / D
```

Czyli pasmo **rośnie z kwadratem wysokości i MALEJE z odległością**. Pomiar (1080p, FOV 60°):

| wysokość | dystans | near = 1 (stan pierwotny) | near = 6 | near = 12 (teraz) |
|---|---|---|---|---|
| 500 m | 5 km | 0,08 px | 0,01 px | 0,01 px |
| 1 000 m | 10 km | 0,16 px | 0,03 px | 0,01 px |
| 3 000 m | 5 km | **2,50 px** | 0,42 px | 0,21 px |
| 3 000 m | 10 km | 1,39 px | 0,23 px | 0,12 px |
| 5 000 m | 5 km | **5,72 px** | 0,95 px | 0,48 px |
| 5 000 m | 10 km | 3,62 px | 0,60 px | 0,30 px |

Wniosek praktyczny: gracz widział migotanie **na przelocie na pułapie nad linią brzegową**,
a nie przy horyzoncie. Pasmo szerokie na 2–6 pikseli, wijące się wzdłuż 228 km brzegu
i przeskakujące co klatkę wraz z ruchem kamery — to jest dokładnie to, co opisał jako
„strasznie migocze". Przy locie na 500 m efekt był podpikselowy i faktycznie go nie było.

### 1.3 Pomiary terenu (skrypt na prawdziwym `terrain.js`, 810 000 próbek)

| wielkość | wartość |
|---|---|
| zakres wysokości | −161,0 .. +1 754,6 m |
| powierzchnia poniżej poziomu morza | 2,6 % mapy ≈ 208 km² |
| akwen płytszy niż 0,5 m | 3 km² (1,6 % akwenu) |
| akwen płytszy niż 6 m | 36 km² (17,3 % akwenu) |
| akwen płytszy niż 24 m | 112 km² (53,8 % akwenu) |
| długość linii brzegowej | ≈ 228 km |
| średnie nachylenie dna przy brzegu | 3,8 % |

Istotne: **cały akwen to szelf o głębokości do 161 m**, w ponad połowie płytszy niż 24 m.
Dno jest więc blisko tafli na dużym obszarze, a nie tylko w wąskim pasku przy plaży.

### 1.4 Drugie, niezdiagnozowane ognisko migotania: nawierzchnie lotnisk

Przy okazji pomiarów wyszło, że `buildAirport()` stawiał **drogę kołowania i jej łączniki
na identycznej wysokości `y = 0.22`**, a te dwie powierzchnie częściowo się pokrywają.
Dwie współpłaszczyznowe powierzchnie migoczą niezależnie od precyzji bufora — od zera metrów.

| para powierzchni | rozstaw | miga powyżej |
|---|---|---|
| PRZED: kołowanie vs łącznik (0.22 / 0.22) | 0,000 m | **40 m** |
| PRZED: płyta vs łącznik (0.24 / 0.22) | 0,02 m | 0,58 km |
| PRZED: trawa vs kołowanie (0.12 / 0.22) | 0,10 m | 1,30 km |
| PO: kołowanie vs płyta (0.16 / 0.22) | 0,06 m | 3,48 km |
| PO: płyta vs łącznik (0.22 / 0.26) | 0,04 m | 2,84 km |
| PO: trawa vs kołowanie (0.08 / 0.16) | 0,08 m | 4,01 km |

Pas startowy **zostawiony na niezmienionym `y = 0.30`** — podniesienie go zatopiłoby koła
w asfalcie, bo fizyka stawia samolot na `terrainHeightMesh()`, nie na tej siatce.

---

## 2. Wybrane rozwiązanie

Naprawa jest **trzywarstwowa**, bo żadna pojedyncza warstwa nie pokrywa wszystkich trybów
kamery i wszystkich możliwych buforów głębokości.

### 2.1 Warstwa 1 (główna): wygaszanie tafli przy brzegu — rozwiązanie strukturalne

W `world.js` powstaje **mapa głębin**: `DataTexture` 321×321 R8 (101 kB), zbudowana
z tej samej tablicy `heights`, którą `buildTerrain()` i tak już liczy — **zero dodatkowych
wywołań `terrainHeight()`**. Shader wody czyta z niej głębokość pod pikselem i robi:

```glsl
diffuseColor.a *= smoothstep( 0.0, 3.5, seaDepth );
```

Tam, gdzie dno dochodzi do tafli, **woda po prostu przestaje istnieć**, zamiast walczyć
z terenem o bufor głębokości. Efekt uboczny jest pożądany: widać piasek przez płyciznę,
czyli plażę, a nie ostrą granicę koloru.

Ile alfy zostaje dokładnie w paśmie z-fightu (near = 12 m):

| wysokość | dystans | dno migające poniżej | alfa tafli w tym miejscu |
|---|---|---|---|
| 1 000 m | 10 km | 0,050 m | **0,06 %** |
| 3 000 m | 10 km | 0,149 m | **0,53 %** |
| 5 000 m | 10 km | 0,249 m | **1,44 %** |
| 5 000 m | 20 km | 0,497 m | 5,47 % |

To jedyna warstwa, która działa **także w trybie KOKPIT** (gdzie płaszczyzny bliskiej
nie wolno podnieść) i **także na 16-bitowym buforze**.

### 2.0 Stan zastany — uwaga o równoległej pracy

W trakcie tych prac inny agent **usunął blokadę dla bufora logarytmicznego**: dołożył
fragmenty `logdepthbuf_*` do `ShaderMaterial` cząsteczek w `vfx.js` (linie ~402–436)
i ustawił `logarithmicDepthBuffer: true` w `main.js`. Rozdział 3.1 opisuje, dlaczego
**w chwili rozpoczęcia tej pracy** ta droga była zamknięta — i co się zmieniło.

Konsekwencja dla warstw opisanych niżej: przy włączonym buforze logarytmicznym
**warstwa 2 jest martwa, a warstwa 3 neutralna**. Obie zostają świadomie, bo komentarz
przy tej fladze w `main.js` wprost dopuszcza przestawienie jej na `!isTouchDevice`
(bufor logarytmiczny wyłącza wczesny test głębokości). W tym scenariuszu wracają do gry.
**Warstwa 1 działa zawsze i niezależnie od czegokolwiek** — i to ona jest właściwą naprawą.

### 2.2 Warstwa 2 (zapasowa): `polygonOffsetUnits = -16`

Materiał wody dostaje `polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -16`.

Jednostka `polygonOffsetUnits` to **najmniejsza rozróżnialna różnica głębokości w buforze**,
czyli dokładnie szerokość pasma z-fightu. Przesunięcie o 16 takich jednostek daje więc
**stały, 16-krotny zapas nad pasmem migotania — na KAŻDYM dystansie, dla KAŻDEJ wartości
`near` i dla KAŻDEJ głębi bufora**, bo obie wielkości skalują się identycznie (jak `z²/near`).
To jedyne narzędzie w zestawie, które jest odporne na 16-bitowy bufor.

`polygonOffsetFactor` celowo **zostawiony na 0**: składnik zależny od nachylenia mnożyłby
się przez nachylenie głębokości ogromnego, oglądanego pod kątem czworokąta tafli i potrafiłby
wypchnąć wodę przed wszystko inne.

Koszt skutku ubocznego — woda „wchodzi" na ląd o tyle samo (np. 2,4 m wzniesienia na 10 km) —
wynosi **zero pikseli**, bo nad lądem `seaDepth = 0`, czyli alfa z warstwy 1 też wynosi zero.

> **Ograniczenie:** przy `logarithmicDepthBuffer: true` shader zapisuje `gl_FragDepth`,
> a to wg specyfikacji **odrzuca przesunięcie wielokąta** — warstwa jest wtedy bezczynna.
> Zostaje jako zabezpieczenie na wypadek wyłączenia tamtej flagi. Nic nie kosztuje.

### 2.3 Warstwa 3 (tania, zapasowa): płaszczyzna bliska zależna od trybu kamery

Poprzednia poprawka podniosła `near` globalnie z 1 m na 6 m, ograniczona najciaśniejszym
trybem. Ale ten limit obowiązuje **tylko w kokpicie**. Pomiary najbliższej widocznej geometrii:

| tryb | co jest najbliżej | dystans | przyjęte `near` |
|---|---|---|---|
| chase | ziemia przy dolnej krawędzi kadru, lądowanie B737 (kamera 14 m n.p. pasa, dolny brzeg kadru 34° pod poziomem: 14 / sin 34°) | **25,0 m** | 12 m |
| orbit | j.w., kamera 15,4 m n.p. gruntu, brzeg kadru 34,7° | **27,1 m** | 12 m |
| menu | orbita 1 900 m, kamera 480 m nad lotniskiem | > 1 800 m | 12 m |
| tower | spód dachu wieży (kamera na y = 65 m, podsufitka na 68,5 m) | **≈ 7,5 m** | 6 m |
| cockpit | poszycie dzioba — `cameraRig` stawia kamerę na `y = 0.55·R`, co **dokładnie pokrywa się z profilem stożka nosa** (B737: 1,045 m vs 1,043 m; A380: 2,255 vs 2,251; An-225: 2,420 vs 2,416); ziemia wchodzi w kadr na 6,2 m | **6,2 m** | 6 m (bez zmian) |

Zysk w trzech głównych trybach: **2× nad stanem poprzednim, 12× nad stanem pierwotnym** —
pod warunkiem, że bufor logarytmiczny jest wyłączony. Przy włączonym `near` nie wpływa
na precyzję w ogóle (three liczy ją jako `log2(1 + w) / log2(far + 1)`), więc dobór jest
wtedy po prostu neutralny. `camera.updateProjectionMatrix()` woła się **tylko przy
faktycznej zmianie trybu**, nie co klatkę.

---

## 3. Odrzucone alternatywy

### 3.1 `logarithmicDepthBuffer` — odrzucone, potem ODBLOKOWANE przez inną zmianę

**Stan w chwili rozpoczęcia tej pracy:** `src/vfx.js` (linia 396) miał własny
`ShaderMaterial` z `depthTest: true` i **bez** fragmentów `logdepthbuf_*`. Przy włączonym
buforze logarytmicznym reszta sceny zapisuje `gl_FragDepth` w skali logarytmicznej,
a taki shader zostaje przy zwykłym `gl_FragCoord.z` — skutek: **dym spod opon i kurz przy
kołowaniu przegrywają test głębokości z terenem i znikają**. `vfx.js` jest poza moim
zakresem, więc tej blokady nie mogłem usunąć sam.

(`skyDome` w `world.js` to też własny `ShaderMaterial` i też **nie ma** tych fragmentów —
ale ma `depthTest: false` i `depthWrite: false`, więc bufor głębokości go w ogóle nie
dotyczy. To zweryfikowane, nie założone.)

**Stan po pracy równoległej:** inny agent dołożył komplet fragmentów `logdepthbuf_*`
do shadera cząsteczek w `vfx.js` i włączył flagę. Droga jest więc otwarta i korzystamy
z niej — rozdzielczość spada do 0,013 m na 20 km niezależnie od `near`.

**Co nadal obowiązuje:** zapis `gl_FragDepth` wyłącza na GPU **wczesny test głębokości**
we wszystkich materiałach. To realny podatek na mobilnym GPU przy terenie liczącym
205 tysięcy trójkątów. Komentarz przy fladze dopuszcza przestawienie jej na
`!isTouchDevice`, gdyby na słabszym telefonie było widać spadek płynności — i **dokładnie
na ten scenariusz** zostają warstwy 2 i 3 oraz, przede wszystkim, warstwa 1, która
nie zależy od bufora w ogóle.

Druga rzecz, której bufor logarytmiczny **nie** naprawia: dwie współpłaszczyznowe
powierzchnie (droga kołowania i łącznik na identycznym `y = 0.22`, patrz 1.4) migoczą
przy każdej precyzji. To trzeba było poprawić geometrycznie i zostało poprawione.

### 3.2 Zmiana kształtu terenu (obniżenie dna / podniesienie plaż) — ODRZUCONE (kontrakt)

`terrain.js` jest źródłem prawdy dla fizyki (`terrainHeightMesh` obsługuje kolizje
w `physics.js`). Każda zmiana geometrii widocznej siatki rozjechałaby świat widziany
ze światem dotykanym — samolot przenikałby przez zbocza albo lewitował.
**Siatka terenu nie została zmieniona ani o jeden wierzchołek.**

### 3.3 `depthTest: false` na wodzie — ODRZUCONE

Woda zamalowałaby góry i teren leżący przed nią.

### 3.4 Zwiększenie gęstości mgły, żeby schować problem — ODRZUCONE

`weather.js` **nadpisuje `scene.fog.density` co klatkę** (`FOG_K / widzialność`), więc stała
z `world.js` jest tylko wartością startową. Przy presecie „Dzień" (widzialność 51 km) gęstość
wraca do 3,39·10⁻⁵ niezależnie od tego, co ustawię. Rozwiązanie oparte na mgle byłoby więc
iluzoryczne.

### 3.5 Prawdziwe cienie (shadow map) — ODRZUCONE, zostaje ulepszona plama

Rachunek: `DirectionalLight.castShadow` wymaga **drugiego przebiegu renderowania** sceny do
mapy głębokości. Terenu nie da się przyciąć do okolic samolotu — to **jeden mesh o 205 000
trójkątów i jednym drawcallu**, więc do mapy cienia trafiłby w całości, nawet gdyby mapa
pokrywała tylko ±600 m wokół samolotu. Do tego dochodzi roślinność (6 pól `InstancedMesh`,
ok. 20 000 instancji) i próbkowanie PCF w każdym fragmencie oświetlonym. Łącznie
**ponad dwukrotność obecnego budżetu geometrii na klatkę**, dla efektu widocznego wyłącznie
poniżej ok. 1 km nad terenem.

Zamiast tego: istniejąca plama cienia dostała **miękką krawędź** — `alphaMap` z tekstury
chmur (ta sama tekstura, już wczytana, **zero dodatkowej pamięci**) zamiast twardego krążka
`CircleGeometry`. Cień prawdziwego samolotu nigdy nie ma ostrej krawędzi, bo słońce ma
średnicę kątową 0,5°. Koszt: jedno pobranie tekstury na piksel plamy. Krycie podniesione
z 0,35 na 0,45, bo miękka krawędź zjada część gęstości.

---

## 4. Co jeszcze poszło do góry

### 4.1 Woda — z płaskiej plamy w powierzchnię

Materiał to **standardowy `MeshPhongMaterial` z dostrzyknięciem kodu przez `onBeforeCompile`**,
a nie własny `ShaderMaterial` — decyzja podyktowana zgodnością z `weather.js` (patrz rozdz. 5).
Phong daje przy okazji odbicie zwierciadlane, którego `MeshLambertMaterial` nie ma, czyli
**błysk słońca na falach za darmo** — światło kierunkowe już w scenie jest.

Geometria tafli to nadal **dwa trójkąty**; wszystko dzieje się per-piksel:

1. **Falowanie** — suma 5 fal kierunkowych (3 w trybie oszczędnym) o długościach
   230 / 97 / 41 / 19 / 8,5 m, z **fizycznie poprawną dyspersją `ω = √(g·k)`**, dzięki czemu
   fale długie płyną wolniej niż krótkie i ruch wygląda jak woda, a nie jak przesuwana tekstura.
   Liczony jest wyłącznie **gradient wysokości** (`A·k·cos(faza)`), bo do normalnej nic więcej
   nie trzeba — koszt to 5 × `cos` + 5 × `dot`.
2. **Wygaszanie detalu z odległością** — drobna fala gaśnie na 800–3 200 m, martwa fala
   na 7,8–26 km. **To jest element anty-migotaniowy, nie kosmetyczny**: fale krótsze niż
   piksel zamieniłyby się w szum, czyli dokładnie w to, co naprawiamy. Razem z nimi
   gaśnie `specularStrength` (do 0,35), żeby błysk nie został jako biały szum.
3. **Fresnel** (przybliżenie Schlicka dla n = 1,33) — pod kątem woda jest lustrem nieba,
   pionowo własną barwą. Barwa nieba brana z `scene.fog.color`, czyli **automatycznie zgodna
   z pogodą**, bez wiedzy `weather.js` o istnieniu shadera.
4. **Płycizny** — barwa akwenu rozjaśniana ku turkusowi proporcjonalnie do `1 - głębokość/18 m`.
5. **Piana** na pasie 0,8–3,2 m głębokości, modulowana falą, żeby nie wyglądała jak
   narysowana cyrklem.

Usunięta została proceduralna tekstura `makeWaterTexture()` (256×256 RGBA, 256 kB) — zastąpiona
przez mapę głębin (321×321 R8, **101 kB**) i obliczenia proceduralne. Bilans pamięci ujemny.

**Tryb oszczędny:** `createWorld(scene, { quality: 'low' })` ustawia `#define WATER_LOW`,
które wycina dwie najdroższe oktawy fali. `main.js` podaje `'low'` dla urządzeń dotykowych.
Drugi argument jest opcjonalny — **`createWorld(scene)` działa jak dotąd**.

### 4.2 Koniec świata — pierścień horyzontu

Mapa ma bok 90 km, kamera widzi 70 km. Przy najlepszej pogodzie (`weather.js`, preset „Dzień",
widzialność 51 km) na dystansie 45 km zostaje **9,7 % kontrastu**, więc krawędź mapy była
realnie widoczna. Pomiar (śledzenie promienia przez prawdziwy `terrainHeightMesh`):

| punkt startowy | odległość do krawędzi | kontrast mgły | krawędź widoczna od wysokości |
|---|---|---|---|
| WAW (0, 0) | 45,0 km | 9,7 % | 5 000 m |
| **ALP (24, −16)** | **21,0 km** | **60,2 %** | **2 000 m** |
| ISL (−20, 19) | 25,0 km | 48,7 % | 2 000 m |

Czyli lecąc z/do Alpenbergu na 2 000 m gracz patrzył na prostą kreskę końca lądu przy
60 % kontrastu — bardzo wyraźną.

Rozwiązanie: `buildHorizonSkirt()` dokłada **pierścień 5 obręczy** wyprowadzonych na zewnątrz
mapy aż do ±135 km. Obręcz 0 ma **dokładnie** wysokości brzegowych wierzchołków siatki terenu
(ta sama tablica `heights`) — zweryfikowane: **331 sprawdzonych par, maksymalna różnica
0,000000 m**. Dziedziczy też nachylenie brzegu, żeby `terrainColor()` nie dał innej barwy
po dwóch stronach szwu, i ma `flatShading: true` jak teren, żeby nie było przeskoku
z fasetek na gradient. Dalsze obręcze opadają do −61 m, więc ląd przechodzi w ocean.

Po zmianie granica pierścienia leży poza zasięgiem mgły i poza płaszczyzną daleką:

| dystans | kontrast |
|---|---|
| 45 km (dawna krawędź) | 9,73 % |
| 55 km | 3,08 % |
| 60 km | 1,59 % — poniżej progu rozróżnialności 2 % |
| 70 km (płaszczyzna daleka) | 0,36 % |

**Krawędzi mapy nie widać już z żadnej wysokości ani z żadnego punktu mapy.**

Tafla wody rozszerzona z 1,6 × do 3,2 × `WORLD_SIZE` (288 km), żeby przykryła cały pierścień.
Poza obrysem mapy shader przyjmuje „głęboko", więc ocean nie znika za granicą mapy głębin.

### 4.3 Drobne, tanie zyski

| zmiana | koszt | efekt |
|---|---|---|
| `dithering: true` na kopule nieba i na wodzie | 1 instrukcja / piksel | znika banding — obręcze pasm na gradiencie nieba to na 8-bitowym wyjściu najlepiej widoczny artefakt całej sceny |
| przyciemnienie kopuły 10 % pod linią horyzontu | 1 `smoothstep` | dolna półkula przestaje być jednolitą płachtą podklejoną pod teren |
| `stencil: false` w rendererze | — | bufor szablonowy nigdzie nie jest używany; bez niego sterownik może wybrać D24 zamiast D24S8 (mniej przepustowości na telefonie) |
| `antialias` wg **gęstości pikseli**, nie wg rodzaju urządzenia | — | dotąd każdy ekran dotykowy miał wygładzanie wyłączone. Ekran o gęstości ≥ 1,75 i tak nadpróbkowuje obraz, ale tablet o gęstości 1,0 nie robi tego wcale — i to właśnie tam pełzanie krawędzi (horyzont, linia brzegowa, maszty) najbardziej razi. Teraz: `!isTouchDevice \|\| pixelRatio < 1.75` |
| rozsunięcie wysokości nawierzchni lotniska | — | patrz 1.4 |

---

## 5. Zgodność z `weather.js` — KRYTYCZNE

`weather.js` co klatkę wykonuje m.in.:

```js
refs.water.material.color.copy( curS.waterColor );   // linia 1095
refs.clouds.material.color.copy( curS.cloudTint );
scene.fog.density = FOG_K * curS.invVis;
refs.skyUniforms.topColor.value.copy( ... );
```

oraz **jednorazowo przy starcie** wyszukuje w scenie obiekty po nazwach `water`, `clouds`,
`skyDome`, `trees` i zapamiętuje `water.material.color.clone()`.

### Co zrobiono, żeby to dalej działało

| wymaganie `weather.js` | stan po zmianie |
|---|---|
| obiekt o nazwie `water` z polem `material` | **zachowane** |
| `water.material.color` jako `THREE.Color` z `.copy()` / `.clone()` | **zachowane** — materiał to nadal zwykły `MeshPhongMaterial`, a nie `ShaderMaterial`. Dlatego właśnie wybrano `onBeforeCompile` zamiast własnego shadera: nie trzeba podrabiać `color` ani `opacity` akcesorami |
| `water.material.opacity` | **zachowane**, nadal ustawiane przez `world.update()` |
| nazwy `clouds`, `skyDome`, `trees` | **nietknięte** |
| uniformy `topColor` / `horizonColor` kopuły nieba | **nietknięte** (doszedł tylko `dithering` i przyciemnienie pod horyzontem) |
| `scene.fog` typu `FogExp2` | **nietknięte** |
| grupy lotnisk po `ap.id` + dzieci `runway`, `lights`, `pillar`, `windsock` | **nietknięte** |

**W `weather.js` nie trzeba zmieniać ani jednej linii.**

Co więcej, nowy shader **czerpie z `weather.js` korzyść**: barwa odbijanego nieba brana jest
z `scene.fog.color`, a barwa płycizn i piany z `water.material.color` — czyli obie podążają
za pogodą same z siebie. Nowy pierścień horyzontu nosi nazwę `horizonSkirt`, której
`weather.js` nie szuka, więc nie koliduje; przykrywa go zwykła mgła.

### Weryfikacja wykonana

Skrypt w Node na **prawdziwym three 0.171** (`createWeather(scene, world)`, przełączenie
wszystkich 8 presetów po 200 klatek `update()` każdy):

```
weather: 8 presetów przełączonych — ostrzeżeń: 0
barwa wody po każdym presecie:
  swit=#37607f  dzien=#2f6f9e  zlota-godzina=#3a5f7a  zmierzch=#24324f
  noc=#0d1a2b   pochmurno=#3a5566  mgla=#6c8390     burza=#24333d
```

**Wyniki identyczne przed i po zmianach.** Zero ostrzeżeń „nie znaleziono obiektu".

---

## 6. Wydajność — pomiar

Skrypt w Node na prawdziwym three 0.171: budowa świata, kontrola kontraktu, 900 klatek
`update()` po 120 klatkach rozgrzewki (pierwsze klatki budują pola rozsiewu roślinności).
Porównanie ze stanem z commita `8bac8f8` (przed jakąkolwiek naprawą migotania).

| miara | PRZED | PO | zmiana |
|---|---|---|---|
| `createWorld(scene)` | 135,1 ms | 139,8 ms | +4,7 ms (jednorazowo) |
| drawcalle | 70 | 71 | **+1** (pierścień horyzontu) |
| trójkąty | 333 136 | 343 376 | **+10 240 (+3,1 %)** |
| tekstury materiałów | 6 | 5 | −1 (zniknęła tekstura wody) |
| `update()` | 0,0308 ms/klatkę | 0,0310 ms/klatkę | **+0,7 %** (w granicach szumu) |

Budżet klatki przy 60 fps to 16,7 ms — `world.update()` zajmuje **0,19 % tego budżetu**.

Koszt po stronie GPU (niemierzalny w Node, szacunek):
- **+10 240 trójkątów** pierścienia (+3,1 % geometrii), 1 drawcall, materiał Lambert;
- **woda: Lambert → Phong + ~40 instrukcji ALU na piksel** (5 × `cos`, 1 × `texture2D`,
  1 × `pow`, kilka `smoothstep`). Tafla jest przy tym **nadal dwoma trójkątami** — nie doszedł
  ani jeden wierzchołek, ani jeden drawcall, ani jedno odbicie w czasie rzeczywistym.
  Na urządzeniach dotykowych `WATER_LOW` zdejmuje z tego 2 z 5 funkcji `cos`;
- **−1 pobranie tekstury** na piksel wody (usunięta tekstura kolorowa, doszła jednokanałowa
  mapa głębin — netto bez zmian co do liczby pobrań, 155 kB mniej pamięci);
- `stencil: false` zdejmuje 8 bitów z każdego piksela bufora głębokości.

---

## 7. Weryfikacja — co zostało sprawdzone i czym

| test | wynik |
|---|---|
| `node --check src/world.js`, `node --check src/main.js` | OK |
| `npx vite build` | OK, 697,24 kB / gzip 195,33 kB |
| kontrakt `createWorld`: `setDestination` / `update` / `dispose` / `sunLight` | OK |
| nazwy `water`, `clouds`, `skyDome`, `trees`, `terrain`, `aircraftShadow` | OK |
| grupy lotnisk po `ap.id` + `runway` / `lights` / `pillar` / `windsock` | OK (3 lotniska) |
| uniformy `topColor` / `horizonColor` jako `THREE.Color` | OK |
| `water.material.color.copy()` / `.clone()` (sonda #123456) | OK |
| 900 klatek `update()` bez wyjątku | OK |
| `createWeather` + 8 presetów × 200 klatek | OK, 0 ostrzeżeń |
| `world.dispose()` (w tym mapa głębin z uniformu) | OK |

Osobny zestaw testów **samego shadera** — bo nietrafiony `String.replace()`
w `onBeforeCompile` **nie rzuca błędu, tylko po cichu nic nie robi**:

| test | wynik |
|---|---|
| wszystkie 6 markerów (`<common>` ×2, `<begin_vertex>`, `<specularmap_fragment>`, `<normal_fragment_maps>`, `<opaque_fragment>`) istnieje w shaderze Phonga three 0.171 | OK |
| 11 fragmentów wstrzykniętego kodu obecnych w wyniku | OK |
| 8 uniformów podpiętych do `shader.uniforms` | OK |
| `world.update()` rusza **tę samą referencję** `uTime` | OK (0 → 42) |
| kolejność: deklaracja `waterNormal` < użycie < Fresnel; modyfikacje `diffuseColor` i `specularStrength` **przed** `<lights_phong_fragment>` | OK |
| nawiasy po rozwinięciu wszystkich `#include` | vert `{}=37/37`, `()=248/248`; frag `{}=94/94`, `()=652/652` |
| nierozwinięte `#include` | 0 |
| **GLSL w czystym ASCII** | OK (4 shadery) |
| **brak odwróconego `smoothstep(a, b, x)` z `a ≥ b`** | OK |
| `#define WATER_LOW` w trybie oszczędnym | OK |
| mapa głębin: 321×321, `unpackAlignment = 1`, 101 kB, 2,62 % pikseli z wodą | OK (zgodne z 2,6 % powierzchni mapy poniżej poziomu morza) |
| szew pierścienia horyzontu vs brzeg siatki terenu | **max różnica 0,000000 m** na 331 parach |

Dwa z tych testów złapały **prawdziwe błędy**, które powstały w trakcie pracy:
1. `smoothstep(3.2, 0.8, seaDepth)` — argumenty odwrotnie. Wg specyfikacji GLSL wynik dla
   `edge0 ≥ edge1` jest **nieokreślony**: na desktopie działa, na części sterowników
   mobilnych nie. Poprawione na `1.0 - smoothstep(0.8, 3.2, seaDepth)`.
2. **Polskie znaki w komentarzach GLSL.** GLSL ES 1.00 ogranicza zbiór znaków źródła
   i część sterowników odrzuca taki shader *w całości* — woda i niebo byłyby czarne.
   Komentarze w GLSL przepisane na ASCII, opisy przeniesione do komentarzy JS obok.
   W `world.js` nad `buildSky()` stoi ostrzeżenie dla kolejnych edytujących.

---

## 8. Co ma zrobić integrator

1. **Nic w `weather.js`, `vfx.js`, `terrain.js`, `physics.js`.** Kontrakty nietknięte,
   zmiany wstecznie zgodne.

2. **`logarithmicDepthBuffer` jest włączony** (zmiana równoległa). Gdyby na słabszym
   telefonie spadła płynność, wolno przestawić go na `!isTouchDevice` — migotanie wody
   **nie wróci**, bo ratuje ją wygaszanie tafli z mapy głębin (warstwa 1), a dodatkowo
   odżyją wtedy warstwy 2 i 3. Natomiast **każdy nowy `ShaderMaterial` z `depthTest: true`
   musi dostać komplet fragmentów `logdepthbuf_pars_vertex` / `_vertex` / `_pars_fragment` /
   `_fragment`**, inaczej zniknie z kadru (tak było z cząsteczkami w `vfx.js`).
   Kopuła nieba w `world.js` ich nie ma i mieć nie musi — ma `depthTest: false`.

3. **Edytując GLSL w `world.js`** trzymać się dwóch zasad (ostrzeżenie stoi w kodzie
   nad `buildSky()`): tylko ASCII oraz `smoothstep(a, b, x)` wyłącznie przy `a < b`.

4. **Nie podnosić pasa startowego** powyżej `y = 0.30` w `buildAirport()` — fizyka stawia
   samolot na `terrainHeightMesh()`, więc koła zatonęłyby w asfalcie o tę różnicę.

5. **Dodając nowy tryb kamery** do `cameraRig.js` dopisać dla niego wpis w `NEAR_BY_MODE`
   w `main.js`, jeśli kamera może znaleźć się bliżej niż 12 m od widocznej geometrii.
   Brak wpisu oznacza `NEAR_DEFAULT = 12 m`.

6. **Dodając nowy samolot** do `aircraft.js` sprawdzić, czy kamera kokpitu nadal leży na
   poszyciu dzioba — zależność `y = 0.55·R` ≈ promień stożka nosa w punkcie
   `z = -L/2 + 0.45·noseLen` trzyma się dla wszystkich trzech obecnych maszyn
   (zgodność w granicach 4 mm) i to ona pozwala utrzymać `near = 6 m` w tym trybie.

7. Skrypty weryfikacyjne były jednorazowe i zostały posprzątane. Gdyby trzeba było
   je odtworzyć, wszystkie opierają się na atrapie `document.createElement('canvas')`
   (tylko kontekst 2D z pustymi metodami) — `world.js` i `weather.js` uruchamiają się
   wtedy w Node na prawdziwym three bez żadnych zmian w kodzie gry.
