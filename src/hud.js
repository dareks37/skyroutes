/**
 * HUD — warstwa informacyjna gry.
 * Moduł czysto DOM-owy: operuje na elementach z index.html + canvasie minimapy.
 * Żadnych zależności zewnętrznych, żadnego three.js.
 *
 * Układ świata (zgodnie z airports.js):
 *   +X = wschód, -Z = północ, heading 0° = północ, 90° = wschód.
 */

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                         */
/* ------------------------------------------------------------------ */

/** Bezpieczne pobranie elementu — brakujące id po prostu zwraca null. */
function el(id) {
  return document.getElementById(id);
}

/** Ustawia tekst, jeśli element istnieje i tekst faktycznie się zmienił. */
function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

/** Dodaje/usuwa klasę na elemencie (null-safe). */
function setClass(node, cls, on) {
  if (!node) return;
  node.classList.toggle(cls, !!on);
}

/** Liczba szesnastkowa z danych (0x4cc2ff) -> '#4cc2ff'. */
function hexColor(value, fallback = '#4cc2ff') {
  if (typeof value !== 'number' || !isFinite(value)) return fallback;
  return '#' + ((value >>> 0) & 0xffffff).toString(16).padStart(6, '0');
}

/** Normalizacja kąta do zakresu [0, 360). */
function norm360(deg) {
  const d = Number(deg) || 0;
  return ((d % 360) + 360) % 360;
}

/* ------------------------------------------------------------------ */
/*  Stałe busoli                                                       */
/* ------------------------------------------------------------------ */

const TICK_PX = 40; // szerokość jednego <span> w #compassStrip (zgodnie z CSS)
const TICK_DEG = 10; // co ile stopni stawiamy podziałkę
const STRIP_MAX_DEG = 720; // podziałka 0..720° — zapas na przewijanie bez pustek
const DEG_PX = TICK_PX / TICK_DEG; // ile pikseli przypada na 1°
const PERIOD_PX = 360 * DEG_PX; // pełny obrót = 1440 px (okres powtarzalności pasma)

/** Napis dla podziałki: N/E/S/W dla kierunków głównych, inaczej stopnie. */
function tickLabel(deg) {
  const d = norm360(deg);
  if (d === 0) return 'N';
  if (d === 90) return 'E';
  if (d === 180) return 'S';
  if (d === 270) return 'W';
  return String(d).padStart(3, '0');
}

/* ------------------------------------------------------------------ */
/*  Minimapa                                                           */
/* ------------------------------------------------------------------ */

const MINIMAP_FPS = 20; // ograniczenie odświeżania minimapy
const MINIMAP_INTERVAL = 1000 / MINIMAP_FPS;
const MINIMAP_PAD = 16; // margines w pikselach canvasa
const GRID_STEP_M = 10000; // siatka co 10 km

