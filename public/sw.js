/**
 * sw.js — service worker gry Sky Routes.
 *
 * Założenia:
 *  - nawigacje (wejście na stronę) → network-first z fallbackiem na cache,
 *    dzięki czemu po wdrożeniu nowej wersji gracz dostaje świeży HTML,
 *    a bez internetu — ostatnio zapisany;
 *  - zasoby (JS, CSS, obrazy, czcionki) → cache-first z cichym odświeżaniem
 *    w tle (stale-while-revalidate), więc gra startuje natychmiast;
 *  - Vite dokleja hash do nazw plików (index-CeB15sko.js), więc listy
 *    zasobów nie da się zahardkodować — precache obejmuje wyłącznie zasoby
 *    o stałych adresach, reszta trafia do cache w czasie działania gry;
 *  - skipWaiting() i clients.claim() uruchamia dopiero wiadomość z aplikacji,
 *    żeby podmiana wersji nie przerwała trwającego lotu;
 *  - WSZYSTKIE adresy liczone są względem katalogu, w którym leży ten plik
 *    (patrz BAZA poniżej) — dzięki temu ta sama paczka działa i z korzenia
 *    domeny, i z podkatalogu typu https://dareks37.github.io/skyroutes/.
 *
 * Uwaga: service worker działa tylko na HTTPS albo na localhost.
 */

/* Numer wersji — po każdej zmianie tego pliku podbij go ręcznie.
   Zmiana nazwy cache unieważnia stare zasoby przy aktywacji. */
const CACHE_VERSION = 'v2';
const CACHE_NAME = `sky-routes-${CACHE_VERSION}`;

/* ------------------------------------------------------------------ */
/*  Baza adresów — katalog, w którym leży ten plik                     */
/* ------------------------------------------------------------------ */

/**
 * Pełny adres katalogu service workera, zawsze zakończony ukośnikiem, np.:
 *   https://dareks37.github.io/skyroutes/
 *   https://moja-gra.netlify.app/
 *
 * `self.location` to adres samego pliku sw.js, więc `new URL('./', …)`
 * daje jego katalog. Używamy tego zamiast `self.registration.scope`, bo
 * BAZA musi być znana już przy wczytywaniu skryptu (listę PRECACHE budujemy
 * na starcie), a `registration` bywa wtedy jeszcze niegotowe. Obie wartości
 * i tak są identyczne — zasięg nigdy nie wychodzi ponad katalog pliku.
 */
const BAZA = new URL('./', self.location.href).href;

/** Adres względny → pełny adres w obrębie paczki. */
function wBazie(sciezka) {
  return new URL(sciezka, BAZA).href;
}

/* Najczęściej używane adresy — liczone raz. */
const URL_KORZEN = BAZA;                      // „/" aplikacji
const URL_INDEX = wBazie('index.html');

/* Tylko adresy stałe — pliki z hashem łapiemy w locie w handlerze fetch.
   Ścieżki są WZGLĘDNE; dopiero wBazie() robi z nich pełne adresy. */
const PRECACHE = [
  '',                                  // katalog aplikacji = jej strona główna
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon-180.png',
  'icons/icon.svg',
].map(wBazie);

/* Typy zasobów trzymane w cache w czasie działania. */
const CACHEABLE_DESTINATIONS = new Set([
  'script',
  'style',
  'worker',
  'image',
  'font',
  'audio',
  'video',
  'manifest',
  '', // m.in. moduły ES i zapytania bez zadeklarowanego celu
]);

/* Prosta strona zastępcza, gdy nie ma ani sieci, ani kopii w cache. */
const OFFLINE_HTML = `<!doctype html>
<html lang="pl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sky Routes — brak połączenia</title>
<style>
  body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;
       background:#07101d;color:#dceaf7;font-family:system-ui,-apple-system,sans-serif;text-align:center}
  div{padding:24px;max-width:28rem}
  h1{letter-spacing:4px;font-size:22px;margin:0 0 10px}
  span{color:#4cc2ff}
  p{opacity:.7;font-size:14px;line-height:1.6}
</style></head>
<body><div>
  <h1>SKY<span>ROUTES</span></h1>
  <p>Brak połączenia, a gra nie została jeszcze zapisana offline.
  Wejdź raz na stronę z internetem — kolejne starty zadziałają bez sieci.</p>
</div></body></html>`;

