/**
 * pwa.js — warstwa „aplikacji mobilnej" nad grą Sky Routes.
 *
 * Spina w jedną całość: rejestrację service workera i kontrolowaną
 * aktualizację, instalację na ekranie głównym (beforeinstallprompt),
 * tryb pełnoekranowy z blokadą orientacji, blokadę wygaszania ekranu
 * oraz wibracje.
 *
 * Każda z tych funkcji bywa niedostępna (starsze Safari, przeglądarka bez
 * HTTPS, desktop), dlatego wszystko jest opakowane w ciche zabezpieczenia:
 * moduł nigdy nie rzuca wyjątku, w najgorszym razie zwraca `false`.
 *
 * Użycie:
 *   import { createPwa } from './pwa.js';
 *   const pwa = createPwa();
 *   pwa.register();
 */

/* ================================================================== */
/*  Dostęp do środowiska — wszystko przez te funkcje                   */
/* ================================================================== */

const WIN = typeof window !== 'undefined' ? window : null;
const DOC = typeof document !== 'undefined' ? document : null;
const NAV = typeof navigator !== 'undefined' ? navigator : null;

/** Uruchamia funkcję, połykając dowolny błąd. */
function cicho(fn, domyslne = false) {
  try {
    const wynik = fn();
    return wynik === undefined ? domyslne : wynik;
  } catch {
    return domyslne;
  }
}

/** To samo dla obietnic — zawsze rozwiązuje się na `false` zamiast odrzucać. */
async function cichoAsync(fn) {
  try {
    const wynik = await fn();
    return wynik === undefined ? true : wynik;
  } catch {
    return false;
  }
}

/** Czy działamy w trybie deweloperskim Vite (wtedy service worker przeszkadza). */
function trybDev() {
  return cicho(() => !!(import.meta && import.meta.env && import.meta.env.DEV), false);
}

/**
 * Przedrostek adresów całej paczki, zawsze zakończony ukośnikiem.
 *
 * Vite podstawia tu w czasie budowania wartość `base` z vite.config.js:
 *   - build domyślny          → '/'            (korzeń domeny, Netlify Drop)
 *   - PUBLIC_BASE=/skyroutes/ → '/skyroutes/'  (GitHub Pages, podkatalog)
 *
 * Dlatego NIE WOLNO tu wpisywać '/sw.js' ani '/icons/...' na sztywno —
 * na stronie projektu GitHub Pages takie adresy wskazują poza katalog gry.
 * Service worker dodatkowo odmówiłby rejestracji: jego zasięg nie może
 * wyjść ponad katalog, w którym leży plik.
 */
function bazaAplikacji() {
  return cicho(() => {
    const b = import.meta && import.meta.env ? import.meta.env.BASE_URL : null;
    if (typeof b !== 'string' || b === '') return '/';
    return b.endsWith('/') ? b : `${b}/`;
  }, '/');
}

const BAZA = bazaAplikacji();

/** Service worker wymaga HTTPS albo localhost. */
function kontekstBezpieczny() {
  return cicho(() => {
    if (!WIN) return false;
    if (typeof WIN.isSecureContext === 'boolean') return WIN.isSecureContext;
    const h = WIN.location ? WIN.location.hostname : '';
    return h === 'localhost' || h === '127.0.0.1';
  }, false);
}

function czyIOS() {
  return cicho(() => {
    if (!NAV) return false;
    const ua = NAV.userAgent || '';
    const iUrzadzenie = /iPad|iPhone|iPod/.test(ua);
    // iPadOS od wersji 13 podaje się za macOS — rozpoznajemy po dotyku
    const iPadOS = /Macintosh/.test(ua) && (NAV.maxTouchPoints || 0) > 1;
    return iUrzadzenie || iPadOS;
  }, false);
}

/* ================================================================== */
/*  Style banera instalacji                                            */
/* ================================================================== */

const STYLE_ID = 'pwa-style';