function drawMinimap(ctx, canvas, data, nowMs) {
  const W = canvas.width;
  const H = canvas.height;
  const airports = Array.isArray(data.airports) ? data.airports : [];

  ctx.clearRect(0, 0, W, H);

  // Tło — lekko przezroczyste.
  ctx.fillStyle = 'rgba(6, 16, 28, 0.55)';
  ctx.fillRect(0, 0, W, H);

  // --- wyznaczenie zakresu mapy: wszystkie lotniska + samolot ---
  const planeX = Number(data.planeX) || 0;
  const planeZ = Number(data.planeZ) || 0;

  let minX = planeX;
  let maxX = planeX;
  let minZ = planeZ;
  let maxZ = planeZ;
  for (const ap of airports) {
    if (ap.x < minX) minX = ap.x;
    if (ap.x > maxX) maxX = ap.x;
    if (ap.z < minZ) minZ = ap.z;
    if (ap.z > maxZ) maxZ = ap.z;
  }

  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  // Bok kwadratu obejmującego całość + 20% marginesu (minimum 5 km, by nie zbliżać za mocno).
  const span = Math.max(maxX - minX, maxZ - minZ, 5000) * 1.2;
  const scale = (W - MINIMAP_PAD * 2) / span;

  const toPx = (x) => W / 2 + (x - centerX) * scale;
  const toPy = (z) => H / 2 + (z - centerZ) * scale; // -Z = północ = w górę ekranu

  // --- delikatna siatka (w metrach świata, więc "przesuwa się" razem z mapą) ---
  ctx.save();
  ctx.strokeStyle = 'rgba(120, 190, 255, 0.10)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const gx0 = Math.ceil((centerX - span / 2) / GRID_STEP_M) * GRID_STEP_M;
  for (let gx = gx0; gx <= centerX + span / 2; gx += GRID_STEP_M) {
    const px = Math.round(toPx(gx)) + 0.5;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, H);
  }
  const gz0 = Math.ceil((centerZ - span / 2) / GRID_STEP_M) * GRID_STEP_M;
  for (let gz = gz0; gz <= centerZ + span / 2; gz += GRID_STEP_M) {
    const py = Math.round(toPy(gz)) + 0.5;
    ctx.moveTo(0, py);
    ctx.lineTo(W, py);
  }
  ctx.stroke();
  ctx.restore();

  const dest = airports.find((a) => a.id === data.destId) || null;
  const px = toPx(planeX);
  const py = toPy(planeZ);

  // --- linia od samolotu do celu ---
  if (dest) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(255, 210, 76, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(toPx(dest.x), toPy(dest.z));
    ctx.stroke();
    ctx.restore();
  }

  // --- lotniska ---
  ctx.save();
  ctx.font = '10px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const ap of airports) {
    const ax = toPx(ap.x);
    const az = toPy(ap.z);
    const color = hexColor(ap.color);

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ax, az, 4, 0, Math.PI * 2);
    ctx.fill();

    // Cel — pulsujący pierścień.
    if (dest && ap.id === dest.id) {
      const pulse = 8 + 3 * (0.5 + 0.5 * Math.sin(nowMs / 260));
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(ax, az, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = 'rgba(220, 234, 247, 0.85)';
    ctx.fillText(String(ap.id ?? ''), ax, az + 7);
  }
  ctx.restore();

  // --- samolot: trójkąt obrócony zgodnie z kursem ---
  ctx.save();
  ctx.translate(px, py);
  // Trójkąt domyślnie celuje w górę ekranu (= północ); dodatni kąt obraca zgodnie
  // z ruchem wskazówek zegara, czyli w stronę wschodu (+X) — tak jak rośnie kurs.
  ctx.rotate((norm360(data.headingDeg) * Math.PI) / 180);
  ctx.fillStyle = '#ffd24c';
  ctx.strokeStyle = 'rgba(10, 22, 38, 0.9)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.lineTo(5, 6);
  ctx.lineTo(0, 3);
  ctx.lineTo(-5, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Ramka wewnętrzna.
  ctx.strokeStyle = 'rgba(120, 190, 255, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
}

/* ------------------------------------------------------------------ */
/*  Radiowysokościomierz (dobudowywany z JS)                           */
/* ------------------------------------------------------------------ */

/**
 * Wysokość nad poziomem morza nic nie mówi o tym, jak blisko jest ziemia —
 * a to właśnie odczyt „ile mam pod kołami" buduje wrażenie wysokości.
 * Element dokładamy dynamicznie, bo index.html i style.css należą do innych
 * modułów; stąd własny <style> z prefiksem klas `hud2-`.
 */
const RA_SHOW_FT = 8000; // powyżej tej wysokości nad terenem odczyt znika
const RA_WARN_FT = 500; // poniżej — kolor ostrzegawczy (zbliżanie do ziemi)
const HIGH_TERRAIN_M = 700; // teren powyżej tej wysokości wyróżniamy kolorem
const FT_TO_M = 0.3048;

const RA_STYLE_ID = 'hud2-style';
const RA_CSS = `
.hud2-ra {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px solid rgba(120, 190, 255, 0.18);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  line-height: 1.15;
  opacity: 1;
  transition: opacity 0.18s linear;
}
.hud2-ra.hud2-off { display: none; }
.hud2-ra label {
  display: block;
  font-size: 9px;
  letter-spacing: 1.5px;
  opacity: 0.55;
}
.hud2-ra b {
  font-size: 15px;
  line-height: 1.1;
  color: #4cc2ff;
  font-weight: 700;
}
.hud2-ra small { font-size: 9px; opacity: 0.5; margin-left: 3px; }
.hud2-ra.hud2-near b { color: #ff5c5c; }
.hud2-ra.hud2-near label { opacity: 0.8; }
.hud2-terrain {
  font-size: 9px;
  letter-spacing: 1.2px;
  opacity: 0.62;
  margin-top: 2px;
}
.hud2-terrain i { font-style: normal; color: #4cc2ff; }
.hud2-terrain.hud2-high { opacity: 0.95; }
.hud2-terrain.hud2-high i { color: #ffd24c; }

/* Hamulec postojowy. Zwykłe hamowanie zapala flagę na zielono (reguła .flag.on
   ze style.css); postojowy musi się wyróżniać mocniej, bo to on potrafi
   zatrzymać gracza na starcie bez żadnej widocznej przyczyny. */
.flag.hud2-park.on {
  color: #ffd24c;
  border-color: #ffd24c;
  background: rgba(255, 210, 76, 0.12);
  font-weight: 700;
}

/* Wiatr boczny powyżej progu — ostrzeżenie przy lądowaniu. */
.hud2-cross-warn { color: #ffd24c; opacity: 1; }
.hud2-cross-bad { color: #ff5c5c; opacity: 1; }
`;

/** Wstrzykuje arkusz stylów (raz na stronę) i buduje blok odczytu RA. */
function buildRadioAltimeter() {
  if (typeof document === 'undefined' || !document.createElement) return null;

  if (!document.getElementById(RA_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = RA_STYLE_ID;
    style.textContent = RA_CSS;
    (document.head || document.body || document.documentElement).appendChild(style);
  }

  const box = document.createElement('div');
  box.className = 'hud2-ra hud2-off';
  box.id = 'hud2Ra';

  const label = document.createElement('label');
  label.textContent = 'NAD TERENEM';
  box.appendChild(label);

  const value = document.createElement('b');
  value.textContent = '0';
  box.appendChild(value);

  const unit = document.createElement('small');
  unit.textContent = 'ft RA';
  box.appendChild(unit);

  const terrain = document.createElement('div');
  terrain.className = 'hud2-terrain';
  const terrainValue = document.createElement('i');
  terrain.appendChild(document.createTextNode('TEREN '));
  terrain.appendChild(terrainValue);
  terrain.appendChild(document.createTextNode(' m'));
  box.appendChild(terrain);

  // Pod głównym odczytem wysokości; gdyby kiedyś zabrakło #altBox,
  // doklejamy się do rodzica #alt, a w ostateczności nie robimy nic.
  const host = el('altBox') || (el('alt') && el('alt').parentNode);
  if (!host || !host.appendChild) return null;
  host.appendChild(box);

  return { box, value, terrain, terrainValue };
}

/* ------------------------------------------------------------------ */
/*  Fabryka HUD-a                                                      */
/* ------------------------------------------------------------------ */

export function createHUD() {
  // Elementy pobieramy raz — HUD istnieje przez całe życie strony.
  const nodes = {
    hud: el('hud'),
    spd: el('spd'),
    spdBox: el('spdBox'),
    alt: el('alt'),
    compassStrip: el('compassStrip'),
    compass: el('compass'),
    phase: el('phase'),
    thrBar: el('thrBar'),
    thrVal: el('thrVal'),
    vsVal: el('vsVal'),
    flagGear: el('flagGear'),
    flagFlaps: el('flagFlaps'),
    flagStall: el('flagStall'),
    flagBrake: el('flagBrake'),
    windBox: el('windBox'),
    windVal: el('windVal'),
    windCross: el('windCross'),
    minimap: el('minimap'),
    navTo: el('navTo'),
    navDist: el('navDist'),
    navBrg: el('navBrg'),
    message: el('message'),
    timewarp: el('timewarp'),
  };

  /* ---------- radiowysokościomierz: element dobudowany z JS ---------- */
  const ra = buildRadioAltimeter();
  const lastRa = { visible: null, ft: NaN, near: null, terrain: NaN, high: null };

  /* ---------- busola: jednorazowe zbudowanie taśmy ---------- */
  if (nodes.compassStrip && !nodes.compassStrip.childElementCount) {
    const frag = document.createDocumentFragment();
    for (let deg = 0; deg <= STRIP_MAX_DEG; deg += TICK_DEG) {
      const span = document.createElement('span');
      const d = norm360(deg);
      const isCardinal = d % 90 === 0;
      if (isCardinal) span.className = 'card'; // styl kierunku głównego (patrz style.css)
      span.textContent = tickLabel(deg);
      frag.appendChild(span);
    }
    nodes.compassStrip.appendChild(frag);
  }

  const minimapCtx = nodes.minimap ? nodes.minimap.getContext('2d') : null;
  let lastMinimapAt = 0;

  // Stan komunikatu — żeby nie restartować animacji przy tym samym tekście.
  let messageTimer = 0;
  let messageText = '';
  let messageType = '';
  let messageVisible = false;

  // Pamięć ostatnich wartości — mniej zbędnych zapisów do DOM.
  const last = { thrPct: -1, stripOffset: NaN, brakeLabel: '', windShown: null, crossCls: '' };

  /* ---------- aktualizacja busoli ---------- */
  function updateCompass(headingDeg) {
    if (!nodes.compassStrip) return;
    const hdg = norm360(headingDeg);

    // Taśma ma okres 360° (= 1440 px), więc możemy swobodnie wybrać,
    // którą "kopią" kursu się posługujemy. Trzymamy się środkowej części
    // podziałki 0..720°, dzięki czemu po obu stronach znacznika zawsze
    // jest zapas podziałki, a przeskok przy 0°/360° jest niewidoczny
    // (różnica wynosi dokładnie jeden pełny okres taśmy).
    const value = hdg < 180 ? hdg + 360 : hdg;

    const halfWidth = (nodes.compass ? nodes.compass.clientWidth : 0) / 2 || 150;
    // Środek podziałki dla danego kursu: indeks * 40 px + połowa szerokości pola.
    const tickCenter = (value / TICK_DEG) * TICK_PX + TICK_PX / 2;
    const offset = Math.round((halfWidth - tickCenter) * 100) / 100;

    if (offset !== last.stripOffset) {
      last.stripOffset = offset;
      nodes.compassStrip.style.transform = `translateX(${offset}px)`;
    }
  }

  /* ---------- radiowysokościomierz ---------- */

  /**
   * @param {number} altFt     wysokość nad poziomem morza [ft]
   * @param {number} altAglFt  wysokość nad terenem [ft] (z main.js)
   */
  function updateRadioAltimeter(altFt, altAglFt) {
    if (!ra) return;

    const visible = isFinite(altAglFt) && altAglFt < RA_SHOW_FT;
    if (visible !== lastRa.visible) {
      lastRa.visible = visible;
      ra.box.classList.toggle('hud2-off', !visible);
    }
    if (!visible) return;

    // do 2500 ft co 10 ft (jak w prawdziwym RA), wyżej co 50 ft —
    // mniej migotania cyfr i mniej zapisów do DOM
    const agl = Math.max(0, altAglFt);
    const step = agl < 2500 ? 10 : 50;
    const ft = Math.round(agl / step) * step;
    if (ft !== lastRa.ft) {
      lastRa.ft = ft;
      ra.value.textContent = String(ft);
    }

    const near = agl < RA_WARN_FT;
    if (near !== lastRa.near) {
      lastRa.near = near;
      ra.box.classList.toggle('hud2-near', near);
    }

    // wysokość terenu pod samolotem = wysokość bezwzględna - wysokość nad terenem
    const terrainM = Math.round(((altFt - altAglFt) * FT_TO_M) / 10) * 10;
    if (terrainM !== lastRa.terrain) {
      lastRa.terrain = terrainM;
      ra.terrainValue.textContent = String(terrainM);
    }
    const high = terrainM >= HIGH_TERRAIN_M;
    if (high !== lastRa.high) {
      lastRa.high = high;
      ra.terrain.classList.toggle('hud2-high', high);
    }
  }

  /* ---------- wiatr ---------- */

  const CROSSWIND_WARN_KT = 12; // powyżej tej składowej bocznej robi się żółto
  const CROSSWIND_BAD_KT = 20;  // powyżej — czerwono (na granicy możliwości)

  /**
   * Odczyt wiatru: kierunek (skąd wieje), siła i składowa boczna.
   * Przy lądowaniu to najważniejsza liczba na ekranie — decyduje o poprawce
   * na znoszenie i o tym, czy w ogóle da się trafić w oś pasa.
   *
   * @param {object} data  hudData z main.js
   */
  function updateWind(data) {
    if (!nodes.windBox) return;

    const kts = Number(data.windKts);
    const dir = Number(data.windDirDeg);
    const cross = Number(data.crosswindKts);
    const head = Number(data.headwindKts);
    const known = isFinite(kts) && isFinite(dir);

    // Bez modułu pogody (albo przy kompletnej ciszy) blok po prostu znika.
    const shown = known && kts >= 0.5;
    if (shown !== last.windShown) {
      last.windShown = shown;
      nodes.windBox.classList.toggle('hidden', !shown);
    }
    if (!shown) return;

    setText(nodes.windVal, `${String(Math.round(norm360(dir))).padStart(3, '0')}° / ${Math.round(kts)}`);

    if (!nodes.windCross) return;

    // „BOCZNY 7 kt Z PRAWEJ" — znak dodatni = wiatr znosi w prawo.
    // Przy wietrze niemal czołowym/tylnym składowa boczna jest nieistotna,
    // więc pokazujemy wtedy czołowy/tylny — to on zmienia długość dobiegu.
    const ca = Math.abs(cross);
    let text;
    if (ca < 1 && isFinite(head)) {
      text = head >= 0 ? `CZOŁOWY ${Math.round(head)} kt` : `TYLNY ${Math.round(-head)} kt`;
    } else {
      text = `BOCZNY ${Math.round(ca)} kt Z ${cross >= 0 ? 'PRAWEJ' : 'LEWEJ'}`;
    }
    setText(nodes.windCross, text);

    const cls = ca >= CROSSWIND_BAD_KT ? 'hud2-cross-bad' : ca >= CROSSWIND_WARN_KT ? 'hud2-cross-warn' : '';
    if (cls !== last.crossCls) {
      nodes.windCross.classList.remove('hud2-cross-warn', 'hud2-cross-bad');
      if (cls) nodes.windCross.classList.add(cls);
      last.crossCls = cls;
    }
  }

  /* ---------- API ---------- */

  function show(visible) {
    setClass(nodes.hud, 'hidden', !visible);
  }

  function update(data) {
    if (!data) return;

    // --- prędkość ---
    const speed = Math.round(Number(data.speedKts) || 0);
    setText(nodes.spd, String(speed));

    const stall = Number(data.stallSpeedKts) || 0;
    const airborne = !data.onGround;
    const tooSlow = airborne && stall > 0 && Number(data.speedKts) < stall * 1.08;
    setClass(nodes.spdBox, 'warn', tooSlow);

    // --- wysokość ---
    const altFt = Number(data.altFt) || 0;
    setText(nodes.alt, String(Math.round(altFt)));

    // --- radiowysokościomierz + wysokość terenu pod samolotem ---
    updateRadioAltimeter(altFt, Number(data.altAglFt));

    // --- busola + faza lotu ---
    updateCompass(data.headingDeg);
    setText(nodes.phase, `${data.phase ?? ''} • ${data.cameraMode ?? ''}`);

    // --- ciąg ---
    const thrPct = Math.round(Math.max(0, Math.min(1, Number(data.throttle) || 0)) * 100);
    if (thrPct !== last.thrPct) {
      last.thrPct = thrPct;
      if (nodes.thrBar) nodes.thrBar.style.width = `${thrPct}%`;
      setText(nodes.thrVal, `${thrPct}%`);
    }

    // --- prędkość pionowa, zaokrąglona do 10 ft/min, zawsze ze znakiem ---
    const vs = Math.round((Number(data.vsFpm) || 0) / 10) * 10;
    setText(nodes.vsVal, `${vs >= 0 ? '+' : '-'}${Math.abs(vs)}`);

    // --- flagi ---
    setClass(nodes.flagGear, 'on', data.gearDown);
    const flaps = Math.max(0, Math.round(Number(data.flaps) || 0));
    setText(nodes.flagFlaps, `KLAPY ${flaps}`);
    setClass(nodes.flagFlaps, 'on', flaps > 0);
    setClass(nodes.flagStall, 'on', data.stalled);

    // Hamulce: postojowy musi się odróżniać od zwykłego hamowania spacją.
    // `brakes` jest prawdziwe także przy zaciągniętym postojowym, więc o treści
    // decyduje `parkingBrake` (pole opcjonalne — bez niego działa jak dawniej).
    const parking = !!data.parkingBrake;
    const brakeLabel = parking ? 'HAMULEC POSTOJOWY' : 'HAMULCE';
    if (brakeLabel !== last.brakeLabel) {
      last.brakeLabel = brakeLabel;
      setText(nodes.flagBrake, brakeLabel);
    }
    setClass(nodes.flagBrake, 'hud2-park', parking);
    setClass(nodes.flagBrake, 'on', data.brakes || parking);

    // --- wiatr ---
    updateWind(data);

    // --- nawigacja ---
    setText(nodes.navTo, String(data.destName ?? data.destId ?? '—'));
    const distNm = Number(data.distNm);
    setText(
      nodes.navDist,
      isFinite(distNm) ? `${distNm < 10 ? distNm.toFixed(1) : Math.round(distNm)} NM` : '—'
    );
    const brg = Number(data.bearingDeg);
    setText(nodes.navBrg, isFinite(brg) ? `${String(Math.round(norm360(brg))).padStart(3, '0')}°` : '—');

    // --- minimapa (ograniczona do ~20 FPS) ---
    if (minimapCtx) {
      const now = performance.now();
      if (now - lastMinimapAt >= MINIMAP_INTERVAL) {
        lastMinimapAt = now;
        drawMinimap(minimapCtx, nodes.minimap, data, now);
      }
    }
  }

  /**
   * Komunikat na środku ekranu.
   * @param {string} text  treść
   * @param {'info'|'warn'|'bad'} [type='info']
   * @param {number} [duration=2600]  czas wyświetlania w ms
   */
  function message(text, type = 'info', duration = 2600) {
    const node = nodes.message;
    if (!node) return;

    const txt = String(text ?? '');
    const sameAsVisible = messageVisible && txt === messageText && type === messageType;

    if (!sameAsVisible) {
      // Nowa treść lub inny typ — przebudowujemy klasy i tekst.
      node.textContent = txt;
      node.className = 'show' + (type === 'warn' || type === 'bad' ? ` ${type}` : '');
      messageText = txt;
      messageType = type;
      messageVisible = true;
    }

    // Ten sam komunikat tylko przedłużamy — bez restartu animacji.
    if (messageTimer) clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      messageTimer = 0;
      messageVisible = false;
      node.className = '';
    }, Math.max(200, Number(duration) || 2600));
  }

  /** Mnożnik przyspieszenia czasu: 1 chowa wskaźnik, >1 pokazuje "×N". */
  function setTimewarp(factor) {
    const node = nodes.timewarp;
    if (!node) return;
    const f = Number(factor) || 1;
    if (f <= 1) {
      node.classList.add('hidden');
    } else {
      node.classList.remove('hidden');
      setText(node, `×${f}`);
    }
  }

  return { show, update, message, setTimewarp };
}
