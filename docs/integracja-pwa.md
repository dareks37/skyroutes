# Integracja PWA — Sky Routes

Dzięki tej warstwie gra instaluje się na telefonie jak zwykła aplikacja (własna ikona na
ekranie głównym, brak paska przeglądarki) i działa bez internetu.

Pliki dołożone przez tę zmianę — **żaden istniejący plik nie został ruszony**:

| Plik | Rola |
| --- | --- |
| `public/manifest.webmanifest` | metryczka aplikacji: nazwa, ikony, kolory, orientacja |
| `public/sw.js` | service worker — tryb offline i kontrolowane aktualizacje |
| `public/icons/*` | ikony 192 / 512 / maskable 512 / apple 180 + wersja SVG |
| `src/pwa.js` | moduł `createPwa()` — API dla `main.js` |
| `docs/integracja-pwa.md` | ten dokument |

Katalog `public/` Vite kopiuje do `dist/` **bez zmiany nazw**, więc po zbudowaniu gry
manifest leży pod `/manifest.webmanifest`, a service worker pod `/sw.js` — czyli w katalogu
głównym, co jest warunkiem działania zasięgu (`scope`) `/`.

---

## 1. Co wkleić do `index.html`

W `<head>` **jest już**: `charset`, `viewport` z `viewport-fit=cover`, `theme-color`,
`<title>` i `<link rel="stylesheet">` — tych linii **nie powielaj**.

Brakuje odnośnika do manifestu, ikon i metatagów iOS. Wklej poniższy blok w `<head>`,
zaraz **pod** istniejącą linią `<meta name="theme-color" content="#0a1626" />`:

```html
  <!-- ============ PWA ============ -->
  <link rel="manifest" href="/manifest.webmanifest" />

  <!-- ikony: SVG dla przeglądarek, PNG jako zapas, osobny wpis dla iOS -->
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon-180.png" />

  <!-- iOS czyta wyłącznie te metatagi, manifest w tych sprawach ignoruje -->
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Sky Routes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="mobile-web-app-capable" content="yes" />
```

> **Opcjonalnie, dla spójności kolorów:** istniejący `theme-color` ma wartość `#0a1626`,
> a manifest `#07101d` (czyli `--bg` z `style.css`). Nic się nie psuje, ale jeśli chcesz
> jeden kolor wszędzie, zmień w istniejącej linii `#0a1626` → `#07101d`.
> **Nie dodawaj drugiego tagu `theme-color`.**

---

## 2. Co dopisać w `src/main.js`

### 2.1. Import i utworzenie modułu

Przy pozostałych importach (sekcja na górze pliku):

```js
import { createPwa } from './pwa.js';
```

W sekcji **„2. MODUŁY GRY"**, pod linią `const hud = createHUD();` (snippet korzysta
z `hud.message`, więc musi stać po niej):

```js
const pwa = createPwa();
pwa.register();              // w trybie dev pomijane automatycznie
pwa.installPromptUi();       // dyskretny baner „Dodaj do ekranu głównego"

// Nowa wersja gry czeka — podmieniamy ją dopiero poza lotem.
let aktualizacjaCzeka = false;
pwa.onUpdateAvailable(() => {
  aktualizacjaCzeka = true;
  if (gameState === 'menu') pwa.applyUpdate();   // w menu można od razu
  else hud.message('NOWA WERSJA GRY — zadziała po powrocie do menu', 'info', 3500);
});
```

`createPwa()` musi powstać **przed** `createUI(...)` tylko wtedy, gdy chcesz wołać
`pwa.*` wewnątrz `startFlight` — a tak właśnie jest, bo JavaScript wykonuje te linie
zanim gracz cokolwiek kliknie. W praktyce wystarczy, że blok stoi w sekcji 2.

### 2.2. Start lotu — pełny ekran, orientacja, blokada wygaszania

`startFlight()` jest wywoływane z `ui.js` **w reakcji na kliknięcie** przycisku
„ROZPOCZNIJ LOT" (oraz „Powtórz lot"), a więc w obrębie gestu gracza — to jedyny moment,
w którym przeglądarka pozwoli wejść w pełny ekran. W `startFlight()`, w sekcji
`/* --- świat, kamera, sterowanie --- */`, zaraz po `input.setThrottle(0);`:

```js
  /* --- tryb „aplikacji": pełny ekran, poziom, ekran nie gaśnie --- */
  pwa.enterFullscreen();   // + próba screen.orientation.lock('landscape')
  pwa.keepAwake(true);     // Wake Lock — telefon nie zaśnie w trakcie przelotu
```

Bez `await` — obie funkcje same łapią wyjątki i nigdy nie wywracają startu lotu.

### 2.3. Powrót do menu — zwolnienie blokady i ewentualna aktualizacja

