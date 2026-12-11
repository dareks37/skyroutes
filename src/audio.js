/**
 * audio.js — warstwa dźwiękowa symulatora, w całości SYNTEZOWANA przez Web Audio API.
 *
 * Zero plików audio: wszystko powstaje w locie z oscylatorów, szumu z AudioBuffer
 * i filtrów. Dzięki temu gra działa offline i nie waży ani kilobajta więcej.
 *
 * Architektura grafu:
 *
 *   [silniki] ─┐
 *   [wiatr]   ─┤
 *   [toczenie]─┼─> masterGain ─> DynamicsCompressor ─> destination
 *   [hamulce] ─┤
 *   [zdarzenia]┘
 *
 * Zasady:
 *  - jeden AudioContext, tworzony LENIWIE (polityka autoplay przeglądarek),
 *  - węzły ciągłe (silnik, wiatr, toczenie) powstają RAZ i są tylko modulowane,
 *  - wszystkie zmiany parametrów przez setTargetAtTime / linearRampToValueAtTime,
 *    żeby nie było klików i trzasków,
 *  - dźwięki jednorazowe sprzątają się same (onended -> disconnect).
 *
 * Użycie:
 *   import { createAudio } from './audio.js';
 *   const audio = createAudio();
 *   await audio.unlock();                 // po pierwszym geście użytkownika
 *   audio.setAircraft(spec);
 *   audio.update(dt, flight, info);       // co klatkę
 */

/* ================================================================== */
/*  Stałe i pomocnicze                                                */
/* ================================================================== */

const STORAGE_KEY = 'skyroutes.audio';

const M_TO_FT = 3.28084;

/** Progi zapowiedzi wysokości przy lądowaniu [ft]. */
const CALLOUT_FEET = [500, 100, 50, 40, 30, 20, 10];

/** Powyżej tej wysokości AGL zapowiedzi kasują się i mogą zagrać ponownie. */
const CALLOUT_RESET_FT = 1000;

/** Polskie teksty zapowiedzi — używane tylko w opcjonalnym trybie SpeechSynthesis. */
const CALLOUT_WORDS = {
  500: 'pięćset',
  100: 'sto',
  50: 'pięćdziesiąt',
  40: 'czterdzieści',
  30: 'trzydzieści',
  20: 'dwadzieścia',
  10: 'dziesięć',
};

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** Liniowa interpolacja. */
function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Deterministyczny pseudolosowy szum wartościowy z liczby całkowitej. */
function hash01(n) {
  let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/* ================================================================== */
/*  Generatory buforów szumu                                          */
/* ================================================================== */

/** Szum biały — podstawa wiatru i uderzeń. */
function makeWhiteNoise(ctx, seconds = 2) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * Szum różowy (-3 dB/oktawę) metodą Paula Kellета — cieplejszy, „silnikowy".
 * Daje rdzeń dźwięku turbiny bez syczenia typowego dla szumu białego.
 */
function makePinkNoise(ctx, seconds = 3) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    d[i] = clamp(d[i], -1, 1);
  }
  return buf;
}

/** Szum brązowy — niskie dudnienie kół na pasie. */
function makeBrownNoise(ctx, seconds = 3) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    d[i] = clamp(last * 3.5, -1, 1);
  }
  return buf;
}

/* ================================================================== */
/*  Główna fabryka                                                    */
/* ================================================================== */

/**
 * @returns {object} obiekt audio zgodny z kontraktem opisanym w docs/integracja-audio.md
 */