const STYLE_CSS = `
.pwa-baner{
  position:fixed; left:50%; bottom:calc(env(safe-area-inset-bottom) + 16px);
  transform:translate(-50%,24px); z-index:60;
  display:flex; align-items:center; gap:12px;
  width:min(440px, calc(100vw - 24px));
  padding:12px 14px;
  background:rgba(10,22,38,.95);
  border:1px solid rgba(120,190,255,.28);
  border-radius:14px;
  box-shadow:0 18px 46px rgba(0,0,0,.55);
  color:#dceaf7;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  opacity:0; pointer-events:none;
  transition:opacity .25s ease, transform .25s ease;
}
.pwa-baner.pwa-widoczny{ opacity:1; transform:translate(-50%,0); pointer-events:auto; }
.pwa-ikona{ width:38px; height:38px; flex:0 0 38px; border-radius:9px; display:block; background:#07101d; }
.pwa-tresc{ flex:1; min-width:0; }
.pwa-tytul{ font-size:13px; font-weight:700; letter-spacing:.4px; margin:0 0 2px; }
.pwa-opis{ font-size:11.5px; line-height:1.45; opacity:.68; margin:0; }
.pwa-opis b{ color:#ffd24c; font-weight:600; }
.pwa-akcje{ display:flex; align-items:center; gap:6px; }
.pwa-btn{
  font:inherit; font-size:12px; font-weight:700; letter-spacing:1px;
  color:#04131f; background:#4cc2ff; border:0; border-radius:9px;
  padding:9px 14px; cursor:pointer; white-space:nowrap;
}
.pwa-btn:active{ transform:scale(.97); }
.pwa-zamknij{
  font:inherit; font-size:18px; line-height:1; color:#dceaf7;
  background:transparent; border:0; opacity:.45; cursor:pointer; padding:6px 8px;
}
.pwa-zamknij:hover{ opacity:.9; }
@media (max-width:420px){
  .pwa-baner{ gap:9px; padding:10px 11px; }
  .pwa-ikona{ display:none; }
}
`;

function wstrzyknijStyle() {
  return cicho(() => {
    if (!DOC || !DOC.head) return false;
    if (DOC.getElementById(STYLE_ID)) return true;
    const el = DOC.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE_CSS;
    DOC.head.appendChild(el);
    return true;
  }, false);
}

/* ================================================================== */
/*  Fabryka                                                            */
/* ================================================================== */

/**
 * @param {object} [opcje]
 * @param {string} [opcje.swUrl]              adres service workera (domyślnie `${BASE_URL}sw.js`)
 * @param {string} [opcje.scope]              zasięg service workera (domyślnie `BASE_URL`)
 * @param {number} [opcje.ukryjBanerDni=14]   na ile dni chować baner po odrzuceniu
 */
