/**
 * vite.config.js — konfiguracja budowania gry Sky Routes.
 *
 * Jedyny naprawdę istotny ustawienie to `base`, czyli przedrostek, który Vite
 * dokleja do wszystkich adresów zasobów w zbudowanym `index.html`.
 *
 * Problem: GitHub Pages dla repozytorium `skyroutes` serwuje stronę z
 * PODKATALOGU `https://dareks37.github.io/skyroutes/`, a nie z korzenia domeny.
 * Gdyby `base` zostało domyślne (`/`), przeglądarka szukałaby plików pod
 * `https://dareks37.github.io/assets/...` i dostawała 404.
 *
 * Rozwiązanie: `base` sterowane zmienną środowiskową `PUBLIC_BASE`.
 *   - lokalnie i na Netlify Drop  → brak zmiennej → `/`  (serwowanie z korzenia)
 *   - w GitHub Actions            → PUBLIC_BASE=/skyroutes/
 *
 * Dzięki temu NIC nie jest zakodowane na sztywno w kodzie gry — ta sama paczka
 * źródeł buduje się poprawnie pod każdy adres docelowy.
 *
 * W kodzie gry odpowiednikiem tej wartości jest `import.meta.env.BASE_URL`
 * (Vite podstawia ją w czasie budowania). Używają jej `src/pwa.js`
 * (adres i zasięg service workera, ikona banera) oraz — pośrednio —
 * `public/sw.js`, który liczy swoje ścieżki względem własnego położenia.
 */

import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

/**
 * Doprowadza wartość `PUBLIC_BASE` do postaci, jakiej oczekuje Vite:
 * z ukośnikiem na początku i na końcu (np. `/skyroutes/`).
 *
 * Akceptuje zapisy skrócone, żeby literówka w ustawieniach CI nie wywracała
 * całego wdrożenia:
 *   'skyroutes'    → '/skyroutes/'
 *   '/skyroutes'   → '/skyroutes/'
 *   '/skyroutes/'  → '/skyroutes/'
 *   ''  | brak     → '/'
 *   './'           → './'   (paczka przenośna, adresy względne)
 *
 * @param {string|undefined} surowa
 * @returns {string}
 */
function znormalizujBase(surowa) {
  const wartosc = typeof surowa === 'string' ? surowa.trim() : '';
  if (!wartosc) return '/';

  // Zapis względny zostawiamy nietknięty — Vite rozumie go jako „paczka
  // przenośna" i generuje adresy względne wobec pliku index.html.
  if (wartosc === './' || wartosc === '.') return './';

  // Pełny adres (np. https://cdn.example.com/gra/) — tylko domykamy ukośnik.
  if (/^https?:\/\//i.test(wartosc)) {
    return wartosc.endsWith('/') ? wartosc : `${wartosc}/`;
  }

  const zPrzodu = wartosc.startsWith('/') ? wartosc : `/${wartosc}`;
  return zPrzodu.endsWith('/') ? zPrzodu : `${zPrzodu}/`;
}

const base = znormalizujBase(process.env.PUBLIC_BASE);

/**
 * Znacznik wersji wstrzykiwany do kodu przy budowaniu.
 *
 * Powód: telefon potrafi serwować starą kopię gry z pamięci podręcznej
 * (iOS robi to szczególnie uparcie), a bez widocznej wersji nie da się
 * odróżnić „poprawka nie działa" od „poprawka nie dotarła".
 */
function wersjaZGita() {
  try {
    // --tags: bierze też tagi lekkie; --always: gdy nie ma żadnego tagu, wraca
    // skrót commita; --dirty: dopisek przy niezacommitowanych zmianach, żeby
    // nie pomylić wydania z lokalną próbą.
    const opis = execSync('git describe --tags --always --dirty', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
    if (opis) return opis;
  } catch (e) {
    /* brak gita albo płytki klon — spadamy na datę */
  }
  return new Date().toISOString().slice(0, 16).replace('T', ' ');
}

const BUILD_STAMP = wersjaZGita();

export default defineConfig({
  base,

  define: {
    __BUILD__: JSON.stringify(BUILD_STAMP),
  },

  build: {
    // Three.js w jednej paczce zawsze przekroczy domyślny próg 500 kB.
    // Ostrzeżenie nie wnosi nic poza szumem w logu wdrożenia.
    chunkSizeWarningLimit: 1200,
    // Katalog `public/` (manifest, sw.js, ikony) Vite kopiuje do `dist/`
    // bez zmian — to domyślne zachowanie, zapisane tu dla jasności.
    assetsDir: 'assets',
  },

  server: {
    host: true, // podgląd na telefonie w tej samej sieci Wi-Fi
  },

  preview: {
    host: true,
  },
});