export function createAudio() {
  /* ---------- odczyt preferencji ---------- */
  let enabled = true;
  let volume = 0.8;
  let voiceCallouts = false;

  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const saved = JSON.parse(raw);
      if (typeof saved.volume === 'number' && isFinite(saved.volume)) {
        volume = clamp(saved.volume, 0, 1);
      }
      if (typeof saved.enabled === 'boolean') enabled = saved.enabled;
      if (typeof saved.voice === 'boolean') voiceCallouts = saved.voice;
    }
  } catch (e) {
    /* prywatny tryb przeglądarki albo zepsuty JSON — lecimy z domyślnymi */
  }

  function savePrefs() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ enabled, volume, voice: voiceCallouts })
      );
    } catch (e) {
      /* brak miejsca lub zablokowany storage — ignorujemy */
    }
  }

  /* ---------- stan modułu ---------- */
  let ctx = null;          // AudioContext (leniwie)
  let available = true;    // false = brak Web Audio, moduł milczy
  let started = false;     // czy graf ciągły już zbudowany
  let disposed = false;

  let spec = null;         // specyfikacja samolotu
  let enginePairs = 2;     // liczba par silników (z spec.engines.positions)
  let engineCount = 4;     // liczba silników

  // Bufory szumu (tworzone raz przy budowie grafu)
  let bufWhite = null;
  let bufPink = null;
  let bufBrown = null;

  // Węzły magistrali
  let master = null;       // GainNode — główna głośność (preferencja użytkownika)
  let duck = null;         // GainNode — płynne wyciszanie (pauza / zakładka w tle / timewarp)
  let comp = null;         // DynamicsCompressor

  // Warstwa: silniki
  let engNoiseSrc = null;
  let engNoiseFilter = null;
  let engNoiseGain = null;
  let engToneGain = null;
  let engBus = null;
  const engOscs = [];      // [{ osc, gain, ratio, detune }]

  // Warstwa: wiatr / opływ
  let windSrc = null;
  let windFilter = null;
  let windGain = null;
  let windHiss = null;     // dodatkowe pasmo wysokie przy dużych prędkościach

  // Warstwa: toczenie po pasie
  let rollSrc = null;
  let rollFilter = null;
  let rollGain = null;
  let rollLfo = null;      // modulacja prędkością (dudnienie kół)
  let rollLfoGain = null;

  // Warstwa: hamulce / rewers
  let brakeSrc = null;
  let brakeFilter = null;
  let brakeGain = null;

  // Warstwa: ostrzeżenia (klakson pulsujący)
  let warnOsc = null;
  let warnGate = null;     // bramka pulsowania
  let warnGain = null;     // poziom ostrzeżenia

  /* ---------- stan dynamiczny ---------- */
  let warnMode = 'none';   // 'none' | 'stall' | 'terrain'
  let warnPhase = 0;       // faza pulsowania klaksonu
  let rollDistance = 0;    // przebyty dystans po pasie — wyzwala stuki
  let nextBumpAt = 0;      // dystans następnego stuku [m]
  let bumpIndex = 0;       // deterministyczny licznik nierówności
  const firedCallouts = new Set(); // progi zapowiedzi odtworzone w tym podejściu
  let aboveResetAlt = true;        // czy od ostatniego resetu byliśmy wysoko

  /* ---------- diagnostyka wycieków (używana przez testy) ---------- */
  const stats = { created: 0, disconnected: 0, oneShots: 0 };

  /* ================================================================ */
  /*  Budowa grafu                                                    */
  /* ================================================================ */

  function ensureContext() {
    if (!available || disposed) return false;
    if (ctx) return true;

    const AC =
      (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) ||
      (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));

    if (!AC) {
      // Stara przeglądarka bez Web Audio — moduł grzecznie się wyłącza.
      available = false;
      return false;
    }

    try {
      ctx = new AC();
    } catch (e) {
      available = false;
      return false;
    }
    return true;
  }

  /** Rejestruje węzeł do statystyk i zwraca go. */
  function track(node) {
    stats.created++;
    return node;
  }

  /** Bezpieczne rozłączenie węzła (z licznikiem do testów wycieków). */
  function kill(node) {
    if (!node) return;
    try {
      node.disconnect();
    } catch (e) {
      /* już rozłączony */
    }
    stats.disconnected++;
  }

  /** Bezpieczne zatrzymanie źródła. */
  function stopSource(node, when) {
    if (!node || typeof node.stop !== 'function') return;
    try {
      node.stop(when);
    } catch (e) {
      /* już zatrzymane */
    }
  }

  /** Płynne ustawienie parametru — nigdy skokiem, żeby nie strzelało. */
  function ramp(param, value, tau = 0.08) {
    if (!param) return;
    const v = isFinite(value) ? value : 0;
    try {
      param.setTargetAtTime(v, ctx.currentTime, Math.max(0.005, tau));
    } catch (e) {
      try {
        param.value = v;
      } catch (e2) {
        /* atrapa bez setterów */
      }
    }
  }

  /** Zapętlone źródło szumu podpięte pod łańcuch. */
  function makeNoiseSource(buffer, playbackRate = 1) {
    const src = track(ctx.createBufferSource());
    src.buffer = buffer;
    src.loop = true;
    if (src.playbackRate) src.playbackRate.value = playbackRate;
    return src;
  }

  /** Buduje cały graf ciągły. Wywoływane raz, po unlock(). */
  function buildGraph() {
    if (started || !ensureContext()) return;
    started = true;

    bufWhite = makeWhiteNoise(ctx, 2);
    bufPink = makePinkNoise(ctx, 3);
    bufBrown = makeBrownNoise(ctx, 3);

    /* --- magistrala --- */
    comp = track(ctx.createDynamicsCompressor());
    // Kompresor pilnuje, żeby ostrzeżenia i uderzenia nie zagłuszyły reszty.
    if (comp.threshold) comp.threshold.value = -18;
    if (comp.knee) comp.knee.value = 24;
    if (comp.ratio) comp.ratio.value = 7;
    if (comp.attack) comp.attack.value = 0.004;
    if (comp.release) comp.release.value = 0.22;
    comp.connect(ctx.destination);

    duck = track(ctx.createGain());
    duck.gain.value = 1;
    duck.connect(comp);

    master = track(ctx.createGain());
    master.gain.value = enabled ? volume : 0;
    master.connect(duck);

    buildEngines();
    buildWind();
    buildRoll();
    buildBrakes();
    buildWarning();

    applyAircraft();
  }

  /* ---------------- SILNIKI ---------------- */

  function buildEngines() {
    engBus = track(ctx.createGain());
    engBus.gain.value = 1;
    engBus.connect(master);

    // rdzeń: szum różowy przez lowpass (jasność rośnie z obrotami)
    engNoiseSrc = makeNoiseSource(bufPink, 1);
    engNoiseFilter = track(ctx.createBiquadFilter());
    engNoiseFilter.type = 'lowpass';
    engNoiseFilter.frequency.value = 300;
    if (engNoiseFilter.Q) engNoiseFilter.Q.value = 0.9;

    engNoiseGain = track(ctx.createGain());
    engNoiseGain.gain.value = 0;

    engNoiseSrc.connect(engNoiseFilter);
    engNoiseFilter.connect(engNoiseGain);
    engNoiseGain.connect(engBus);
    try {
      engNoiseSrc.start();
    } catch (e) {
      /* atrapa */
    }

    // tony: 3 oscylatory o różnych harmonicznych + lekki detune (dudnienie)
    engToneGain = track(ctx.createGain());
    engToneGain.gain.value = 0;
    engToneGain.connect(engBus);

    const defs = [
      { type: 'sawtooth', ratio: 1, level: 0.55, detune: -7 },
      { type: 'triangle', ratio: 2, level: 0.35, detune: 9 },
      { type: 'sawtooth', ratio: 3.02, level: 0.18, detune: 14 },
    ];

    for (const d of defs) {
      const osc = track(ctx.createOscillator());
      osc.type = d.type;
      if (osc.frequency) osc.frequency.value = 60 * d.ratio;
      if (osc.detune) osc.detune.value = d.detune;

      const g = track(ctx.createGain());
      g.gain.value = d.level;

      osc.connect(g);
      g.connect(engToneGain);
      try {
        osc.start();
      } catch (e) {
        /* atrapa */
      }
      engOscs.push({ osc, gain: g, ratio: d.ratio, detune: d.detune });
    }
  }

  /* ---------------- WIATR ---------------- */

  function buildWind() {
    windSrc = makeNoiseSource(bufWhite, 1);

    windFilter = track(ctx.createBiquadFilter());
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    if (windFilter.Q) windFilter.Q.value = 0.7;

    windGain = track(ctx.createGain());
    windGain.gain.value = 0;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);

    // osobne, cichsze pasmo wysokie — „świst" przy dużych prędkościach
    windHiss = track(ctx.createBiquadFilter());
    windHiss.type = 'highpass';
    windHiss.frequency.value = 2500;
    windGain.connect(windHiss);
    windHiss.connect(master);

    try {
      windSrc.start();
    } catch (e) {
      /* atrapa */
    }
  }

  /* ---------------- TOCZENIE PO PASIE ---------------- */

  function buildRoll() {
    rollSrc = makeNoiseSource(bufBrown, 1);

    rollFilter = track(ctx.createBiquadFilter());
    rollFilter.type = 'lowpass';
    rollFilter.frequency.value = 160;
    if (rollFilter.Q) rollFilter.Q.value = 1.1;

    rollGain = track(ctx.createGain());
    rollGain.gain.value = 0;

    rollSrc.connect(rollFilter);
    rollFilter.connect(rollGain);
    rollGain.connect(master);

    // powolna modulacja amplitudy = wrażenie obracających się kół
    rollLfo = track(ctx.createOscillator());
    rollLfo.type = 'sine';
    if (rollLfo.frequency) rollLfo.frequency.value = 3;
    rollLfoGain = track(ctx.createGain());
    rollLfoGain.gain.value = 0;
    rollLfo.connect(rollLfoGain);
    rollLfoGain.connect(rollGain.gain);

    try {
      rollSrc.start();
      rollLfo.start();
    } catch (e) {
      /* atrapa */
    }
  }

  /* ---------------- HAMULCE / REWERS ---------------- */

  function buildBrakes() {
    brakeSrc = makeNoiseSource(bufWhite, 1);

    brakeFilter = track(ctx.createBiquadFilter());
    brakeFilter.type = 'bandpass';
    brakeFilter.frequency.value = 900;
    if (brakeFilter.Q) brakeFilter.Q.value = 0.8;

    brakeGain = track(ctx.createGain());
    brakeGain.gain.value = 0;

    brakeSrc.connect(brakeFilter);
    brakeFilter.connect(brakeGain);
    brakeGain.connect(master);

    try {
      brakeSrc.start();
    } catch (e) {
      /* atrapa */
    }
  }

  /* ---------------- OSTRZEŻENIA ---------------- */

  function buildWarning() {
    warnOsc = track(ctx.createOscillator());
    warnOsc.type = 'square';
    if (warnOsc.frequency) warnOsc.frequency.value = 400;

    warnGate = track(ctx.createGain());
    warnGate.gain.value = 0;

    warnGain = track(ctx.createGain());
    warnGain.gain.value = 0.16;

    warnOsc.connect(warnGate);
    warnGate.connect(warnGain);
    warnGain.connect(master);

    try {
      warnOsc.start();
    } catch (e) {
      /* atrapa */
    }
  }

  /* ================================================================ */
  /*  Dobór barwy do typu samolotu                                    */
  /* ================================================================ */

  /**
   * Charakterystyka silnika zależna od liczby silników i masy.
   * Więcej silników -> niższa częstotliwość bazowa i gęstszy, cięższy ton.
   */
  function engineProfile() {
    const pairs = enginePairs;
    const mass = spec && spec.perf ? spec.perf.mass : 200000;

    // An-225 (6 silników, 600 t) -> ~26 Hz, B737 (2 silniki, 70 t) -> ~52 Hz
    const byPairs = 62 - pairs * 11;
    const byMass = 58 - clamp(mass / 20000, 0, 30);
    const base = clamp(lerp(byPairs, byMass, 0.5), 20, 70);

    return {
      baseHz: base,
      // gęstość szumu: im więcej silników, tym więcej „masy" w rdzeniu
      noiseLevel: clamp(0.12 + pairs * 0.045, 0.1, 0.32),
      toneLevel: clamp(0.11 - pairs * 0.012, 0.05, 0.12),
      // jasność filtra: duże silniki brzmią ciemniej
      filterLo: 180 + (3 - pairs) * 40,
      filterHi: 2400 + (3 - pairs) * 500,
      // rozjazd detune rośnie z liczbą silników = naturalne dudnienie
      spread: 4 + pairs * 4,
    };
  }

  function applyAircraft() {
    if (!started || !engOscs.length) return;
    const p = engineProfile();
    for (let i = 0; i < engOscs.length; i++) {
      const e = engOscs[i];
      if (e.osc.detune) {
        // naprzemienny rozjazd stroju -> powolne dudnienie między „silnikami"
        ramp(e.osc.detune, (i % 2 === 0 ? -1 : 1) * p.spread * (1 + i * 0.35), 0.2);
      }
    }
    if (rollLfo && rollLfo.frequency) {
      // większe koła = wolniejszy obrót
      ramp(rollLfo.frequency, enginePairs >= 3 ? 2.2 : 3.4, 0.3);
    }
  }

  /* ================================================================ */
  /*  Dźwięki jednorazowe                                             */
  /* ================================================================ */

  /**
   * Krótki impuls szumu z obwiednią ADSR-lite.
   * @param {object} o {buffer, freq, q, type, gain, attack, decay, rate}
   */
  function burst(o) {
    if (!started || !enabled || !ctx) return;
    const t0 = ctx.currentTime;
    const attack = o.attack ?? 0.004;
    const decay = o.decay ?? 0.2;

    const src = track(ctx.createBufferSource());
    src.buffer = o.buffer || bufWhite;
    src.loop = false;
    if (src.playbackRate && o.rate) src.playbackRate.value = o.rate;

    const f = track(ctx.createBiquadFilter());
    f.type = o.type || 'bandpass';
    if (f.frequency) f.frequency.value = o.freq ?? 500;
    if (f.Q) f.Q.value = o.q ?? 1;

    const g = track(ctx.createGain());
    g.gain.value = 0.0001;

    src.connect(f);
    f.connect(g);
    g.connect(master);

    try {
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0002, o.gain ?? 0.2), t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    } catch (e) {
      /* atrapa bez automatyzacji */
    }

    // opadanie częstotliwości filtra — „ślizg" opony
    if (o.freqEnd && f.frequency && f.frequency.exponentialRampToValueAtTime) {
      try {
        f.frequency.setValueAtTime(o.freq ?? 500, t0);
        f.frequency.exponentialRampToValueAtTime(Math.max(40, o.freqEnd), t0 + attack + decay);
      } catch (e) {
        /* atrapa */
      }
    }

    const stopAt = t0 + attack + decay + 0.05;
    stopSource(src, stopAt);
    stats.oneShots++;

    armCleanup(src, [src, f, g], (stopAt - t0) * 1000);
  }

  /**
   * Krótki ton (ćwierknięcie / klik). Używany przez zapowiedzi i UI.
   * @param {object} o {freq, freqEnd, dur, gain, type, delay}
   */
  function blip(o) {
    if (!started || !enabled || !ctx) return;
    const delay = o.delay ?? 0;
    const t0 = ctx.currentTime + delay;
    const dur = o.dur ?? 0.09;
    const peak = Math.max(0.0002, o.gain ?? 0.12);

    const osc = track(ctx.createOscillator());
    osc.type = o.type || 'sine';
    if (osc.frequency) osc.frequency.value = o.freq ?? 880;

    const g = track(ctx.createGain());
    g.gain.value = 0.0001;

    osc.connect(g);
    g.connect(master);

    try {
      if (o.freqEnd && osc.frequency.linearRampToValueAtTime) {
        osc.frequency.setValueAtTime(o.freq ?? 880, t0);
        osc.frequency.linearRampToValueAtTime(o.freqEnd, t0 + dur);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.012, dur * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    } catch (e) {
      /* atrapa */
    }

    try {
      osc.start(t0);
    } catch (e) {
      /* atrapa */
    }
    const stopAt = t0 + dur + 0.03;
    stopSource(osc, stopAt);
    stats.oneShots++;

    armCleanup(osc, [osc, g], (stopAt - ctx.currentTime) * 1000);
  }

  /**
   * Sprzątanie dźwięku jednorazowego. Uruchamia się przez `onended` źródła,
   * a gdyby implementacja (albo atrapa w testach) go nie wywołała — przez
   * zapasowy timer. Flaga `done` gwarantuje, że rozłączamy dokładnie raz.
   */
  const pendingCleanups = new Set();

  function armCleanup(source, nodes, ms) {
    let done = false;
    const entry = {
      run() {
        if (done) return;
        done = true;
        pendingCleanups.delete(entry);
        if (entry.timer !== null && typeof clearTimeout === 'function') {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        for (const n of nodes) kill(n);
      },
      timer: null,
    };

    pendingCleanups.add(entry);
    source.onended = entry.run;

    if (typeof setTimeout === 'function') {
      entry.timer = setTimeout(entry.run, Math.max(20, ms + 80));
    }
  }

  /* ================================================================ */
  /*  Aktualizacja warstw ciągłych                                    */
  /* ================================================================ */

  function updateEngines(dt, flight, info) {
    if (!engToneGain) return;

    const p = engineProfile();
    const spool = clamp(flight.spool ?? 0, 0, 1);

    // Wysokość tonu rośnie z obrotami; przy timewarp lekko w górę (przewijanie).
    const warpPitch = info.timewarp > 1 ? 1 + Math.min(0.22, (info.timewarp - 1) * 0.06) : 1;
    // Silnik nigdy nie stoi całkiem — bieg jałowy to ~12% obrotów.
    const rpm = 0.12 + spool * 0.88;
    // Dolny limit 24 Hz: niżej głośniki laptopów i telefonów i tak nic nie oddadzą,
    // a sam ruch membrany słychać jako nieprzyjemne trzaski.
    const hz = Math.max(24, p.baseHz * (0.55 + rpm * 0.95) * warpPitch);

    for (const e of engOscs) {
      if (e.osc.frequency) ramp(e.osc.frequency, hz * e.ratio, 0.12);
    }

    // jasność rdzenia: od ciemnego warkotu do pełnego ryku
    ramp(engNoiseFilter.frequency, lerp(p.filterLo, p.filterHi, Math.pow(rpm, 1.4)), 0.15);

    // głośność: na ziemi i z przodu kabiny ciszej niż w locie z pełnym ciągiem
    const inCockpit = isCockpit(info.cameraMode);
    const camMul = inCockpit ? 0.65 : 1;

    ramp(engNoiseGain.gain, p.noiseLevel * (0.18 + rpm * 0.82) * camMul, 0.18);
    ramp(engToneGain.gain, p.toneLevel * (0.12 + rpm * 0.88) * camMul, 0.18);
  }

  function updateWind(dt, flight, info) {
    if (!windGain) return;

    const maxSpeed = (spec && spec.perf && spec.perf.maxSpeed) || 250;
    const v = clamp((flight.speed ?? 0) / maxSpeed, 0, 1.4);
    const v2 = v * v; // głośność rośnie z kwadratem prędkości

    // W kokpicie opływ słychać wyraźnie; z zewnątrz jest tłem.
    const camMul = isCockpit(info.cameraMode) ? 1.0 : 0.45;

    ramp(windGain.gain, clamp(v2 * 0.42, 0, 0.42) * camMul, 0.2);
    ramp(windFilter.frequency, lerp(260, 1900, clamp(v, 0, 1)), 0.25);
    if (windFilter.Q) ramp(windFilter.Q, lerp(0.6, 1.6, clamp(v, 0, 1)), 0.3);
  }

  function updateRoll(dt, flight, info) {
    if (!rollGain) return;

    const onGround = !!flight.onGround;
    const speed = flight.speed ?? 0;

    if (!onGround || speed <= 1) {
      ramp(rollGain.gain, 0, 0.12);
      if (rollLfoGain) ramp(rollLfoGain.gain, 0, 0.12);
      rollDistance = 0;
      nextBumpAt = 0;
      return;
    }

    const maxSpeed = (spec && spec.perf && spec.perf.maxSpeed) || 250;
    const v = clamp(speed / (maxSpeed * 0.45), 0, 1);

    ramp(rollGain.gain, 0.06 + v * 0.3, 0.12);
    ramp(rollFilter.frequency, lerp(90, 340, v), 0.15);
    if (rollLfo && rollLfo.frequency) ramp(rollLfo.frequency, lerp(1.5, 11, v), 0.15);
    if (rollLfoGain) ramp(rollLfoGain.gain, 0.03 + v * 0.07, 0.15);

    /* --- stuki na nierównościach: deterministycznie co pewien dystans --- */
    rollDistance += speed * dt;
    if (nextBumpAt <= 0) nextBumpAt = 18 + hash01(bumpIndex) * 24;

    while (rollDistance >= nextBumpAt) {
      rollDistance -= nextBumpAt;
      bumpIndex++;
      const r = hash01(bumpIndex * 7.13);
      burst({
        buffer: bufBrown,
        type: 'lowpass',
        freq: 120 + r * 160,
        q: 1.2,
        gain: (0.05 + r * 0.07) * (0.35 + v * 0.65),
        attack: 0.002,
        decay: 0.055 + r * 0.04,
      });
      nextBumpAt = 18 + hash01(bumpIndex) * 24;
    }
  }

  function updateBrakes(dt, flight) {
    if (!brakeGain) return;
    const active = !!flight.brakes && !!flight.onGround && (flight.speed ?? 0) > 10;
    const maxSpeed = (spec && spec.perf && spec.perf.maxSpeed) || 250;
    const v = clamp((flight.speed ?? 0) / (maxSpeed * 0.5), 0, 1);

    ramp(brakeGain.gain, active ? 0.05 + v * 0.14 : 0, active ? 0.08 : 0.25);
    if (active) ramp(brakeFilter.frequency, lerp(600, 1600, v), 0.2);
  }

  function updateWarnings(dt, flight, info) {
    if (!warnGate) return;

    // Teren: nisko, opadamy szybko, bez podwozia albo bardzo blisko ziemi.
    const agl = flight.altitudeAGL ?? 9999;
    const vs = flight.verticalSpeed ?? 0;
    const terrain =
      !flight.onGround && agl < 150 && vs < -4 && (!flight.gearDown || agl < 60);

    let mode = 'none';
    if (terrain) mode = 'terrain';
    else if (flight.stalled) mode = 'stall';

    warnMode = mode;

    if (mode === 'none') {
      ramp(warnGate.gain, 0, 0.06);
      warnPhase = 0;
      return;
    }

    // stall: ~4 Hz, 400 Hz. terrain: ~7 Hz, wyżej i natarczywiej.
    const rate = mode === 'terrain' ? 7 : 4;
    const freq = mode === 'terrain' ? 620 : 400;

    if (warnOsc && warnOsc.frequency) ramp(warnOsc.frequency, freq, 0.04);

    warnPhase += dt * rate;
    const on = warnPhase % 1 < 0.5;
    // Poziom celowo niski — kompresor na masterze i tak przyduszy resztę.
    ramp(warnGate.gain, on ? 1 : 0, 0.012);
    ramp(warnGain.gain, mode === 'terrain' ? 0.2 : 0.14, 0.1);
  }

  /* ================================================================ */
  /*  Zapowiedzi wysokości                                            */
  /* ================================================================ */

  /**
   * Sygnał dla progu wysokości. Bez plików z głosem — każdy próg to
   * ćwierknięcie o pół tonu niższe od poprzedniego, a „50" ma wyraźnie
   * inny, dwutonowy charakter, żeby dało się je rozpoznać bez patrzenia.
   */
  function playCallout(ft) {
    const idx = CALLOUT_FEET.indexOf(ft);
    const semitone = Math.pow(2, -idx / 12); // każdy kolejny próg pół tonu niżej
    const base = 1320 * semitone;

    if (voiceCallouts && speakCallout(ft)) return;

    if (ft === 50) {
      // próg „50" — dwutonowy gong, zupełnie inna sylwetka dźwięku
      blip({ freq: base * 1.5, freqEnd: base * 1.5, dur: 0.11, gain: 0.17, type: 'triangle' });
      blip({ freq: base, freqEnd: base, dur: 0.16, gain: 0.15, type: 'triangle', delay: 0.1 });
      return;
    }

    if (ft === 500) {
      // wejście w fazę minimów — podwójne, spokojne ćwierknięcie
      blip({ freq: base, dur: 0.1, gain: 0.13, type: 'sine' });
      blip({ freq: base, dur: 0.1, gain: 0.13, type: 'sine', delay: 0.14 });
      return;
    }

    if (ft === 10) {
      // ostatni próg — opadający „świst" przyziemienia
      blip({ freq: base, freqEnd: base * 0.72, dur: 0.22, gain: 0.16, type: 'sine' });
      return;
    }

    blip({ freq: base, dur: 0.1, gain: 0.13, type: 'sine' });
  }

  /**
   * Opcjonalna ścieżka głosowa przez SpeechSynthesis API (domyślnie wyłączona).
   * @returns {boolean} true gdy udało się zlecić wypowiedź
   */
  function speakCallout(ft) {
    try {
      if (typeof window === 'undefined' || !window.speechSynthesis) return false;
      const Utt = window.SpeechSynthesisUtterance;
      if (!Utt) return false;

      const u = new Utt(CALLOUT_WORDS[ft] || String(ft));
      u.lang = 'pl-PL';
      u.rate = 1.15;
      u.volume = clamp(volume, 0, 1);

      const voices = window.speechSynthesis.getVoices
        ? window.speechSynthesis.getVoices()
        : [];
      const pl = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pl'));
      if (pl) u.voice = pl;

      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      return false;
    }
  }

  function updateCallouts(flight) {
    const aglFt = (flight.altitudeAGL ?? 0) * M_TO_FT;

    // reset podejścia: po wzniesieniu powyżej 1000 ft progi znów się uzbrajają
    if (aglFt > CALLOUT_RESET_FT) {
      if (!aboveResetAlt) {
        firedCallouts.clear();
        aboveResetAlt = true;
      }
      return;
    }
    aboveResetAlt = false;

    // zapowiedzi tylko przy wysuniętym podwoziu i w locie (nie podczas rozbiegu)
    if (!flight.gearDown || flight.onGround) return;
    if ((flight.verticalSpeed ?? 0) > 0.5) return; // musimy opadać

    for (const ft of CALLOUT_FEET) {
      if (firedCallouts.has(ft)) continue;
      if (aglFt <= ft) {
        firedCallouts.add(ft);
        playCallout(ft);
      }
    }
  }

  /* ================================================================ */
  /*  Wyciszanie: pauza, zakładka w tle, timewarp                     */
  /* ================================================================ */

  function isCockpit(cameraMode) {
    if (!cameraMode) return false;
    const m = String(cameraMode).toLowerCase();
    return m === 'cockpit' || m.indexOf('kokpit') >= 0;
  }

  function updateDuck(info) {
    if (!duck) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    let target = 1;

    if (info.paused || hidden) target = 0;
    else if (info.timewarp > 1) target = clamp(1 - (info.timewarp - 1) * 0.12, 0.45, 1);

    ramp(duck.gain, target, info.paused || hidden ? 0.08 : 0.2);
  }

  /* ================================================================ */
  /*  API publiczne                                                   */
  /* ================================================================ */

  /**
   * iOS traktuje dźwięk ze strony jak dzwonek, więc PRZEŁĄCZNIK CISZY na boku
   * iPhone'a wycisza całą grę — nawet przy odkręconej głośności.
   * `navigator.audioSession` (iOS 16.4+) pozwala zadeklarować, że to
   * odtwarzanie multimediów; wtedy przełącznik przestaje obowiązywać.
   */
  function claimPlaybackSession() {
    try {
      if (typeof navigator !== 'undefined' && navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
    } catch (e) {
      /* nieobsługiwane — zostaje przełącznik ciszy */
    }
  }

  /**
   * Safari uznaje kontekst za odblokowany dopiero wtedy, gdy w trakcie gestu
   * coś faktycznie zabrzmi. Samo `resume()` bywa za mało. Puszczamy jedną
   * próbkę ciszy — niesłyszalną, ale wybudzającą sprzęt.
   */
  function primeWithSilence() {
    try {
      if (!ctx || typeof ctx.createBuffer !== 'function') return;
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
      src.connect(ctx.destination);
      if (typeof src.start === 'function') src.start(0);
    } catch (e) {
      /* to tylko próba wybudzenia */
    }
  }

  /** Odblokowanie kontekstu po pierwszym geście użytkownika. */
  async function unlock() {
    if (disposed || !ensureContext()) return false;
    claimPlaybackSession();
    buildGraph();
    primeWithSilence();
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await ctx.resume();
      }
    } catch (e) {
      /* przeglądarka odmówiła — spróbujemy przy następnym geście */
    }

    // Na iOS pierwsze `resume()` potrafi zostać odrzucone mimo gestu.
    // Podpinamy ponowną próbę przy następnym dotknięciu ekranu i odpinamy ją,
    // gdy tylko kontekst ruszy.
    if (ctx && ctx.state !== 'running' && typeof document !== 'undefined') {
      const retry = () => {
        claimPlaybackSession();
        primeWithSilence();
        if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          ctx.resume().catch(() => {});
        }
        if (!ctx || ctx.state === 'running') {
          document.removeEventListener('touchend', retry);
          document.removeEventListener('pointerup', retry);
        }
      };
      document.addEventListener('touchend', retry);
      document.addEventListener('pointerup', retry);
    }

    applyVolume();
    return true;
  }

  function applyVolume() {
    if (!master) return;
    ramp(master.gain, enabled ? volume : 0, 0.12);
  }

  /** Dobiera barwę silnika do typu samolotu. */
  function setAircraft(aircraftSpec) {
    spec = aircraftSpec || null;
    const positions = spec && spec.engines && spec.engines.positions;
    enginePairs = Array.isArray(positions) && positions.length ? positions.length : 2;
    engineCount = enginePairs * 2;
    resetFlightState();
    applyAircraft();
  }

  /** Czyści stan zależny od pojedynczego lotu (zapowiedzi, stuki, ostrzeżenia). */
  function resetFlightState() {
    firedCallouts.clear();
    aboveResetAlt = true;
    rollDistance = 0;
    nextBumpAt = 0;
    bumpIndex = 0;
    warnMode = 'none';
    warnPhase = 0;
  }

  /**
   * Aktualizacja co klatkę.
   * @param {number} dt czas rzeczywistej klatki [s]
   * @param {object} flight instancja FlightModel
   * @param {object} info { paused, timewarp, cameraMode, distToRunwayThreshold }
   */
  function update(dt, flight, info) {
    if (!available || disposed || !started || !ctx) return;
    if (!flight) {
      // brak lotu (menu / wynik) — wszystko płynnie do zera
      if (duck) ramp(duck.gain, 0, 0.25);
      return;
    }

    const i = info || {};
    const nfo = {
      paused: !!i.paused,
      timewarp: i.timewarp || 1,
      cameraMode: i.cameraMode || '',
      distToRunwayThreshold: i.distToRunwayThreshold,
    };

    const step = clamp(isFinite(dt) ? dt : 0, 0, 0.1);

    updateDuck(nfo);

    // W pauzie nie przeliczamy warstw — wystarczy samo wyciszenie.
    if (nfo.paused) return;

    updateEngines(step, flight, nfo);
    updateWind(step, flight, nfo);
    updateRoll(step, flight, nfo);
    updateBrakes(step, flight);
    updateWarnings(step, flight, nfo);
    updateCallouts(flight);
  }

  /**
   * Przyziemienie.
   * @param {number} hardness 0..1 — 0 to muśnięcie, 1 to twarde walnięcie
   */
  function touchdown(hardness) {
    if (!started || !enabled) return;
    const h = clamp(isFinite(hardness) ? hardness : 0.3, 0, 1);

    // 1. uderzenie — krótki, niski szum z bardzo szybkim atakiem
    burst({
      buffer: bufBrown,
      type: 'lowpass',
      freq: 90 + h * 150,
      q: 1.4,
      gain: 0.12 + h * 0.35,
      attack: 0.002,
      decay: 0.12 + h * 0.2,
    });

    // 2. pisk opon — wysokie pasmo opadające w dół
    burst({
      buffer: bufWhite,
      type: 'bandpass',
      freq: 1900 + h * 1400,
      freqEnd: 700,
      q: 5.5,
      gain: 0.05 + h * 0.2,
      attack: 0.008,
      decay: 0.25 + h * 0.4,
    });

    // 3. przy twardym przyziemieniu dodatkowy „łomot" konstrukcji
    if (h > 0.55) {
      burst({
        buffer: bufBrown,
        type: 'lowpass',
        freq: 60,
        q: 2,
        gain: (h - 0.55) * 0.5,
        attack: 0.001,
        decay: 0.3,
      });
    }
    // Zapowiedzi NIE są tu kasowane: uzbrajają się dopiero po wzniesieniu
    // powyżej CALLOUT_RESET_FT, więc odbicie od pasa ich nie powtórzy.
  }

  /**
   * Zdarzenia dyskretne.
   * @param {'gear-down'|'gear-up'|'flaps'|'brake-on'|'warning-stall'|'warning-terrain'|'crash'} name
   */
  function event(name) {
    if (!started || !enabled) return;

    switch (name) {
      case 'gear-down':
        // mechaniczny klik + narastające „wysuwanie"
        blip({ freq: 320, freqEnd: 190, dur: 0.07, gain: 0.1, type: 'square' });
        burst({
          buffer: bufWhite,
          type: 'lowpass',
          freq: 420,
          q: 0.8,
          gain: 0.07,
          attack: 0.12,
          decay: 0.7,
        });
        blip({ freq: 180, freqEnd: 150, dur: 0.08, gain: 0.12, type: 'square', delay: 0.85 });
        break;

      case 'gear-up':
        blip({ freq: 190, freqEnd: 320, dur: 0.07, gain: 0.1, type: 'square' });
        burst({
          buffer: bufWhite,
          type: 'lowpass',
          freq: 380,
          q: 0.8,
          gain: 0.06,
          attack: 0.1,
          decay: 0.6,
        });
        blip({ freq: 260, freqEnd: 300, dur: 0.06, gain: 0.1, type: 'square', delay: 0.8 });
        break;

      case 'flaps':
        // krótki mechaniczny klik + cichy szum siłownika
        blip({ freq: 540, freqEnd: 420, dur: 0.05, gain: 0.09, type: 'square' });
        burst({
          buffer: bufWhite,
          type: 'bandpass',
          freq: 900,
          q: 2.2,
          gain: 0.05,
          attack: 0.03,
          decay: 0.35,
        });
        break;

      case 'brake-on':
        blip({ freq: 240, freqEnd: 170, dur: 0.06, gain: 0.08, type: 'square' });
        break;

      case 'warning-stall':
        // wymuszone ostrzeżenie (gdyby gra chciała je wywołać ręcznie)
        warnMode = 'stall';
        blip({ freq: 400, dur: 0.12, gain: 0.14, type: 'square' });
        break;

      case 'warning-terrain':
        warnMode = 'terrain';
        blip({ freq: 620, dur: 0.1, gain: 0.16, type: 'square' });
        blip({ freq: 620, dur: 0.1, gain: 0.16, type: 'square', delay: 0.13 });
        break;

      case 'crash': {
        // łomot: szeroki, niski huk + rozsypujący się ogon
        burst({
          buffer: bufBrown,
          type: 'lowpass',
          freq: 180,
          q: 1,
          gain: 0.6,
          attack: 0.002,
          decay: 1.1,
        });
        burst({
          buffer: bufWhite,
          type: 'bandpass',
          freq: 1200,
          freqEnd: 120,
          q: 0.7,
          gain: 0.35,
          attack: 0.004,
          decay: 1.6,
        });
        // ucinamy warstwy ciągłe — po katastrofie nic nie pracuje
        if (engNoiseGain) ramp(engNoiseGain.gain, 0, 0.3);
        if (engToneGain) ramp(engToneGain.gain, 0, 0.3);
        if (windGain) ramp(windGain.gain, 0, 0.4);
        if (rollGain) ramp(rollGain.gain, 0, 0.2);
        if (brakeGain) ramp(brakeGain.gain, 0, 0.2);
        if (warnGate) ramp(warnGate.gain, 0, 0.1);
        warnMode = 'none';
        break;
      }

      default:
        break;
    }
  }

  function setEnabled(v) {
    enabled = !!v;
    savePrefs();
    applyVolume();
    if (!enabled && typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {
        /* nic */
      }
    }
  }

  function setVolume(v) {
    volume = clamp(isFinite(v) ? v : 0.8, 0, 1);
    savePrefs();
    applyVolume();
  }

  /** Włącza/wyłącza zapowiedzi głosem (SpeechSynthesis). Domyślnie wyłączone. */
  function setVoiceCallouts(v) {
    voiceCallouts = !!v;
    savePrefs();
  }

  function suspend() {
    if (!ctx || disposed) return;
    if (duck) ramp(duck.gain, 0, 0.08);
    try {
      if (ctx.state === 'running' && typeof ctx.suspend === 'function') ctx.suspend();
    } catch (e) {
      /* nic */
    }
  }

  function resume() {
    if (!ctx || disposed) return;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume();
    } catch (e) {
      /* nic */
    }
    if (duck) ramp(duck.gain, 1, 0.2);
  }

  /** Zwalnia wszystkie zasoby. Po dispose() moduł już nie zagra. */
  function dispose() {
    if (disposed) return;
    disposed = true;

    // dokańczamy sprzątanie dźwięków jednorazowych, które jeszcze grają
    for (const entry of [...pendingCleanups]) entry.run();
    pendingCleanups.clear();

    const sources = [engNoiseSrc, windSrc, rollSrc, brakeSrc];
    for (const s of sources) stopSource(s);
    for (const e of engOscs) stopSource(e.osc);
    stopSource(rollLfo);
    stopSource(warnOsc);

    const nodes = [
      engNoiseSrc, engNoiseFilter, engNoiseGain, engToneGain, engBus,
      windSrc, windFilter, windGain, windHiss,
      rollSrc, rollFilter, rollGain, rollLfo, rollLfoGain,
      brakeSrc, brakeFilter, brakeGain,
      warnOsc, warnGate, warnGain,
      master, duck, comp,
    ];
    for (const e of engOscs) {
      nodes.push(e.osc, e.gain);
    }
    for (const n of nodes) kill(n);
    engOscs.length = 0;

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {
        /* nic */
      }
    }

    try {
      if (ctx && typeof ctx.close === 'function') ctx.close();
    } catch (e) {
      /* nic */
    }

    ctx = null;
    started = false;
    master = duck = comp = null;
    bufWhite = bufPink = bufBrown = null;
  }

  return {
    unlock,
    setAircraft,
    update,
    touchdown,
    event,
    setEnabled,
    setVolume,
    setVoiceCallouts,
    suspend,
    resume,
    dispose,
    /** Czyści stan jednego lotu — wołaj przy starcie nowego lotu. */
    resetFlight: resetFlightState,
    get enabled() {
      return enabled;
    },
    get volume() {
      return volume;
    },
    get voiceCallouts() {
      return voiceCallouts;
    },
    get available() {
      return available;
    },
    /** Diagnostyka (testy wycieków węzłów). */
    get _stats() {
      return { ...stats, engineCount, enginePairs, firedCallouts: [...firedCallouts] };
    },
  };
}

export default createAudio;
