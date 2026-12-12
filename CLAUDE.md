# Sky Routes — symulator lotu 3D

Gra w przeglądarce (Three.js + Vite), działa na komputerze i telefonie, instaluje się
jako aplikacja i chodzi offline. Lot nad fragmentem Polski w skali odległości 1:3.
Publikacja: `https://dareks37.github.io/skyroutes/` — automatycznie po każdym pushu do `main`.

Teksty widoczne dla gracza i komentarze w kodzie: **po polsku**.

## Układ współrzędnych i jednostki

- `+X` = wschód, `-Z` = północ, `+Y` = w górę. Wszystko w **metrach**.
- Kurs w stopniach: `0` = północ, `90` = wschód. Wektor kierunku: `(sin h, 0, -cos h)`.
- Prędkość w **m/s**, kąty w **radianach**. Na HUD przeliczane: węzły `×1,94384`,
  stopy `×3,28084`, ft/min `×196,85`, mile morskie `÷1852`.
- Kursy pasów to kursy **rzeczywiste** (true), a oznaczenia pasów są **magnetyczne** —
  to nie jest sprzeczność, tylko powód istnienia `KNOWN_RUNWAYS` w `airports.js`.
- Skala 1:3 dotyczy **wyłącznie odległości między lotniskami**. Same lotniska, budynki
  i samoloty mają rozmiar 1:1.

## Moduły

| Plik | Odpowiada za |
|---|---|
| `main.js` | pętla gry, maszyna stanów, wpięcie wszystkich modułów |
| `physics.js` | model lotu, kolizje w 8 punktach, spoilery, rewers |
| `aircraft.js` | specyfikacje i modele 3D trzech samolotów |
| `airports.js` | dane 7 lotnisk i 10 pasów (AIP Polska) |
| `terrain.js` | wysokość terenu, projekcja geograficzna, kolory |
| `world.js` | teren, niebo, woda, lotniska, drogi kołowania, roślinność |
| `urban.js` | miasta, wsie, drogi, światła nocą |
| `weather.js` | 8 presetów pogody i pór dnia, wiatr |
| `vfx.js` | wiry, smugi, dym, reflektory, stroboskopy |
| `audio.js` | dźwięk syntezowany w całości (zero plików) |
| `approach.js` | ILS, PAPI, bramki ścieżki |
| `instruments.js` | sztuczny horyzont, busola z kursem podejścia |
| `hud.js`, `ui.js`, `cheatsheet.js` | interfejs |
| `input.js`, `cameraRig.js` | sterowanie i kamery |
| `pwa.js` | instalacja na telefonie, tryb offline |

Każdy moduł jest wpinany w `main.js` przez `createSafe()` — wyjątek przy tworzeniu
podstawia atrapę, więc jeden wadliwy moduł nie zabija gry.

## Niezmienniki — złamanie któregokolwiek psuje grę

1. **Pasy startowe muszą być idealnie płaskie.** `physics.js` traktuje nachylenie
   powyżej 6° jako zbocze i zgłasza katastrofę. Po każdej zmianie w `terrain.js`
   lub `airports.js` sprawdź odchyłkę i nachylenie na osi każdego pasa — wymagane
   `0,000 m` i `0,000°`.
2. **Fizyka i grafika liczą ten sam teren.** `physics.js` używa `terrainHeightMesh`,
   czyli wysokości renderowanego trójkąta, a nie gładkiej `terrainHeight`. Rozjazd
   sięgał 21 m i objawiał się skrzydłem tonącym w zboczu. Wszystko, co stoi na ziemi
   (drzewa, budynki, cienie), też ma używać wersji `Mesh`.
3. **`TERRAIN_SEGMENTS` ma jedno źródło.** `world.js` importuje je z `terrain.js`.
   Rozdzielenie tych wartości natychmiast rozjeżdża fizykę z obrazem.
4. **Znak kąta przechyłu: dodatni = w prawo.** Getter `bank` ma minus, bo surowe
   `atan2` zwraca odwrotnie. Bez tego skoordynowany zakręt skręca w złą stronę,
   a automatyczne prostowanie **pogłębia** przechył (zmierzone: 17° → 107° w 5 s).
5. **Kontrakt sterowania.** `input.js` gwarantuje, że oś jest albo dokładnie `0`,
   albo co najmniej `CONTROL_DEADZONE`. `physics.js` na tym polega.