/* ------------------------------------------------------------------ */
/*  Instalacja — precache zasobów o stałych adresach                   */
/* ------------------------------------------------------------------ */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Każdy plik osobno: brak jednego z nich nie może wywrócić instalacji.
      await Promise.all(
        PRECACHE.map(async (url) => {
          try {
            const res = await fetch(new Request(url, { cache: 'reload' }));
            if (res && res.ok) await cache.put(url, res);
          } catch {
            /* pomijamy — zasób trafi do cache przy pierwszym użyciu */
          }
        })
      );
      // Bez skipWaiting(): nowa wersja czeka, aż aplikacja sama o to poprosi.
    })()
  );
});

/* ------------------------------------------------------------------ */
/*  Aktywacja — sprzątanie starych cache                               */
/* ------------------------------------------------------------------ */

/** Ustawiane, gdy aktywacja wynika z świadomej decyzji gracza (SKIP_WAITING). */
let przejmijKontrole = false;

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith('sky-routes-') && n !== CACHE_NAME)
          .map((n) => caches.delete(n))
      );

      // Szybsza nawigacja w obrębie scope, jeśli przeglądarka to wspiera.
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
        } catch {
          /* nieobsługiwane — nic nie szkodzi */
        }
      }

      // Przejmujemy otwarte karty tylko wtedy, gdy aplikacja o to poprosiła.
      if (przejmijKontrole) {
        await self.clients.claim();
        const clients = await self.clients.matchAll({ type: 'window' });
        for (const c of clients) c.postMessage({ type: 'SW_ACTIVATED', version: CACHE_VERSION });
      }
    })()
  );
});

/* ------------------------------------------------------------------ */
/*  Wiadomości z aplikacji                                             */
/* ------------------------------------------------------------------ */

self.addEventListener('message', (event) => {
  const data = event.data;
  const type = typeof data === 'string' ? data : data && data.type;

  if (type === 'SKIP_WAITING') {
    // Gracz zatwierdził aktualizację — dopiero teraz wolno podmienić wersję.
    przejmijKontrole = true;
    self.skipWaiting();
    return;
  }

  if (type === 'CLIENTS_CLAIM') {
    przejmijKontrole = true;
    event.waitUntil(self.clients.claim());
    return;
  }

  if (type === 'GET_VERSION' && event.source) {
    event.source.postMessage({ type: 'SW_VERSION', version: CACHE_VERSION });
  }
});

/* ------------------------------------------------------------------ */
/*  Strategie pobierania                                               */
/* ------------------------------------------------------------------ */

/** Nawigacja: najpierw sieć (świeża wersja), w razie awarii cache. */
async function obsluzNawigacje(event) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const preload = event.preloadResponse ? await event.preloadResponse : null;
    const res = preload || (await fetch(event.request));
    if (res && res.ok) {
      cache.put(URL_INDEX, res.clone()).catch(() => {});
      cache.put(URL_KORZEN, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const zCache =
      (await cache.match(event.request, { ignoreSearch: true })) ||
      (await cache.match(URL_INDEX)) ||
      (await cache.match(URL_KORZEN));
    if (zCache) return zCache;
    return new Response(OFFLINE_HTML, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
}

/** Zasoby: natychmiast z cache, a w tle cicha aktualizacja kopii. */
async function obsluzZasob(request) {
  const cache = await caches.open(CACHE_NAME);
  const zCache = await cache.match(request);

  const zSieci = fetch(request)
    .then((res) => {
      // 206 (Partial Content) i odpowiedzi nieprzezroczyste nie nadają się do cache.
      if (res && res.ok && res.status === 200 && res.type !== 'opaque') {
        cache.put(request, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);

  if (zCache) return zCache; // odświeżenie leci w tle

  const res = await zSieci;
  if (res) return res;
  return new Response('', { status: 504, statusText: 'Brak połączenia' });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;

  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Obce domeny i protokoły (rozszerzenia przeglądarki) zostawiamy w spokoju.
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Na GitHub Pages pod tą samą domeną stoją wszystkie projekty właściciela
  // (dareks37.github.io/inny-projekt/). Do cache bierzemy wyłącznie to, co
  // leży w katalogu naszej paczki — reszta idzie prosto do sieci.
  if (!url.href.startsWith(BAZA)) return;

  // Zapytania z nagłówkiem Range (np. przewijanie wideo) — bez pośrednictwa.
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(obsluzNawigacje(event));
    return;
  }

  if (CACHEABLE_DESTINATIONS.has(request.destination)) {
    event.respondWith(obsluzZasob(request));
  }
});
