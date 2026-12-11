# Wdrożenie Sky Routes — GitHub Pages i instalacja na telefonie

Instrukcja krok po kroku dla kogoś, kto robi to pierwszy raz.
Efekt końcowy: po każdym `git push` do gałęzi `main` gra sama buduje się
i publikuje pod adresem **https://dareks37.github.io/skyroutes/**, a na
telefonie można ją zainstalować jak zwykłą aplikację i grać bez internetu.

---

## Spis treści

1. [Ustawienie repozytorium jako publiczne](#1-ustawienie-repozytorium-jako-publiczne)
2. [Włączenie GitHub Pages — krok KONIECZNY](#2-włączenie-github-pages--krok-konieczny)
3. [Co się dzieje po pushu i gdzie to widać](#3-co-się-dzieje-po-pushu-i-gdzie-to-widać)
4. [Adres gry i czas pierwszego wdrożenia](#4-adres-gry-i-czas-pierwszego-wdrożenia)
5. [Instalacja na telefonie i test offline](#5-instalacja-na-telefonie-i-test-offline)
6. [Wymuszenie aktualizacji na telefonie](#6-wymuszenie-aktualizacji-na-telefonie)
7. [Alternatywa bez gita — Netlify Drop](#7-alternatywa-bez-gita--netlify-drop)
8. [Co zrobić, gdy nie działa](#8-co-zrobić-gdy-nie-działa)
9. [Jak to jest zrobione od środka](#9-jak-to-jest-zrobione-od-środka)

---

## 1. Ustawienie repozytorium jako publiczne

GitHub Pages na koncie darmowym działa **wyłącznie dla repozytoriów publicznych**.
Jeśli repozytorium jest prywatne, wdrożenie zakończy się błędem.

1. Wejdź na `https://github.com/dareks37/skyroutes`.
2. Górne menu repozytorium → zakładka **Settings** (ikona zębatki, po prawej).
3. Przewiń stronę **na sam dół**, do czerwonej ramki **Danger Zone**.
4. Wiersz **Change repository visibility** → przycisk **Change visibility**.
5. Wybierz **Make public** → **I want to make this repository public**.
6. GitHub poprosi o wpisanie nazwy repozytorium dla potwierdzenia:
   wpisz dokładnie `dareks37/skyroutes`.
7. Kliknij **I understand, make this repository public**.

> Publiczne repozytorium oznacza, że każdy może przeczytać kod gry.
> Nie wrzucaj do niego haseł ani kluczy.

---

## 2. Włączenie GitHub Pages — krok KONIECZNY

**Tego kroku nie da się zautomatyzować.** Dopóki go nie wykonasz, przepływ
w zakładce Actions dojdzie do ostatniego etapu i wywali się z komunikatem
w rodzaju `Error: Failed to create deployment ... HttpError: Not Found`
albo `Resource not accessible by integration`.

1. `https://github.com/dareks37/skyroutes` → zakładka **Settings**.
2. Lewa kolumna z menu → sekcja **Code and automation** → pozycja **Pages**.
   (Jeśli jej nie widzisz, repozytorium jest nadal prywatne — wróć do punktu 1.)
3. Sekcja **Build and deployment**, pole **Source**.
   Domyślnie stoi tam **Deploy from a branch**.
4. Rozwiń listę i wybierz **GitHub Actions**.
5. Zmiana zapisuje się sama — nie ma przycisku „Save". Na stronie pojawi się
   ramka z informacją, że wdrożenia będą pochodzić z przepływów Actions.

**Ścieżka w skrócie:** `Settings → Pages → Build and deployment → Source → GitHub Actions`

---

## 3. Co się dzieje po pushu i gdzie to widać

Po `git push origin main` GitHub uruchamia przepływ z pliku
`.github/workflows/deploy.yml`. Przebiega on w dwóch zadaniach:

| Zadanie | Co robi |
|---|---|
| **Budowanie paczki** | pobiera kod, instaluje Node 22, `npm ci`, buduje grę z `PUBLIC_BASE=/skyroutes/`, pakuje katalog `dist/` |
| **Publikacja** | wrzuca paczkę na serwery GitHub Pages |

Gdzie podejrzeć postęp:

1. `https://github.com/dareks37/skyroutes` → zakładka **Actions**
   (górne menu, obok Pull requests).
2. Na liście po lewej zobaczysz przepływ **Wdrożenie na GitHub Pages**.
   Na środku — lista uruchomień, najnowsze na górze.
3. Kliknij najnowsze uruchomienie. Zobaczysz dwa kafelki: *Budowanie paczki*
   i *Publikacja*, połączone strzałką.
4. Kliknięcie w kafelek pokazuje log każdego kroku. Czerwony krzyżyk =
   błąd, żółte kółko = w trakcie, zielony znacznik = gotowe.
5. Po zakończeniu adres gry wyświetla się przy zadaniu **Publikacja**
   (sekcja *Deployment*).

Wdrożenie można też odpalić ręcznie, bez nowego commita:
**Actions → Wdrożenie na GitHub Pages → przycisk Run workflow → Run workflow**.

---

## 4. Adres gry i czas pierwszego wdrożenia

**https://dareks37.github.io/skyroutes/**

- Samo budowanie i publikacja: zwykle **1–3 minuty**.
- **Pierwsze** wdrożenie bywa wolniejsze — GitHub musi jeszcze przygotować
  domenę. Zdarza się, że przez **5–10 minut** adres zwraca 404 mimo
  zielonego znacznika w Actions. To normalne, odczekaj i odśwież.
- Kolejne wdrożenia są szybkie, bo `npm ci` korzysta z pamięci podręcznej.

Ukośnik na końcu adresu ma znaczenie: `.../skyroutes` (bez ukośnika)
działa dzięki przekierowaniu, ale `.../skyroutes/` jest adresem właściwym
i to jego warto zapisać w zakładkach oraz wysłać na telefon.

---

## 5. Instalacja na telefonie i test offline

### Android / Chrome

1. Otwórz `https://dareks37.github.io/skyroutes/` w Chrome.
2. Poczekaj, aż gra się wczyta (pierwsze wejście pobiera ok. 0,7 MB).
3. Na dole pojawi się baner **„Dodaj do ekranu głównego"** — dotknij **DODAJ**.
   Jeśli baner nie wyskoczy: menu ⋮ w prawym górnym rogu →
   **Zainstaluj aplikację** / **Dodaj do ekranu głównego**.
4. Potwierdź. Ikona Sky Routes pojawi się na ekranie głównym.
5. Uruchomiona z ikony gra startuje na pełnym ekranie, bez paska adresu,
   i sama próbuje zablokować ekran w orientacji poziomej.

### iPhone / iPad — Safari

Na iOS **nie ma** automatycznej instalacji. Apple nie udostępnia przeglądarce
systemowego okna „Zainstaluj", więc trzeba zrobić to ręcznie — i **koniecznie
w Safari**. Chrome ani Firefox na iPhonie tego nie potrafią.

1. Otwórz `https://dareks37.github.io/skyroutes/` **w Safari**.
2. Poczekaj na wczytanie gry.
3. Dotknij przycisku **Udostępnij** (kwadrat ze strzałką w górę — na dole
   ekranu, a na iPadzie u góry po prawej).
4. Przewiń listę w dół do pozycji **Do ekranu głównego**
   (ang. *Add to Home Screen*).
5. Nazwę zostaw jako „Sky Routes" → **Dodaj** w prawym górnym rogu.

Gra sama przypomni o tym banerem z instrukcją — na iOS pojawia się
po ok. 2,5 sekundy od wczytania menu.

> Na iOS blokada orientacji nie działa (system jej nie udostępnia stronom).
> Telefon trzeba obrócić poziomo ręcznie, najlepiej z wyłączoną blokadą obrotu.

### Sprawdzenie, czy działa offline

1. Zainstaluj grę według instrukcji wyżej.
2. Zagraj **jeden pełny lot** albo przynajmniej odczekaj na ekranie menu
   kilkanaście sekund — service worker zapisuje wtedy wszystkie pliki gry.
3. Zamknij aplikację całkowicie (przesuń ją z listy ostatnich aplikacji).
4. Włącz **tryb samolotowy** (Android: pasek powiadomień → ikona samolotu;
   iOS: Centrum sterowania → ikona samolotu). Wyłącz też Wi-Fi.
5. Uruchom Sky Routes z ikony na ekranie głównym.

Jeśli menu gry pojawia się normalnie i da się polecieć — offline działa.
Jeśli zamiast gry zobaczysz ciemną stronę z napisem *„Brak połączenia,
a gra nie została jeszcze zapisana offline"* — wróć do sieci, otwórz grę
raz jeszcze i odczekaj, aż zapis się dokończy.

---

## 6. Wymuszenie aktualizacji na telefonie

Service worker z założenia serwuje to, co ma zapisane, więc **nowa wersja
nie wskakuje natychmiast**. W tej grze działa to tak:

1. Przy starcie gry (i tylko gdy jest internet) przeglądarka w tle sprawdza,
   czy na serwerze stoi nowy `sw.js`.
2. Gdy znajdzie nowszą wersję, gra **nie podmienia jej w locie** — to urwałoby
   podejście do lądowania. Zamiast tego:
   - jeśli jesteś **w menu** — podmiana i przeładowanie następują od razu;
   - jeśli **lecisz** — na HUD-zie pokazuje się komunikat
     **„NOWA WERSJA GRY — zadziała po powrocie do menu"**, a podmiana czeka
     do zakończenia lotu.
3. Po podmianie strona przeładowuje się sama, raz.

**Jak to przyspieszyć ręcznie (zwykły scenariusz):**

1. Upewnij się, że telefon ma internet.
2. Zamknij aplikację całkowicie (usuń z listy ostatnich aplikacji).
3. Uruchom ją ponownie i zostań **na ekranie menu** przez ok. 10 sekund.
4. Gra przeładuje się sama — to znak, że nowa wersja weszła.
5. Powtórz raz jeszcze, jeśli nic się nie stało (czasem pierwszy start tylko
   pobiera nowego workera, a podmiana następuje przy drugim).

**Jak to wymusić twardo (gdy powyższe nie pomaga):**

- *Android / Chrome:* Ustawienia Chrome → **Ustawienia witryn** →
  **Dane witryn** (lub **Wszystkie witryny**) → znajdź `dareks37.github.io` →
  **Usuń dane**. Następnie odinstaluj ikonę z ekranu głównego i zainstaluj grę
  jeszcze raz.
- *iPhone / Safari:* przytrzymaj ikonę Sky Routes → **Usuń aplikację**.
  Potem Ustawienia → Safari → **Wyczyść historię i dane witryn**
  (uwaga: to czyści dane wszystkich stron). Zainstaluj grę ponownie.
- *Na komputerze (do diagnozy):* otwórz narzędzia deweloperskie (F12) →
  zakładka **Application** → **Service Workers** → **Unregister**,
  dalej **Storage** → **Clear site data**, na końcu odśwież z Ctrl+Shift+R.

**Dla programisty:** po każdej zmianie w `public/sw.js` podbij ręcznie stałą
`CACHE_VERSION` na górze pliku (`v2` → `v3`). Zmiana nazwy cache powoduje,
że przy aktywacji stare zasoby zostają skasowane. Zmiany w samej grze
(`src/`) nie wymagają tego kroku — Vite dokleja do nazw plików skrót
(`index-j4QLxuA-.js`), więc nowa wersja ma po prostu inne adresy.

---

## 7. Alternatywa bez gita — Netlify Drop

Gdy chcesz pokazać komuś grę od razu, bez zakładania przepływu i bez pushowania:

1. Na komputerze, w katalogu projektu:
   ```bash
   npm install      # tylko za pierwszym razem
   npm run build    # buduje katalog dist/
   ```
2. Wejdź na **https://app.netlify.com/drop**.
3. Przeciągnij **cały katalog `dist/`** na pole na stronie.
4. Po kilkunastu sekundach dostaniesz losowy adres typu
   `https://zwinny-samolot-123abc.netlify.app` — działa od razu, po HTTPS,
   z instalacją PWA i trybem offline.

**Dlaczego ta sama paczka tam zadziała?**

Netlify Drop serwuje wrzucony katalog **z korzenia** domeny, a nie z podkatalogu.
Gdyby `base` było zakodowane na sztywno jako `/skyroutes/`, przeglądarka
szukałaby plików pod `https://…netlify.app/skyroutes/assets/…` i dostałaby 404.

W tym projekcie `base` jest sterowane zmienną środowiskową `PUBLIC_BASE`:

- `npm run build` **bez zmiennej** → `base = '/'` → paczka dla korzenia
  (Netlify Drop, własny serwer, własna domena),
- `PUBLIC_BASE=/skyroutes/ npm run build` → `base = '/skyroutes/'` → paczka
  dla strony projektu GitHub Pages. Tę wersję buduje przepływ Actions.

Do tego `manifest.webmanifest` używa wyłącznie adresów **względnych**,
a `sw.js` liczy swoje ścieżki względem własnego położenia — więc oba pliki
są identyczne w obu wariantach i działają wszędzie. Szczegóły w rozdziale 9.

> Ten sam katalog `dist/` zbudowany bez zmiennej możesz też wrzucić na
> dowolny hosting z HTTPS (Vercel, Cloudflare Pages, własny serwer).
> Jedyny twardy warunek to **HTTPS** — bez niego service worker się nie zarejestruje.

---

## 8. Co zrobić, gdy nie działa

| Objaw | Najczęstsza przyczyna | Co zrobić |
|---|---|---|
| Przepływ kończy się na kroku *Wdrożenie na GitHub Pages*, błąd `Not Found` / `Resource not accessible` | **Pages niewłączone** albo źródło nadal ustawione na „Deploy from a branch" | Rozdział 2: `Settings → Pages → Source → GitHub Actions`. Potem **Actions → Run workflow**. |
| Adres zwraca 404 mimo zielonego znacznika | pierwsze wdrożenie jeszcze się propaguje | Odczekaj 5–10 minut i odśwież. Sprawdź ukośnik na końcu: `/skyroutes/`. |
| Repozytorium prywatne, w Settings nie ma pozycji Pages | konto darmowe nie ma Pages dla repozytoriów prywatnych | Rozdział 1 — ustaw repozytorium jako publiczne. |
| Strona ładuje się biała, w konsoli 404 na `/assets/index-….js` | **zły `base`** — paczka zbudowana bez `PUBLIC_BASE`, a serwowana z podkatalogu | Sprawdź w logu kroku *Budowanie gry*, czy jest `PUBLIC_BASE: /skyroutes/`. Wartość musi odpowiadać nazwie repozytorium — po zmianie nazwy popraw ją w `.github/workflows/deploy.yml`. |
| Nowa wersja nie wchodzi, widać starą grę | **service worker z poprzedniego wdrożenia** trzyma zapisaną kopię | Rozdział 6. |
| Przeglądarka nie proponuje instalacji, brak banera | gra już zainstalowana, baner odrzucony w ciągu ostatnich 14 dni, albo brak HTTPS | Sprawdź, czy ikona nie leży już na ekranie głównym. Na komputerze: pasek adresu → ikona instalacji. Na iOS instalacja jest zawsze ręczna (rozdział 5). |
| Gra działa, ale nie startuje bez internetu | zbyt krótka pierwsza wizyta — pliki nie zdążyły się zapisać | Otwórz grę z internetem, odczekaj kilkanaście sekund na menu, dopiero potem testuj tryb samolotowy. |
| Service worker w ogóle się nie rejestruje | **brak HTTPS** (np. otwarcie pliku przez `file://` albo serwer na `http://`) | Service worker działa tylko na HTTPS albo na `localhost`/`127.0.0.1`. GitHub Pages i Netlify dają HTTPS automatycznie. |
| `npm ci` kończy się błędem w Actions | niezgodność `package.json` z `package-lock.json` | Lokalnie: `npm install`, zacommituj zmieniony `package-lock.json`, wypchnij. |
| Zakładka Actions pusta, nic się nie uruchomiło | push poszedł na inną gałąź niż `main` | `git branch --show-current` — przepływ reaguje wyłącznie na `main`. |

---

## 9. Jak to jest zrobione od środka

Rozdział dla programisty. Czytelnik, któremu zależy tylko na uruchomieniu gry,
może go pominąć.

### Problem: podkatalog

Strona projektu GitHub Pages stoi pod `https://dareks37.github.io/skyroutes/`,
a nie w korzeniu domeny. To psuje trzy rzeczy naraz:

1. `index.html` odwołujący się do `/assets/…` trafia na 404.
2. `manifest.webmanifest` ze `start_url: "/"` instaluje aplikację wskazującą
   na korzeń domeny — czyli na cudzą stronę.
3. Service worker zarejestrowany jako `/sw.js` z zasięgiem `/` zostaje
   **odrzucony przez przeglądarkę**: zasięg nie może wyjść ponad katalog,
   w którym leży plik workera.

### Przyjęte rozwiązanie: jedna zmienna, reszta względna

**`vite.config.js`** — `base` sterowane zmienną środowiskową:

```js
const base = znormalizujBase(process.env.PUBLIC_BASE); // brak → '/'
export default defineConfig({ base, /* … */ });
```

Rozważaliśmy prostszą opcję `base: '/skyroutes/'` wpisaną na stałe.
Odrzucona, bo łamie wymaganie przenośności: taka paczka nie zadziała
ani na Netlify Drop, ani na własnej domenie, ani przy zmianie nazwy repozytorium.
Druga rozważana opcja, `base: './'` (adresy całkowicie względne), działa
dla zasobów, ale komplikuje rejestrację service workera i nie daje
jednoznacznego zasięgu — stąd wybór zmiennej środowiskowej.

**`src/pwa.js`** — rejestracja workera liczona z `import.meta.env.BASE_URL`,
którą Vite podstawia w czasie budowania jako literał:

```js
const swUrl = opcje.swUrl || `${BAZA}sw.js`;   // '/skyroutes/sw.js'
const scope = opcje.scope || BAZA;             // '/skyroutes/'
```

Ten sam przedrostek trafia do adresu ikony w banerze instalacji.
`src/main.js` woła `createPwa()` bez argumentów, więc nie wymagał żadnej zmiany.

**`public/manifest.webmanifest`** — wyłącznie adresy względne:

```json
"start_url": "./",
"scope": "./",
"icons": [{ "src": "icons/icon-192.png", … }]
```

Zgodnie ze specyfikacją *Web App Manifest* (W3C) `start_url`, `scope`
oraz `src` każdej ikony są parsowane **z adresem manifestu jako bazą**.
Manifest leży pod `/skyroutes/manifest.webmanifest`, więc `"./"` rozwiązuje się
do `/skyroutes/` — dokładnie tam, gdzie trzeba. Ta sama paczka wrzucona
na Netlify Drop da `/`. Zweryfikowane testem: patrz niżej.

Z manifestu **usunięto pole `id`**. To nie jest kosmetyka: `id` jest jedynym
członkiem rozwiązywanym nie względem manifestu, lecz względem **origin**
adresu `start_url`. Wartość `"/"` dawała identyfikator
`https://dareks37.github.io/` — wspólny dla wszystkich projektów na tym koncie,
więc dwie różne gry gryzłyby się przy instalacji. Zapis względny niczego nie
naprawia (origin pozostaje origin-em), a zapis `"/skyroutes/"` byłby
zakodowaniem adresu na sztywno. Specyfikacja mówi wprost, że przy braku `id`
przyjmowany jest `start_url` — a ten jest już poprawny i przenośny.
Wniosek: brak `id` to tutaj wariant najlepszy.

**`public/sw.js`** — wszystkie adresy liczone od katalogu samego workera:

```js
const BAZA = new URL('./', self.location.href).href;
const PRECACHE = ['', 'index.html', 'manifest.webmanifest', …].map(
  (s) => new URL(s, BAZA).href
);
```

`self.location` to adres pliku `sw.js`, więc `new URL('./', …)` daje jego
katalog — czyli to samo co `self.registration.scope`, ale dostępne już
w chwili wczytywania skryptu, zanim `registration` istnieje.
Dołożony został też filtr `if (!url.href.startsWith(BAZA)) return;` — na
`dareks37.github.io` pod tą samą domeną stoją wszystkie projekty właściciela
i nie ma powodu, by worker Sky Routes zapisywał cudze pliki.

Lista `PRECACHE` z założenia obejmuje **tylko adresy stałe**. Pliki z katalogu
`assets/` mają w nazwie skrót generowany przez Vite (`index-j4QLxuA-.js`),
więc nie da się ich wypisać z góry — łapie je w czasie działania handler
`fetch` po `request.destination`. Ta część nie wymagała zmian.

### Wyniki weryfikacji

| Test | Wynik |
|---|---|
| `npx vite build` (domyślny `base`) | `index.html` → `/assets/index-….js`, `/manifest.webmanifest` |
| `PUBLIC_BASE=/skyroutes/ npx vite build` | `index.html` → `/skyroutes/assets/index-….js`, `/skyroutes/manifest.webmanifest` |
| rejestracja workera w zbudowanym JS | `` `${yc}sw.js` `` przy `yc = "/skyroutes/"` → `/skyroutes/sw.js` |
| serwer HTTP udający Pages, przedrostek `/skyroutes/` | 14 / 14 adresów z kodem 200, kontrolny `/assets/…` → 404 |
| ten sam test z przedrostkiem `/` (build domyślny) | 14 / 14 adresów z kodem 200 |
| `manifest.webmanifest` pod `/skyroutes/` | `start_url → /skyroutes/`, `scope → /skyroutes/` |
| `sw.js` | brak jakichkolwiek ścieżek od korzenia |
| `node --check` dla `vite.config.js`, `src/pwa.js`, `public/sw.js` | bez błędów |
| `deploy.yml` sparsowany pełnym parserem YAML | poprawny, wszystkie wymagane klucze obecne |

### Wersje akcji w przepływie

| Akcja | Wersja |
|---|---|
| `actions/checkout` | `v7` |
| `actions/setup-node` | `v7` (Node 22 LTS, `cache: npm`) |
| `actions/configure-pages` | `v6` |
| `actions/upload-pages-artifact` | `v5` |
| `actions/deploy-pages` | `v5` |

Przypięte do głównego numeru wersji (`@v7`, a nie `@v7.0.1`) — poprawki
bezpieczeństwa wchodzą wtedy same, a zmiany łamiące zgodność nie.

### Pliki, których dotyczy wdrożenie

| Plik | Rola |
|---|---|
| `vite.config.js` | `base` sterowane zmienną `PUBLIC_BASE` |
| `.github/workflows/deploy.yml` | budowanie i publikacja po pushu do `main` |
| `public/manifest.webmanifest` | opis aplikacji, adresy względne, bez `id` |
| `public/sw.js` | tryb offline, adresy względem katalogu workera |
| `src/pwa.js` | rejestracja workera pod `${BASE_URL}sw.js` |
