# Sky Routes

Symulator lotu 3D w przeglądarce. Wybierasz samolot, lotnisko startowe
i docelowe oraz pogodę, startujesz, lecisz trasę i lądujesz — a gra ocenia
podejście. Działa myszką i klawiaturą na komputerze oraz dotykiem na telefonie.
Po zainstalowaniu na ekranie głównym działa **bez internetu**.

**Zagraj:** https://dareks37.github.io/skyroutes/

Zbudowane na Vite 6 i Three.js, bez frameworka. Cały kod i komentarze po polsku.

---

## Szybki start (lokalnie)

Potrzebny Node.js w wersji 20 lub nowszej.

```bash
npm install     # instalacja zależności
npm run dev     # serwer deweloperski, zwykle http://localhost:5173
npm run build   # paczka produkcyjna do katalogu dist/
npm run preview # podgląd zbudowanej paczki
```

`npm run dev` nasłuchuje też na adresie w sieci lokalnej, więc grę można
otworzyć na telefonie podłączonym do tego samego Wi-Fi. Service worker jest
w trybie deweloperskim celowo wyłączony — inaczej przeszkadzałby
w przeładowywaniu zmian.

## Sterowanie

| Klawisz | Działanie |
|---|---|
| `W` / `S` | dziób w dół / w górę |
| `A` / `D` | przechył w lewo / w prawo |
| `Q` / `E` | ster kierunku |
| `Shift` / `Ctrl` | ciąg + / − |
| `spacja` | hamulce |
| `G` / `F` | podwozie / klapy |
| `C` | zmiana kamery |
| `T` | przyspieszenie czasu |
| `I` / `B` | wskaźnik ILS / bramki podejścia |
| `M` | wyciszenie dźwięku |
| `Esc` / `P` | pauza |

Na telefonie: lewy drążek steruje, prawy suwak to ciąg, przyciski po bokach
obsługują podwozie, klapy, hamulce i kamerę.

---

## Publikacja i instalacja na telefonie

Pełna instrukcja krok po kroku: **[docs/wdrozenie.md](docs/wdrozenie.md)**.
Poniżej skrót.

### Automatyczna publikacja na GitHub Pages

Po każdym `git push` do gałęzi `main` przepływ
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) buduje grę
i publikuje ją pod https://dareks37.github.io/skyroutes/.
Postęp widać w zakładce **Actions**; całość trwa zwykle 1–3 minuty.

Przed pierwszym wdrożeniem trzeba **jednorazowo i ręcznie** wykonać dwie rzeczy
(bez nich przepływ zakończy się błędem):

1. Ustawić repozytorium jako **publiczne** — Pages na koncie darmowym nie
   obsługuje repozytoriów prywatnych.
   `Settings → Danger Zone → Change repository visibility → Make public`
2. Włączyć Pages ze źródłem **GitHub Actions**.
   `Settings → Pages → Build and deployment → Source → GitHub Actions`

### Instalacja na telefonie

- **Android / Chrome** — otwórz adres gry, poczekaj na wczytanie i dotknij
  **DODAJ** na banerze „Dodaj do ekranu głównego". Zamiennie: menu ⋮ →
  *Zainstaluj aplikację*.
- **iPhone / iPad — tylko Safari** — instalacja jest wyłącznie ręczna:
  **Udostępnij** (kwadrat ze strzałką) → **Do ekranu głównego** → **Dodaj**.

**Test offline:** po instalacji zagraj jeden lot, zamknij aplikację, włącz
tryb samolotowy i uruchom grę z ikony. Powinna wystartować normalnie.

**Aktualizacja:** nowa wersja wchodzi sama, ale dopiero gdy jesteś w menu —
podmiana w trakcie lotu urwałaby podejście do lądowania. Gdy lecisz, na HUD-zie
pojawia się komunikat *„NOWA WERSJA GRY — zadziała po powrocie do menu"*.
Zwykle wystarczy zamknąć aplikację, uruchomić ją z internetem i chwilę
poczekać na ekranie menu.

### Hosting bez gita

```bash
npm run build
```

i przeciągnij katalog `dist/` na https://app.netlify.com/drop.
Ta sama paczka działa zarówno z korzenia domeny, jak i z podkatalogu —
przedrostek adresów ustawia zmienna środowiskowa `PUBLIC_BASE` w czasie
budowania (brak zmiennej = korzeń), a manifest i service worker używają
wyłącznie adresów względnych. Jedyny twardy warunek to **HTTPS**:
bez niego service worker się nie zarejestruje i tryb offline nie zadziała.

```bash
# paczka pod podkatalog, np. stronę projektu GitHub Pages
PUBLIC_BASE=/skyroutes/ npm run build
```

Jeśli nie działa — zajrzyj do rozdziału
[„Co zrobić, gdy nie działa"](docs/wdrozenie.md#8-co-zrobić-gdy-nie-działa).

---

## Struktura projektu

```
index.html                     szkielet strony, menu, HUD
src/main.js                    pętla gry, spięcie modułów
src/physics.js                 model lotu
src/world.js, terrain.js       teren, lotniska, otoczenie
src/aircraft.js, cameraRig.js  modele samolotów, kamery
src/hud.js, instruments.js     wskaźniki i przyrządy
src/weather.js, vfx.js         pogoda, efekty wizualne
src/audio.js                   dźwięk
src/input.js                   klawiatura i dotyk
src/pwa.js                     service worker, pełny ekran, wibracje
public/manifest.webmanifest    opis aplikacji dla systemu
public/sw.js                   tryb offline
vite.config.js                 base sterowane zmienną PUBLIC_BASE
.github/workflows/deploy.yml   publikacja na GitHub Pages
docs/                          notatki wdrożeniowe i integracyjne
```