W `showMenuScreen()`, obok `input.setEnabled(false);`:

```js
  pwa.keepAwake(false);                        // bateria może odetchnąć
  if (aktualizacjaCzeka) pwa.applyUpdate();    // bezpieczny moment na podmianę wersji
```

Pełny ekran celowo zostaje — wyjście z niego w menu tylko mrugałoby układem.
Gdyby jednak był potrzebny: `pwa.exitFullscreen()`.

### 2.4. Wibracja przy przyziemieniu

W `handleTouchdown()` jest już policzona twardość lądowania na potrzeby wstrząsu kamery.
Tuż **pod** linią `rig.shake(...)` dopisz:

```js
  // ten sam współczynnik co wstrząs kamery: 0 = muśnięcie, 1 = na granicy podwozia
  pwa.haptics.touchdown(clamp(vs / Math.max(1, perf.maxLandingVs), 0, 1));
```

Dodatkowe (opcjonalne) momenty:

```js
// finishWithCrash() — długi, nieprzyjemny wstrząs przy katastrofie
pwa.vibrate([90, 60, 160, 60, 240]);

// hintRepeat() — ostrzeżenia (przeciągnięcie, schowane podwozie) już są odmierzane
// co HINT_COOLDOWN sekund, więc wystarczy jedna linia na początku funkcji:
if (type === 'bad') pwa.haptics.warning();

// ui.js / input.js — potwierdzenie dotknięcia przycisku na telefonie:
pwa.haptics.click();
```

Na iOS `navigator.vibrate` nie istnieje — wywołania są wtedy puste i nie rzucają błędu.

---

## 3. API `src/pwa.js` w skrócie

```js
const pwa = createPwa();                 // opcje: { swUrl, scope, ukryjBanerDni }

await pwa.register();                    // tylko HTTPS/localhost i tylko poza trybem dev
pwa.onUpdateAvailable(cb);               // zwraca funkcję odpinającą nasłuch
pwa.updateReady;                         // czy nowa wersja czeka
pwa.applyUpdate();                       // podmiana + przeładowanie strony
await pwa.checkForUpdate();              // ręczne odpytanie serwera

pwa.canInstall;                          // czy jest przechwycony beforeinstallprompt
await pwa.promptInstall();               // systemowe okno instalacji → true/false
pwa.onInstallAvailable(cb);
pwa.isStandalone;                        // czy gra działa już jako aplikacja
pwa.isIOS;

await pwa.enterFullscreen(element?);     // + lock('landscape'), wymaga gestu gracza
await pwa.lockLandscape();
pwa.exitFullscreen();
pwa.isFullscreen;

await pwa.keepAwake(true | false);       // Wake Lock, sam wraca po powrocie do zakładki
pwa.isAwake;

pwa.vibrate(wzorzec);                    // liczba ms albo tablica
pwa.haptics.touchdown(twardosc);         // 0..1
pwa.haptics.warning();
pwa.haptics.click();

const baner = pwa.installPromptUi(kontener?);   // domyślnie document.body
baner.destroy();
```

Każda metoda zwraca `false` zamiast rzucać wyjątkiem, gdy przeglądarka danego API nie zna.
Baner buduje się w JS (`document.createElement`) i wstrzykuje własny `<style id="pwa-style">`
z klasami o prefiksie `pwa-`, więc nie dotyka `style.css` i nie koliduje z HUD-em.
Pokazuje się sam, gdy instalacja jest możliwa, a po zamknięciu milczy przez 14 dni
(`localStorage`, klucz `skyroutes.pwa.banerOdrzucony`).

---

## 4. Jak działa cache (i dlaczego tak)

| Rodzaj zapytania | Strategia |
| --- | --- |
| nawigacja (wejście na stronę) | **network-first** → świeży HTML, gdy jest sieć; kopia z cache, gdy jej nie ma |
| `script`, `style`, `image`, `font`, moduły ES | **cache-first + odświeżanie w tle** → gra startuje natychmiast |
| wszystko spoza domeny, nie-GET, zapytania z `Range` | nietykane |

**Precache obejmuje wyłącznie adresy stałe:** `/`, `/index.html`, `/manifest.webmanifest`
i ikony. Nie da się tam wpisać paczek Vite, bo ich nazwy zawierają hash budowania
(`assets/index-CeB15sko.js`) i zmieniają się przy każdej zmianie kodu. Te pliki wpadają do
cache przy pierwszym uruchomieniu gry — po jednym pełnym wejściu online gra działa offline.

Konsekwencja praktyczna: **pierwsze** uruchomienie musi odbyć się z internetem.

### Wydawanie nowej wersji