export function createPwa(opcje = {}) {
  // Domyślne wartości biorą się z `base` ustawionego przy budowaniu —
  // patrz bazaAplikacji() wyżej oraz vite.config.js.
  const swUrl = opcje.swUrl || `${BAZA}sw.js`;
  const scope = opcje.scope || BAZA;
  const ukryjBanerDni = Number.isFinite(opcje.ukryjBanerDni) ? opcje.ukryjBanerDni : 14;
  const KLUCZ_BANER = 'skyroutes.pwa.banerOdrzucony';

  /* --- stan wewnętrzny --- */
  let rejestracja = null;
  let oczekujacy = null;          // ServiceWorker w stanie „waiting"
  let zdarzenieInstalacji = null; // przechwycony beforeinstallprompt
  let przeladowanie = false;      // zabezpieczenie przed pętlą reloadów

  let blokadaEkranu = null;       // WakeLockSentinel
  let chcemyBlokade = false;
  let sluchaczWidocznosci = false;

  const sluchaczeAktualizacji = new Set();
  const sluchaczeInstalacji = new Set();
  const banery = new Set();

  /* ---------------------------------------------------------------- */
  /*  Aktualizacje                                                     */
  /* ---------------------------------------------------------------- */

  function powiadomOAktualizacji(worker) {
    oczekujacy = worker || oczekujacy;
    for (const cb of sluchaczeAktualizacji) cicho(() => cb(), undefined);
  }

  function powiadomOInstalacji() {
    for (const cb of sluchaczeInstalacji) cicho(() => cb(api.canInstall), undefined);
    for (const b of banery) cicho(() => b.odswiez(), undefined);
  }

  function pilnujAktualizacji(reg) {
    cicho(() => {
      // nowa wersja mogła dojechać jeszcze zanim zdążyliśmy podpiąć nasłuch
      if (reg.waiting && NAV.serviceWorker.controller) powiadomOAktualizacji(reg.waiting);

      reg.addEventListener('updatefound', () => {
        const nowy = reg.installing;
        if (!nowy) return;
        nowy.addEventListener('statechange', () => {
          // „installed" + istniejący controller = podmiana, nie pierwsza instalacja
          if (nowy.state === 'installed' && NAV.serviceWorker.controller) {
            powiadomOAktualizacji(nowy);
          }
        });
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /*  API                                                              */
  /* ---------------------------------------------------------------- */

  const api = {
    /**
     * Rejestruje service workera. Pomijane w trybie deweloperskim oraz
     * wszędzie tam, gdzie API nie istnieje lub strona nie jest bezpieczna.
     * @returns {Promise<boolean>} czy rejestracja się powiodła
     */
    async register() {
      if (!NAV || !('serviceWorker' in NAV)) return false;
      if (trybDev()) return false;
      if (!kontekstBezpieczny()) return false;

      return cichoAsync(async () => {
        const reg = await NAV.serviceWorker.register(swUrl, { scope });
        rejestracja = reg;
        pilnujAktualizacji(reg);

        // Po podmianie kontrolera przeładowujemy stronę — ale tylko raz
        // i tylko wtedy, gdy sami o aktualizację poprosiliśmy.
        NAV.serviceWorker.addEventListener('controllerchange', () => {
          if (!przeladowanie) return;
          przeladowanie = false;
          cicho(() => WIN.location.reload());
        });

        return true;
      });
    },

    /** Ręczne sprawdzenie, czy na serwerze jest nowsza wersja. */
    async checkForUpdate() {
      if (!rejestracja) return false;
      return cichoAsync(() => rejestracja.update().then(() => true));
    },

    /**
     * @param {() => void} cb wołane, gdy czeka nowa wersja gry
     * @returns {() => void} funkcja odpinająca nasłuch
     */
    onUpdateAvailable(cb) {
      if (typeof cb !== 'function') return () => {};
      sluchaczeAktualizacji.add(cb);
      if (oczekujacy) cicho(() => cb(), undefined);
      return () => sluchaczeAktualizacji.delete(cb);
    },

    /** Czy czeka nowa wersja. */
    get updateReady() {
      return !!oczekujacy;
    },

    /**
     * Podmienia wersję gry i przeładowuje stronę.
     * Wywołuj świadomie — nie w trakcie lotu.
     * @returns {boolean} czy było co aktualizować
     */
    applyUpdate() {
      const worker = oczekujacy || (rejestracja && rejestracja.waiting);
      if (!worker) return false;
      przeladowanie = true;
      const ok = cicho(() => {
        worker.postMessage({ type: 'SKIP_WAITING' });
        return true;
      }, false);
      if (!ok) przeladowanie = false;
      return ok;
    },

    /* --------------------- instalacja --------------------- */

    /** Czy przeglądarka pozwala teraz wywołać okno instalacji. */
    get canInstall() {
      return !!zdarzenieInstalacji;
    },

    /** Czy gra jest już uruchomiona jako zainstalowana aplikacja. */
    get isStandalone() {
      return cicho(() => {
        if (NAV && NAV.standalone === true) return true; // Safari na iOS
        if (!WIN || !WIN.matchMedia) return false;
        return ['fullscreen', 'standalone', 'minimal-ui'].some(
          (m) => WIN.matchMedia(`(display-mode: ${m})`).matches
        );
      }, false);
    },

    /** Czy to iOS — tam instalacja jest wyłącznie ręczna. */
    get isIOS() {
      return czyIOS();
    },

    /**
     * Pokazuje systemowe okno instalacji (jeśli jest dostępne).
     * @returns {Promise<boolean>} czy gracz zainstalował grę
     */
    async promptInstall() {
      const zdarzenie = zdarzenieInstalacji;
      if (!zdarzenie) return false;
      zdarzenieInstalacji = null;

      const wynik = await cichoAsync(async () => {
        zdarzenie.prompt();
        const wybor = await zdarzenie.userChoice;
        return !!wybor && wybor.outcome === 'accepted';
      });

      powiadomOInstalacji();
      return wynik === true;
    },

    /** Nasłuch zmian dostępności instalacji. @returns {() => void} */
    onInstallAvailable(cb) {
      if (typeof cb !== 'function') return () => {};
      sluchaczeInstalacji.add(cb);
      return () => sluchaczeInstalacji.delete(cb);
    },

    /* --------------------- pełny ekran --------------------- */

    /**
     * Pełny ekran + próba zablokowania orientacji poziomej.
     * Musi być wywołane w reakcji na gest gracza (kliknięcie, dotyk).
     * @returns {Promise<boolean>}
     */
    async enterFullscreen(element) {
      const el = element || (DOC && DOC.documentElement);
      if (!el) return false;

      const ok = await cichoAsync(async () => {
        const fn =
          el.requestFullscreen ||
          el.webkitRequestFullscreen ||
          el.webkitRequestFullScreen ||
          el.mozRequestFullScreen ||
          el.msRequestFullscreen;
        if (!fn) return false;
        await fn.call(el, { navigationUI: 'hide' });
        return true;
      });

      // Blokada orientacji działa tylko w pełnym ekranie i tylko na Androidzie.
      await api.lockLandscape();
      return ok === true;
    },

    /** Próba zablokowania ekranu w poziomie — na iOS po prostu się nie uda. */
    async lockLandscape() {
      return cichoAsync(async () => {
        const o = WIN && WIN.screen ? WIN.screen.orientation : null;
        if (!o || typeof o.lock !== 'function') return false;
        await o.lock('landscape');
        return true;
      });
    },

    /** Wyjście z pełnego ekranu i zdjęcie blokady orientacji. */
    exitFullscreen() {
      cicho(() => {
        const o = WIN && WIN.screen ? WIN.screen.orientation : null;
        if (o && typeof o.unlock === 'function') o.unlock();
      });
      return cicho(() => {
        if (!DOC) return false;
        const fn =
          DOC.exitFullscreen ||
          DOC.webkitExitFullscreen ||
          DOC.webkitCancelFullScreen ||
          DOC.mozCancelFullScreen ||
          DOC.msExitFullscreen;
        if (!fn) return false;
        const wynik = fn.call(DOC);
        if (wynik && typeof wynik.catch === 'function') wynik.catch(() => {});
        return true;
      }, false);
    },

    /** Czy jesteśmy w trybie pełnoekranowym. */
    get isFullscreen() {
      return cicho(() => !!(DOC && (DOC.fullscreenElement || DOC.webkitFullscreenElement)), false);
    },

    /* --------------------- blokada wygaszania --------------------- */

    /**
     * Blokuje (lub zwalnia) wygaszanie ekranu na czas lotu.
     * Po powrocie do zakładki blokada jest przejmowana ponownie.
     * @param {boolean} [wlacz=true]
     * @returns {Promise<boolean>}
     */
    async keepAwake(wlacz = true) {
      chcemyBlokade = !!wlacz;

      if (!chcemyBlokade) {
        const sentinel = blokadaEkranu;
        blokadaEkranu = null;
        await cichoAsync(async () => {
          if (sentinel && typeof sentinel.release === 'function') await sentinel.release();
          return true;
        });
        return false;
      }

      if (!NAV || !NAV.wakeLock || typeof NAV.wakeLock.request !== 'function') return false;
      if (blokadaEkranu) return true;

      // Jednorazowo: po powrocie do zakładki blokada wygasa, trzeba ją odzyskać.
      if (!sluchaczWidocznosci && DOC && DOC.addEventListener) {
        sluchaczWidocznosci = true;
        cicho(() => {
          DOC.addEventListener('visibilitychange', () => {
            if (chcemyBlokade && !blokadaEkranu && DOC.visibilityState === 'visible') {
              api.keepAwake(true);
            }
          });
        });
      }

      const wynik = await cichoAsync(async () => {
        const sentinel = await NAV.wakeLock.request('screen');
        blokadaEkranu = sentinel;
        cicho(() => {
          sentinel.addEventListener('release', () => {
            if (blokadaEkranu === sentinel) blokadaEkranu = null;
          });
        });
        return true;
      });

      return wynik === true;
    },

    /** Czy blokada wygaszania jest aktywna. */
    get isAwake() {
      return !!blokadaEkranu;
    },

    /* --------------------- wibracje --------------------- */

    /**
     * Wibracja wg wzorca (liczba ms albo tablica ms).
     * Na iOS API nie istnieje — wywołanie jest wtedy bez efektu.
     */
    vibrate(wzorzec) {
      return cicho(() => {
        if (!NAV || typeof NAV.vibrate !== 'function') return false;
        if (DOC && DOC.visibilityState === 'hidden') return false;
        return NAV.vibrate(wzorzec) !== false;
      }, false);
    },

    haptics: {
      /**
       * Przyziemienie — im twardsze, tym mocniejszy wstrząs.
       * @param {number} [twardosc=0.5] 0 = muśnięcie, 1 = bardzo twarde
       */
      touchdown(twardosc = 0.5) {
        const t = Math.min(1, Math.max(0, Number(twardosc) || 0));
        const glowny = Math.round(22 + t * 110);
        // powyżej połowy skali dokładamy drugi, krótszy wstrząs — „odbicie"
        const wzorzec = t > 0.5 ? [glowny, 45, Math.round(glowny * 0.45)] : [glowny];
        return api.vibrate(wzorzec);
      },
      /** Ostrzeżenie (przeciągnięcie, schowane podwozie) — trzy impulsy. */
      warning() {
        return api.vibrate([35, 70, 35, 70, 35]);
      },
      /** Krótkie potwierdzenie dotknięcia przycisku. */
      click() {
        return api.vibrate(12);
      },
    },

    /* --------------------- baner instalacji --------------------- */

    /**
     * Dyskretny baner „Dodaj do ekranu głównego".
     * Na Androidzie wywołuje systemowe okno instalacji, na iOS pokazuje
     * instrukcję ręczną (Udostępnij → Do ekranu głównego).
     *
     * @param {HTMLElement} [container=document.body]
     * @returns {{destroy:()=>void, odswiez:()=>void}}
     */
    installPromptUi(container) {
      const pusty = { destroy() {}, odswiez() {} };
      if (!DOC || !DOC.createElement) return pusty;

      const rodzic = container || DOC.body;
      if (!rodzic || !rodzic.appendChild) return pusty;
      if (!wstrzyknijStyle()) return pusty;

      const iOS = czyIOS();

      /* --- czy baner w ogóle ma prawo się pokazać --- */
      function odrzuconyNiedawno() {
        return cicho(() => {
          const raw = WIN && WIN.localStorage ? WIN.localStorage.getItem(KLUCZ_BANER) : null;
          if (!raw) return false;
          const kiedy = Number(raw);
          if (!Number.isFinite(kiedy)) return false;
          return Date.now() - kiedy < ukryjBanerDni * 24 * 3600 * 1000;
        }, false);
      }

      function zapamietajOdrzucenie() {
        cicho(() => {
          if (WIN && WIN.localStorage) WIN.localStorage.setItem(KLUCZ_BANER, String(Date.now()));
        });
      }

      /* --- budowa drzewa DOM --- */
      const baner = DOC.createElement('div');
      baner.className = 'pwa-baner';
      baner.setAttribute('role', 'dialog');
      baner.setAttribute('aria-label', 'Instalacja gry');

      const ikona = DOC.createElement('img');
      ikona.className = 'pwa-ikona';
      ikona.src = `${BAZA}icons/icon-192.png`;
      ikona.alt = '';
      cicho(() => {
        ikona.addEventListener('error', () => {
          ikona.style.display = 'none';
        });
      });

      const tresc = DOC.createElement('div');
      tresc.className = 'pwa-tresc';

      const tytul = DOC.createElement('p');
      tytul.className = 'pwa-tytul';
      tytul.textContent = 'Dodaj do ekranu głównego';

      const opis = DOC.createElement('p');
      opis.className = 'pwa-opis';
      if (iOS) {
        opis.innerHTML =
          'Otwórz menu <b>Udostępnij</b>, a następnie wybierz <b>Do ekranu głównego</b> — gra ruszy bez internetu i na pełnym ekranie.';
      } else {
        opis.textContent = 'Graj na pełnym ekranie i bez internetu, jak w zwykłej aplikacji.';
      }

      tresc.appendChild(tytul);
      tresc.appendChild(opis);

      const akcje = DOC.createElement('div');
      akcje.className = 'pwa-akcje';

      const btnDodaj = DOC.createElement('button');
      btnDodaj.type = 'button';
      btnDodaj.className = 'pwa-btn';
      btnDodaj.textContent = 'DODAJ';
      if (iOS) btnDodaj.style.display = 'none';

      const btnZamknij = DOC.createElement('button');
      btnZamknij.type = 'button';
      btnZamknij.className = 'pwa-zamknij';
      btnZamknij.setAttribute('aria-label', 'Zamknij');
      btnZamknij.textContent = '×';

      akcje.appendChild(btnDodaj);
      akcje.appendChild(btnZamknij);

      baner.appendChild(ikona);
      baner.appendChild(tresc);
      baner.appendChild(akcje);

      let zamkniety = false;
      let dolaczony = false;

      function pokaz() {
        cicho(() => {
          if (!dolaczony) {
            rodzic.appendChild(baner);
            dolaczony = true;
          }
          // wymuszenie przeliczenia stylu, żeby zadziałało przejście
          void baner.offsetWidth;
          baner.classList.add('pwa-widoczny');
        });
      }

      function ukryj() {
        cicho(() => baner.classList.remove('pwa-widoczny'));
      }

      function odswiez() {
        if (zamkniety) return;
        const warto = !api.isStandalone && !odrzuconyNiedawno() && (api.canInstall || iOS);
        if (warto) pokaz();
        else ukryj();
      }

      cicho(() => {
        btnDodaj.addEventListener('click', async () => {
          api.haptics.click();
          ukryj();
          const zainstalowano = await api.promptInstall();
          if (!zainstalowano) zapamietajOdrzucenie();
        });

        btnZamknij.addEventListener('click', () => {
          zamkniety = true;
          zapamietajOdrzucenie();
          ukryj();
        });
      });

      const uchwyt = {
        odswiez,
        destroy() {
          banery.delete(uchwyt);
          cicho(() => {
            if (baner.parentNode) baner.parentNode.removeChild(baner);
          });
        },
      };
      banery.add(uchwyt);

      // Na iOS baner pokazujemy z opóźnieniem — niech gracz najpierw zobaczy menu.
      cicho(() => {
        if (iOS && WIN && WIN.setTimeout) WIN.setTimeout(odswiez, 2500);
        else odswiez();
      });

      return uchwyt;
    },
  };

  /* ---------------------------------------------------------------- */
  /*  Nasłuchy globalne                                                */
  /* ---------------------------------------------------------------- */

  cicho(() => {
    if (!WIN || !WIN.addEventListener) return;

    WIN.addEventListener('beforeinstallprompt', (e) => {
      // Blokujemy domyślny pasek przeglądarki — zapraszamy do instalacji sami.
      cicho(() => e.preventDefault());
      zdarzenieInstalacji = e;
      powiadomOInstalacji();
    });

    WIN.addEventListener('appinstalled', () => {
      zdarzenieInstalacji = null;
      powiadomOInstalacji();
    });
  });

  return api;
}

export default createPwa;