6. **Nazwy obiektów w scenie.** `weather.js` szuka po nazwie: `trees`, `clouds`,
   `water`, `skyDome` oraz grup lotnisk nazwanych `ap.id`. Nie zmieniać.

## Budżet wydajności

Gra celuje w telefony. Obowiązujące limity:

- cała zabudowa Polski (`urban.js`): **4 drawcalle**
- pojedyncze lotnisko: ok. **14** drawcalli
- nowa funkcja nie może dołożyć więcej niż **6** drawcalli na lotnisko
- `terrainHeight` jest wołane kilkanaście razy na krok fizyki — trzymać poniżej **2000 ns**

Wszystko powtarzalne idzie w `InstancedMesh` wspólny dla całej mapy, nie per lotnisko.
Zero alokacji i zero `Math.random()` w pętli klatek — świat ma wyglądać tak samo po restarcie.

## Pułapki, w które już wpadliśmy

- **Pola kafelkowe.** Kafel wypełnia się raz. Jeśli zapiszesz w nim gęstość zależną
  od odległości od krawędzi pola, zawartość zostanie z wartością sprzed dryfu i obiekty
  znikną. Zawartość kafla ma zależeć **wyłącznie** od jego współrzędnych.
- **Własne shadery a logarytmiczny bufor głębokości.** `ShaderMaterial` bez fragmentów
  `logdepthbuf_*` przegrywa test głębokości i znika. Patrz shader cząsteczek w `vfx.js`.
- **Polskie znaki w kodzie GLSL.** Część sterowników mobilnych odrzuca cały program.
  Komentarze w shaderach po angielsku albo bez ogonków.
- **Decyzje zależne od warunków spoza naszej kontroli.** Układ interfejsu opieraj na
  `pointer: coarse`, nie na wysokości okna. Instalacji PWA nie uzależniaj od tego, czy
  przeglądarka sama ją zaproponuje — Chrome milczy, gdy uzna aplikację za zainstalowaną.

## Praca z agentami

Sprawdzone empirycznie na tym projekcie: **agent z jednym plikiem i jednym skryptem
weryfikacyjnym kończy w minuty; agent z dwoma plikami i sześcioma zestawami testów
nie kończy wcale.** Trzy zawieszenia jednego dnia miały tę samą przyczynę — za szeroki zakres.

Zasady zlecania:

- jeden plik na agenta, jawnie wymieniony zakaz dotykania reszty,
- jeśli dwóch agentów pracuje równolegle, ustal kontrakt danych **przed** startem,
- wymagaj dowodu liczbowego, nie opisu („zmierz i podaj", nie „sprawdź"),
- zabroń `git commit`, `git push` i uruchamiania serwera dev — integracja należy do nadzorcy,
- skrypty pomocnicze w katalogu scratchpad, nie w repozytorium.

**Monitorowanie:** znacznik czasu pliku agenta **kłamie** — stoi w miejscu, gdy agent
czeka na długie narzędzie. Jedyny wiarygodny sygnał to zmiany w plikach projektu.

**Weryfikacja cudzej pracy się opłaca.** W obie strony: agenci znaleźli w kodzie nadzorcy
odwrócony kurs na ziemi, przedwczesne oderwanie i przechylony pas; nadzorca znalazł
u agentów konflikt mgły między modułami, obcinanie pasa przy podejściu i zbyt rzadką
siatkę terenu. Żadna strona nie wystarczy sama.

## Czego oczekuje właściciel projektu

Wymagania postawione wprost, w kolejności, w jakiej padły:

- **Gra ma być 3D, nie 2D.** Mapa nie ma być płaska — mają być góry, woda, drzewa.
- **Ma działać na komputerze i na telefonie.** Telefon nie jest dodatkiem: każda nowa
  funkcja musi być obsługiwalna palcem. Jeśli coś dostaje klawisz, **w tym samym
  commicie dostaje przycisk dotykowy** — ta pomyłka zdarzyła się już dwa razy
  (pauza, przyspieszenie czasu) i za każdym razem wracała jako zgłoszenie.
- **Realizm tam, gdzie go widać.** Prawdziwe lotniska z danych AIP, prawdziwe kursy
  pasów, prawdziwa liczba pasów, zabudowa i drogi kołowania. Fikcja tylko tam,
  gdzie realizm byłby nudny (skala odległości 1:3, przyspieszony rozbieg).