1. `npm run build` — Vite nadaje nowe hashe plikom, więc service worker pobierze je sam.
2. Jeśli zmieniasz **`public/sw.js`**, podbij w nim ręcznie `CACHE_VERSION` (`'v1'` → `'v2'`).
   Przy aktywacji wszystkie cache `sky-routes-*` o innej nazwie są kasowane.

### Dlaczego aktualizacja nie dzieje się sama

`sw.js` **nie woła** `skipWaiting()` w trakcie instalacji. Nowa wersja czeka w stanie
*waiting* do chwili, gdy aplikacja wyśle wiadomość `{ type: 'SKIP_WAITING' }` — robi to
`pwa.applyUpdate()`. Dzięki temu podmiana kodu i przeładowanie strony nie urwą trwającego
lotu w połowie podejścia do lądowania. `clients.claim()` również odpala się dopiero po tej
wiadomości.

---

## 5. Instalacja na telefonie

### Android (Chrome / Edge / Samsung Internet)

Po kilku sekundach od wejścia pokazuje się baner „Dodaj do ekranu głównego" →
przycisk **DODAJ** → potwierdzenie systemowego okna. Alternatywnie: menu ⋮ →
*Zainstaluj aplikację* / *Dodaj do ekranu głównego*.

### iPhone / iPad (Safari)

Safari nie udostępnia automatycznej instalacji — trzeba ręcznie:

1. Otwórz grę **w Safari** (Chrome ani Firefox na iOS tego nie potrafią).
2. Stuknij ikonę **Udostępnij** (kwadrat ze strzałką w górę, na dole ekranu).
3. Przewiń listę i wybierz **„Do ekranu głównego"** (*Add to Home Screen*).
4. Zatwierdź nazwę („Sky Routes”) przyciskiem **Dodaj**.
5. Uruchamiaj grę już z ikony na ekranie głównym — wtedy startuje bez paska Safari
   i korzysta z trybu offline.

Baner w grze wyświetla na iOS dokładnie tę instrukcję, bez przycisku instalacji.

---

## 6. Ograniczenia, o których trzeba wiedzieć

### Service worker

- Działa **wyłącznie na HTTPS albo na `localhost`**. Otwarcie `http://192.168.x.x:5173`
  na telefonie **nie** zarejestruje service workera i nie da trybu offline —
  potrzebny jest tunel HTTPS (np. `cloudflared`, `ngrok`) lub hosting z certyfikatem.
- W trybie `npm run dev` rejestracja jest celowo pomijana (`import.meta.env.DEV`),
  bo cache zasłaniałby zmiany w kodzie. Do testów: `npm run build && npm run preview`
  i wejście przez `http://localhost:4173`.
- Jeśli kiedyś zajdzie potrzeba wyłączenia PWA u gracza: *DevTools → Application →
  Service Workers → Unregister* plus wyczyszczenie *Cache Storage*.

### iOS / Safari

- **Brak `beforeinstallprompt`** — instalacja tylko ręcznie (punkt 5). `pwa.canInstall`
  jest tam zawsze `false`.
- **`display: "fullscreen"` jest ignorowane** — iOS zawsze uruchamia aplikację w trybie
  *standalone* (bez paska, ale ze statusem u góry). Dlatego w manifeście jest
  `display_override: ["fullscreen", "standalone"]`, a w HTML
  `apple-mobile-web-app-status-bar-style: black-translucent` + istniejące już
  `viewport-fit=cover`; `style.css` używa `env(safe-area-inset-*)`, więc HUD nie wejdzie
  pod „notch".
- **`orientation: "landscape"` i `screen.orientation.lock()` nie działają** — gracz musi
  sam obrócić telefon i mieć odblokowaną autorotację. `pwa.lockLandscape()` zwraca `false`.
- **Fullscreen API niedostępne na iPhonie** — `pwa.enterFullscreen()` zwróci `false`.
  Po instalacji na ekranie głównym nie ma to znaczenia, bo paska przeglądarki i tak nie ma.
- **Brak Vibration API** — wszystkie `pwa.haptics.*` są na iOS ciche.
- **Wake Lock** działa dopiero od iOS 16.4; wcześniej `keepAwake()` zwraca `false`.
- Limit danych offline to ok. 50 MB, a system potrafi skasować cache po kilku tygodniach
  nieużywania aplikacji — wtedy gra po prostu pobierze się ponownie przy wejściu online.
- Aplikacja uruchomiona z ekranu głównego ma **osobny magazyn** niż Safari: `localStorage`
  (np. zapamiętane odrzucenie banera) nie jest współdzielony.

### Android

- Blokada orientacji działa tylko w trybie pełnoekranowym — stąd kolejność w
  `enterFullscreen()`: najpierw pełny ekran, potem `lock('landscape')`.
- Wejście w pełny ekran wymaga gestu gracza, dlatego wywołanie siedzi w `startFlight()`,
  a nie przy starcie modułu.