- **Pracę wykonują subagenci, nadzorca sprawdza.** Nie pisz wszystkiego sam.
  Zasady zlecania niżej — zakres jednego pliku, dowód liczbowy, zakaz commitowania.
- **Nie blokuj ekranu właściciela.** Agenci idą w tle, tura wraca od razu z meldunkiem.
- **Wydania po tagach**, nie po godzinach budowania.

## Co jest do zrobienia

Nic z tego nie jest zaczęte. Kolejność to propozycja, nie zobowiązanie —
właściciel wybiera.

**Rozgrywka**
- paliwo i ładunek wpływające na osiągi (An-225 z pełnym ładunkiem nie wzbije się
  z krótkiego pasa), zapisywane statystyki, oceny lądowań, ranking
- ATC: tekstowe komunikaty wieży i ruch innych samolotów w powietrzu i na płycie
- awarie: pożar silnika, zablokowane podwozie, zderzenie z ptakami
- misje z ocenami: boczny wiatr, podejście we mgle do minimów, lot na jednym silniku

**Zawartość**
- więcej samolotów — architektura jest na to gotowa, maszyna to jeden wpis
  z wymiarami i osiągami, model buduje się sam z brył. Kandydaci: Cessna 172
  (inna liga — wolna, ląduje na trawie), myśliwiec, Boeing 747, DC-3
- Łódź (dołoży 16 km do mapy na południe) i Szczecin (+45 km na zachód,
  wymaga powiększenia świata)

**Technika**
- paczka to jeden chunk ~750 kB; podział na kawałki skróciłby pierwsze wejście
- `CACHE_VERSION` w `public/sw.js` podbija się ręcznie — łatwo zapomnieć

## Wydawanie wersji — procedura obowiązkowa

**`vite build` NIE JEST TESTEM.** Sprawdza składnię, nie wykonuje kodu. Brakujące pole
obiektu, literówka w nazwie właściwości czy niezainicjowana mapa przechodzą przez build
bez słowa i wywracają grę dopiero przy uruchomieniu.

Tak powstało wydanie **v1.0.0**: `shared.runwayMats` było używane w dwóch miejscach
i nigdzie nie tworzone. `createWorld` rzucał wyjątkiem przy budowie pierwszego lotniska,
menu zostawało puste — zero samolotów, zero lotnisk, zero pogody. Na każdym urządzeniu.
Build przeszedł, wdrożenie przeszło, plik zwracał HTTP 200, w kodzie były wszystkie
napisy — a gra nie startowała.

Serwer deweloperski też nie wystarczy: działał, bo w katalogu leżały niezacommitowane
zmiany innego agenta, które przypadkiem tworzyły to brakujące pole. **Testowane było
co innego niż wypuszczone.**

Przed każdym `git tag`:

1. `git status` — katalog **musi** być czysty. Jeśli nie jest, odłóż zmiany i zbuduj
   dokładnie ten kod, który trafi do wydania.
2. Zbuduj z tą samą ścieżką bazową co produkcja:
   `PUBLIC_BASE=/skyroutes/ npx vite build`
3. Postaw wynik **pod podkatalogiem** (GitHub Pages serwuje z `/skyroutes/`, nie z korzenia)
   i otwórz w przeglądarce.
4. Sprawdź dwie rzeczy, których nie widać w logach budowania:
   - **menu się wypełnia** — są samoloty, lotniska i warianty pogody,
   - **konsola jest czysta** i lot startuje po kliknięciu.
5. Dopiero wtedy taguj i wypychaj.

Po wdrożeniu sprawdź wersję **na żywej stronie**, nie na własnej kopii — i pamiętaj,
że sieć dostarczania treści GitHuba potrzebuje do minuty, a zapisana kopia w przeglądarce
potrafi serwować starą wersję mimo odświeżenia.

Pobranie pliku i obecność ciągów znakowych w kodzie **nie są dowodem**, że gra działa.

## Komendy

```bash
npm run dev          # serwer deweloperski
npx vite build       # build produkcyjny — sprawdza składnię, NIE wykonuje kodu
git push             # uruchamia publikację na GitHub Pages
git push --follow-tags   # wypycha też tagi, czyli numer wydania widoczny w grze
```

Dane źródłowe lotnisk i raport z researchu: `docs/lotniska-polska-raport.md`.
Dokumentacja integracji poszczególnych modułów: `docs/integracja-*.md`.
