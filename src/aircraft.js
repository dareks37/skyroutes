import * as THREE from 'three';

/**
 * Specyfikacje samolotów. Wymiary w metrach, osiągi w SI.
 * Dziób samolotu patrzy w kierunku -Z modelu.
 *
 * UWAGA dla integratora — pola geometryczne czytają też inne moduły:
 *   physics.js  buildContactPoints()  -> body.length, body.radius, body.noseLen,
 *                                        body.tailLen, wing.span, wing.y,
 *                                        wing.rootChord, wing.sweep, gear.height
 *   vfx.js      computeAnchors()      -> wing.*, body.*, gear.height, engines.*
 * Zmiana któregokolwiek z nich przesuwa punkty kolizji i punkty emisji efektów.
 */
export const AIRCRAFT = [
  {
    id: 'an225',
    name: 'Antonow An-225 Mrija',
    short: 'An-225',
    role: 'Cargo • 6 silników • gigant',
    desc: 'Najcięższy samolot świata. Rozpędza się powoli, w zakrętach ciężki jak czołg, potrzebuje długiego pasa.',
    body: { length: 84, radius: 4.4, noseLen: 9, tailLen: 14, deck: 'single' },
    // Górnopłat — skrzydło siedzi na grzbiecie kadłuba (y bliskie body.radius).
    wing: { span: 88, rootChord: 15, tipChord: 5, sweep: 7, y: 3.4 },
    hstab: { span: 32, rootChord: 7, tipChord: 3, sweep: 3 },
    fin: { type: 'twin', height: 11, chord: 9, offset: 14 },
    engines: {
      // Ułamki PÓŁROZPIĘTOŚCI (0..1). D-18T siedzą na ok. 20/33/45 % półrozpiętości,
      // najdalszy ma więc 24 m zapasu do końcówki skrzydła.
      spanFrac: [0.20, 0.325, 0.45],
      /**
       * @deprecated Zgodność wsteczna dla vfx.js i audio.js, które liczą
       * x = halfSpan * positions[i] * 2 (ułamek PEŁNEJ rozpiętości).
       * Nowy kod ma używać spanFrac albo engineAnchors().
       */
      get positions() {
        return this.spanFrac.map((f) => f / 2);
      },
      radius: 1.55,
      length: 7.0,
      y: -2.4,
    },
    gear: { height: 5.2, wheels: 6 },
    colors: { body: 0xf3f5f8, stripe: 0x1f6fd0, accent: 0xf2c300, wing: 0xe4e9f0 },
    perf: {
      mass: 520000,
      thrust: 1374000,
      stallSpeed: 72,
      rotateSpeed: 86,
      maxSpeed: 250,
      pitchRate: 0.32,
      rollRate: 0.50,
      yawRate: 0.16,
      maxLandingVs: 4.0,
      maxLandingSpeed: 96,
      brakeForce: 0.55,
      steerRate: 0.22,
      // Ogromne skrzydło i wielopolowe spoilery — przy pełnym wysunięciu opór
      // rośnie najmocniej z całej trójki, ale masa 520 t i tak robi swoje.
      spoilerDrag: 1.5,
      // Rewers na 4 z 6 silników (dwa skrajne go nie mają) — stąd mniej niż
      // w B737, mimo że silników jest trzy razy więcej.
      reverseEfficiency: 0.36,
    },
  },
  {
    id: 'a380',
    name: 'Airbus A380-800',
    short: 'A380',
    role: 'Pasażerski • 4 silniki • dwa pokłady',
    desc: 'Największy pasażerski odrzutowiec. Stabilny i szybki, ale masa robi swoje przy hamowaniu.',
    body: { length: 73, radius: 4.1, noseLen: 8, tailLen: 13, deck: 'double' },
    wing: { span: 80, rootChord: 15, tipChord: 4.5, sweep: 11, y: 0.4 },
    hstab: { span: 30, rootChord: 7, tipChord: 2.8, sweep: 5 },
    fin: { type: 'single', height: 13, chord: 11, offset: 0 },
    engines: {
      // Trent 900: wewnętrzne ~30 %, zewnętrzne ~54 % półrozpiętości.
      spanFrac: [0.30, 0.54],
      /** @deprecated jak wyżej — ułamek pełnej rozpiętości dla vfx.js. */
      get positions() {
        return this.spanFrac.map((f) => f / 2);
      },
      radius: 1.8,
      length: 7,
      y: -2.6,
    },
    gear: { height: 5.0, wheels: 5 },
    colors: { body: 0xfbfcfe, stripe: 0x0b3b73, accent: 0x4cc2ff, wing: 0xdde4ec },
    perf: {
      mass: 510000,
      thrust: 1280000,
      stallSpeed: 68,
      rotateSpeed: 80,
      maxSpeed: 262,
      pitchRate: 0.40,
      rollRate: 0.70,
      yawRate: 0.20,
      maxLandingVs: 4.5,
      maxLandingSpeed: 90,
      brakeForce: 0.65,
      steerRate: 0.26,
      // Rozbudowane spoilery na całej rozpiętości, ale skrzydło jest
      // „czystsze" aerodynamicznie niż u An-225.
      spoilerDrag: 1.4,
      // W A380 odwracacze ciągu mają TYLKO dwa wewnętrzne silniki z czterech
      // (zewnętrzne wisiałyby poza pasem i zasysałyby brud) — połowa mocy
      // hamowania w porównaniu z maszyną, w której rewers ma każdy silnik.
      reverseEfficiency: 0.24,
    },
  },
  {
    id: 'b737',
    name: 'Boeing 737-800',
    short: 'B737',
    role: 'Pasażerski • 2 silniki • zwinny',
    desc: 'Koń roboczy lotnictwa. Lekki, szybko reaguje na stery — najłatwiejszy do nauki.',
    body: { length: 39, radius: 1.9, noseLen: 5, tailLen: 8, deck: 'single' },
    wing: { span: 36, rootChord: 7.5, tipChord: 2.4, sweep: 6, y: -0.6 },
    hstab: { span: 14, rootChord: 3.6, tipChord: 1.4, sweep: 2.5 },
    fin: { type: 'single', height: 7, chord: 6, offset: 0 },
    engines: {
      // CFM56 na ~33 % półrozpiętości, wysunięty daleko przed krawędź natarcia.
      spanFrac: [0.33],
      /** @deprecated jak wyżej — ułamek pełnej rozpiętości dla vfx.js. */
      get positions() {
        return this.spanFrac.map((f) => f / 2);
      },
      // Gondola CFM56 jest spłaszczona od dołu („chomikowy policzek") —
      // buildEngine() ścina jej spód, żeby zmieścić się nad betonem.
      radius: 1.0,
      length: 4.6,
      y: -1.3,
    },
    // 2.6 m nie wystarczało: silnik schodził pod poziom pasa. Realny 737-800
    // ma oś kadłuba ok. 3.1 m nad betonem i ~0.45 m prześwitu pod gondolą.
    gear: { height: 3.1, wheels: 3 },
    colors: { body: 0xffffff, stripe: 0xd12b3a, accent: 0x12284c, wing: 0xe8ecf2 },
    perf: {
      mass: 70000,
      thrust: 240000,
      stallSpeed: 58,
      rotateSpeed: 68,
      maxSpeed: 240,
      pitchRate: 0.70,
      rollRate: 1.50,
      yawRate: 0.34,
      maxLandingVs: 5.0,
      maxLandingSpeed: 78,
      brakeForce: 0.9,
      steerRate: 0.45,
      // Małe skrzydło = mniejsza powierzchnia spoilerów, więc czysty przyrost
      // oporu jest najskromniejszy. Za to lekki kadłub hamuje najszybciej.
      spoilerDrag: 1.2,
      // Oba silniki mają rewers kaskadowy — pełne 45 % ciągu nominalnego.
      reverseEfficiency: 0.45,
    },
  },
];

export function getAircraft(id) {
  return AIRCRAFT.find((a) => a.id === id);
}

/* ------------------------------------------------------------------ */
/*  Stałe gęstości siatki — cały model ma zmieścić się poniżej          */
/*  ~2700 trójkątów, więc każdy segment jest liczony.                   */
/* ------------------------------------------------------------------ */

const HULL_SEG = 16;   // segmenty obrotowe kadłuba
const WHEEL_SEG = 8;   // segmenty koła
const STRUT_SEG = 6;   // segmenty goleni

/* ------------------------------------------------------------------ */
/*  Materiały                                                          */
/* ------------------------------------------------------------------ */

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.55,
    metalness: opts.metalness ?? 0.15,
    side: opts.side ?? THREE.FrontSide,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    // Kadłub i gondole mają być gładkie, płaty i pylony — fasetkowane.
    flatShading: opts.flat ?? false,
  });
}

/* ------------------------------------------------------------------ */
/*  Kadłub — jedna bryła obrotowa od czubka dzioba po koniec ogona      */
/* ------------------------------------------------------------------ */

/**
 * Profil kadłuba: promień i uniesienie osi w funkcji z.
 *
 * Dziób  — ogiwa (łuk eliptyczny) stycznie przechodząca w walec, nie stożek.
 * Walec  — stała średnica.
 * Ogon   — wklęsły stożek z osią unoszoną PŁYNNIE (smoothstep), dzięki czemu
 *          na styku z walcem promień i oś mają zerową pochodną: brak uskoku.
 */
function hullProfile(B) {
  const half = B.length / 2;
  const R = B.radius;
  const noseEnd = -half + B.noseLen;
  const tailStart = half - B.tailLen;
  const rTail = R * 0.12;      // promień u samej końcówki ogona
  const upMax = R * 0.45;      // o tyle oś ogona jest zadarta na końcu

  function radiusAt(z) {
    if (z <= -half) return 0;
    if (z >= half) return rTail;
    if (z < noseEnd) {
      const u = (z + half) / B.noseLen;             // 0 na czubku, 1 na styku z walcem
      const k = 1 - u;
      // (1-k^2)^0.55: w u=1 pochodna = 0 (styczność z walcem),
      // w u=0 pochodna nieskończona (zaokrąglona kopuła radaru).
      return R * Math.pow(1 - k * k, 0.55);
    }
    if (z <= tailStart) return R;
    const v = (z - tailStart) / B.tailLen;
    const s = Math.pow(v, 1.45);                     // pochodna 0 w v=0 -> gładki styk
    return R * (1 - s) + rTail * s;
  }

  function upAt(z) {
    if (z <= tailStart) return 0;
    const v = Math.min(1, (z - tailStart) / B.tailLen);
    return upMax * v * v * (3 - 2 * v);              // smoothstep: up(0)=0, up'(0)=0
  }

  // A380 ma dwa pokłady — przekrój jest owalem wyższym niż szerszym.
  const ovalY = B.deck === 'double' ? 1.06 : 1;
  const ovalX = B.deck === 'double' ? 0.97 : 1;

  return { half, R, noseEnd, tailStart, rTail, radiusAt, upAt, ovalY, ovalX, B };
}

/** Punkt na powierzchni kadłuba. theta = 0 na grzbiecie, +pi/2 na prawej burcie. */
function hullPoint(P, z, theta, lift = 0) {
  const r = P.radiusAt(z) + lift;
  return new THREE.Vector3(
    Math.sin(theta) * r * P.ovalX,
    Math.cos(theta) * r * P.ovalY + P.upAt(z),
    z
  );
}

/** Przekroje wzdłuż osi — zagęszczone tam, gdzie profil zakrzywia się najmocniej. */
function hullStations(P) {
  const B = P.B;
  const zs = [];
  const NOSE = 8;
  for (let i = 0; i <= NOSE; i++) {
    const t = i / NOSE;
    const u = 1 - Math.cos((t * Math.PI) / 2); // gęsto przy czubku
    zs.push(-P.half + u * B.noseLen);
  }
  zs.push(P.noseEnd + (P.tailStart - P.noseEnd) * 0.45);
  zs.push(P.tailStart);
  const TAIL = 7;
  for (let i = 1; i <= TAIL; i++) {
    const t = i / TAIL;
    const v = Math.sin((t * Math.PI) / 2);     // gęsto przy końcówce
    zs.push(P.tailStart + v * B.tailLen);
  }
  return zs;
}

function buildHull(P, material) {
  const pts = hullStations(P).map((z) => new THREE.Vector2(Math.max(P.radiusAt(z), 1e-4), z));
  pts[0].x = 0; // czubek domknięty wachlarzem — brak dziury w dziobie

  const geo = new THREE.LatheGeometry(pts, HULL_SEG);
  geo.rotateX(Math.PI / 2); // oś obrotu Y -> Z, czubek ląduje na -Z

  // owal przekroju + płynne zadarcie ogona (oś unosi się, promień zostaje)
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.x *= P.ovalX;
    v.y = v.y * P.ovalY + P.upAt(v.z);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals(); // gładkie cieniowanie całej bryły

  const m = new THREE.Mesh(geo, material);
  m.name = 'hull';
  return m;
}

/**
 * Płat powierzchni LEŻĄCY NA kadłubie (okna, owiewka kabiny, pas malowania).
 * Dzięki temu, że liczy się z tego samego profilu, nigdy nie wystaje ani nie tonie.
 */
function buildHullPatch(P, z0, z1, th0, th1, nz, nt, lift, material, name) {
  const verts = [];
  const idx = [];
  for (let i = 0; i <= nz; i++) {
    const z = z0 + ((z1 - z0) * i) / nz;
    for (let j = 0; j <= nt; j++) {
      const th = th0 + ((th1 - th0) * j) / nt;
      const p = hullPoint(P, z, th, lift);
      verts.push(p.x, p.y, p.z);
    }
  }
  for (let i = 0; i < nz; i++) {
    for (let j = 0; j < nt; j++) {
      const a = i * (nt + 1) + j;
      const b = a + nt + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.name = name || 'patch';
  return m;
}

/* ------------------------------------------------------------------ */
/*  Płaty nośne                                                        */
/* ------------------------------------------------------------------ */

/** Krawędź natarcia w funkcji ułamka półrozpiętości s (0 = nasada, 1 = końcówka). */
function leadingEdgeAt(W, s) {
  return W.sweep * s;
}
/** Krawędź spływu w funkcji s — obrys jest trapezem, więc interpolacja liniowa. */
function trailingEdgeAt(W, s) {
  return W.rootChord + (W.sweep + W.tipChord - W.rootChord) * s;
}

/**
 * Symetryczny płat (skrzydło / statecznik poziomy) jako wyciągnięty kształt.
 * Układ: X = rozpiętość, Z = cięciwa (+Z w stronę ogona), Y = grubość.
 *
 * Końcówka jest ZAOKRĄGLONA, ale wierzchołek krawędzi natarcia zostaje
 * dokładnie w (±span/2, sweep) — to punkt kontaktu „końcówka skrzydła"
 * z physics.js i punkt emisji wiru z vfx.js.
 */
function buildPlanform({ span, rootChord, tipChord, sweep, thickness }, material) {
  const h = span / 2;
  const d = tipChord * 0.45; // głębokość zaokrąglenia tylnego naroża
  const N = 4;

  const s = new THREE.Shape();
  s.moveTo(-h, sweep);
  s.lineTo(0, 0);
  s.lineTo(h, sweep);
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    s.lineTo(h - d * t * t, sweep + tipChord * t);
  }
  s.lineTo(0, rootChord);
  for (let i = N; i >= 1; i--) {
    const t = i / N;
    s.lineTo(-h + d * t * t, sweep + tipChord * t);
  }
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  return new THREE.Mesh(geo, material);
}

/**
 * Pasek powierzchni sterowej (lotka / klapa / ster wysokości) wtopiony w płat.
 * s0..s1 — ułamki półrozpiętości, c0..c1 — ułamki lokalnej cięciwy.
 */
function buildControlStrip(W, side, s0, s1, c0, c1, thickness, material) {
  const h = W.span / 2;
  const pt = (s, c) => {
    const le = leadingEdgeAt(W, s);
    const te = trailingEdgeAt(W, s);
    return [side * s * h, le + (te - le) * c];
  };
  const p = [pt(s0, c0), pt(s1, c0), pt(s1, c1), pt(s0, c1)];
  const sh = new THREE.Shape();
  sh.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < 4; i++) sh.lineTo(p[i][0], p[i][1]);
  sh.closePath();

  const geo = new THREE.ExtrudeGeometry(sh, { depth: thickness, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  return new THREE.Mesh(geo, material);
}

/** Statecznik pionowy: X = grubość, Y = wysokość, Z = cięciwa. */
function buildFin({ height, chord, sweep = 0, thickness, tipFrac = 0.34 }, material) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(0, chord);
  s.lineTo(height, sweep + chord * (0.08 + tipFrac));
  s.lineTo(height, sweep + chord * 0.08);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.rotateZ(Math.PI / 2); // X -> Y
  geo.rotateY(Math.PI / 2); // głębokość wzdłuż X
  return new THREE.Mesh(geo, material);
}

/* ------------------------------------------------------------------ */
/*  Silniki                                                            */
/* ------------------------------------------------------------------ */

/**
 * Pozycje środków gondoli silnikowych w układzie modelu.
 * JEDNO źródło prawdy — używa tego buildAircraftModel(); vfx.js powinien
 * docelowo wołać tę funkcję zamiast powielać wzór u siebie.
 * @returns {{x:number,y:number,z:number}[]}
 */
export function engineAnchors(spec) {
  const W = spec.wing;
  const E = spec.engines;
  const halfSpan = W.span / 2;
  const fr = E.spanFrac || E.positions.map((f) => f * 2);
  const out = [];
  for (const f of fr) {
    for (const side of [-1, 1]) {
      const x = side * halfSpan * f;
      const sweepAtX = leadingEdgeAt(W, Math.abs(f));
      out.push({
        x,
        y: W.y + E.y,
        // 85 % gondoli przed krawędzią natarcia, 15 % pod skrzydłem
        z: -W.rootChord * 0.15 + sweepAtX - E.length * 0.35,
      });
    }
  }
  return out;
}

/**
 * Gondola: wlot szerszy niż wylot, warga wlotu, tarcza wentylatora i dysza.
 * `flatBottom` ścina spód (charakterystyczny „policzek" CFM56 na 737).
 */
function buildEngine(spec, materials, segs) {
  const g = new THREE.Group();
  const R = spec.engines.radius;
  const L = spec.engines.length;
  const flatBottom = spec.id === 'b737';

  // profil: [promień/R, pozycja wzdłuż osi/L]
  const prof = [
    [0.80, -0.500],
    [0.99, -0.455],
    [1.00, -0.330],
    [0.95, -0.030],
    [0.85, 0.260],
    [0.68, 0.500],
  ];
  const geo = new THREE.LatheGeometry(
    prof.map(([r, z]) => new THREE.Vector2(r * R, z * L)),
    segs
  );
  geo.rotateX(Math.PI / 2); // wlot ląduje na -Z

  if (flatBottom) {
    const pos = geo.attributes.position;
    const cut = -R * 0.45;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < cut) pos.setY(i, cut + (y - cut) * 0.55);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals(); // gondola ma być gładka

  const nacelle = new THREE.Mesh(geo, materials.body);
  nacelle.name = 'nacelle';
  g.add(nacelle);

  // tarcza wentylatora zasłania wnętrze wlotu
  const fan = new THREE.Mesh(new THREE.CircleGeometry(R * 0.79, segs), materials.dark);
  fan.position.z = -L * 0.44;
  fan.rotation.y = Math.PI;
  if (flatBottom) fan.scale.y = 0.92;
  g.add(fan);

  // dysza — tu vfx.js zaczepia smugę i żar
  const exhaust = new THREE.Mesh(new THREE.CircleGeometry(R * 0.67, segs), materials.nozzle);
  exhaust.position.z = L * 0.5;
  if (flatBottom) exhaust.scale.y = 0.92;
  g.add(exhaust);

  return g;
}

/**
 * Pylon realnie łączący gondolę ze skrzydłem: od grzbietu silnika
 * (zanurzony w gondoli) po spód płata (zanurzony w skrzydle).
 */
function buildPylon(ez, ey, L, R, wingY, wingT, zLE, thickness, material) {
  const top = wingY + wingT * 0.5;
  const bottom = ey + R * 0.45;
  const sh = new THREE.Shape();
  sh.moveTo(zLE + L * 0.12, top);
  sh.lineTo(zLE - L * 0.44, top);
  sh.lineTo(zLE - L * 0.30, bottom);
  sh.lineTo(zLE + L * 0.12, bottom);
  sh.closePath();

  const geo = new THREE.ExtrudeGeometry(sh, { depth: thickness, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2); // kształt (z,y) -> świat, głębokość wzdłuż X
  geo.translate(thickness / 2, 0, 0);
  const m = new THREE.Mesh(geo, material);
  m.position.x = ez;
  return m;
}

/* ------------------------------------------------------------------ */
/*  Podwozie                                                           */
/* ------------------------------------------------------------------ */

/** Goleń jako walec rozpięty między dwoma punktami (może być skośna). */
function buildStrut(from, to, radius, material) {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius * 0.88, len, STRUT_SEG, 1);
  const m = new THREE.Mesh(geo, material);
  m.position.copy(from).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return m;
}

/**
 * Wózek: 2 albo 4 koła ciasno wokół punktu kontaktu, żeby punkt z physics.js
 * leżał praktycznie na oponie, a nie w powietrzu między kołami.
 */
function buildBogie(center, wheelR, count, wheelGeo, material) {
  const g = new THREE.Group();
  const offs =
    count >= 4
      ? [[-0.62, -0.95], [0.62, -0.95], [-0.62, 0.95], [0.62, 0.95]]
      : [[-0.62, 0], [0.62, 0]];
  for (const [ox, oz] of offs) {
    const w = new THREE.Mesh(wheelGeo, material);
    w.scale.setScalar(wheelR);
    w.position.set(center.x + ox * wheelR, center.y, center.z + oz * wheelR);
    g.add(w);
  }
  return g;
}

/* ------------------------------------------------------------------ */
/*  Budowa modelu                                                      */
/* ------------------------------------------------------------------ */

/**
 * Zwraca { group, gearGroup, beacon, materials, engineGroups } gotowe na scenę.
 */
export function buildAircraftModel(spec) {
  const c = spec.colors;
  const panelColor = new THREE.Color(c.wing).multiplyScalar(0.8);
  const materials = {
    body: mat(c.body, { roughness: 0.42, metalness: 0.25 }),
    wing: mat(c.wing, { roughness: 0.5, metalness: 0.2, flat: true }),
    panel: mat(panelColor, { roughness: 0.6, metalness: 0.15, flat: true }),
    stripe: mat(c.stripe, { roughness: 0.4, metalness: 0.3, flat: true }),
    accent: mat(c.accent, { roughness: 0.4, metalness: 0.3, flat: true }),
    metal: mat(0x9aa3ad, { roughness: 0.35, metalness: 0.8 }),
    tyre: mat(0x1c1f24, { roughness: 0.9, metalness: 0 }),
    glass: mat(0x0d1a2b, { roughness: 0.1, metalness: 0.6, emissive: 0x16304f }),
    dark: mat(0x15191f, { roughness: 0.4, metalness: 0.6 }),
    nozzle: mat(0x2b2f36, { roughness: 0.5, metalness: 0.5, emissive: 0x331100 }),
  };

  const root = new THREE.Group();
  const B = spec.body;
  const W = spec.wing;
  const half = B.length / 2;
  const P = hullProfile(B);

  /* --- kadłub: dziób + walec + ogon w JEDNEJ bryle obrotowej ---
     Poprzednia wersja składała trzy walce; przez błąd znaku środek kadłuba
     lądował o 2*noseLen za daleko, zostawiając dziurę za kokpitem i wbijając
     kadłub w ogon. Jedna bryła nie ma jak się rozjechać. */
  root.add(buildHull(P, materials.body));

  // domknięcie końcówki ogona (wylot APU)
  const tailCap = new THREE.Mesh(new THREE.CircleGeometry(P.rTail, HULL_SEG), materials.dark);
  tailCap.position.set(0, P.upAt(half), half - 0.01);
  tailCap.name = 'hull-tailcap';
  root.add(tailCap);

  // kopuła radaru — mały akcent na samym czubku ogiwy
  const radome = new THREE.Mesh(new THREE.SphereGeometry(B.radius * 0.07, 8, 5), materials.stripe);
  // czubek kuli dokładnie na -body.length/2 — tam physics.js ma punkt „dziób"
  radome.position.set(0, 0, -half + B.radius * 0.07);
  root.add(radome);

  /* --- okna, owiewka kabiny i pas malowania: płaty leżące na poszyciu --- */
  const winZ0 = -half + B.noseLen * 1.02;
  const winZ1 = P.tailStart + B.tailLen * 0.28;
  const rows = B.deck === 'double' ? [1.10, 1.82] : [1.27];
  for (const th of rows) {
    for (const side of [-1, 1]) {
      root.add(
        buildHullPatch(P, winZ0, winZ1, side * (th - 0.075), side * (th + 0.075), 8, 1, 0.02, materials.glass, 'okna')
      );
    }
  }

  // pas malowania tuż pod najniższym rzędem okien
  const cheat = (B.deck === 'double' ? 1.82 : 1.27) + 0.33;
  for (const side of [-1, 1]) {
    root.add(
      buildHullPatch(
        P,
        -half + B.noseLen * 0.62,
        P.tailStart + B.tailLen * 0.55,
        side * (cheat - 0.09),
        side * (cheat + 0.09),
        9,
        1,
        0.015,
        materials.stripe,
        'pas'
      )
    );
  }

  // owiewka kabiny — ten sam profil, więc idealnie przylega do ogiwy
  root.add(
    buildHullPatch(
      P,
      -half + B.noseLen * 0.30,
      -half + B.noseLen * 0.80,
      -1.02,
      1.02,
      3,
      5,
      0.02,
      materials.glass,
      'owiewka-kabiny'
    )
  );

  /* --- skrzydła --- */
  const wingT = Math.max(0.5, W.rootChord * 0.07);
  const wingZ = -W.rootChord * 0.15;
  const wing = buildPlanform(
    { span: W.span, rootChord: W.rootChord, tipChord: W.tipChord, sweep: W.sweep, thickness: wingT },
    materials.wing
  );
  wing.position.set(0, W.y, wingZ);
  root.add(wing);

  // lotki (zewnętrznie) i klapy (przy kadłubie) — widoczne jako ciemniejsze pasy
  for (const side of [-1, 1]) {
    const aileron = buildControlStrip(W, side, 0.62, 0.92, 0.76, 1.0, wingT * 1.08, materials.panel);
    aileron.position.set(0, W.y, wingZ);
    root.add(aileron);
    const flap = buildControlStrip(W, side, 0.18, 0.55, 0.72, 1.0, wingT * 1.08, materials.panel);
    flap.position.set(0, W.y, wingZ);
    root.add(flap);
  }

  // owiewka na styku skrzydła z kadłubem (u górnopłata — grzbietowa)
  const highWing = W.y > B.radius * 0.35;
  const fairing = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), materials.body);
  fairing.scale.set(
    B.radius * (highWing ? 1.05 : 1.25),
    B.radius * (highWing ? 0.5 : 0.55),
    W.rootChord * 0.78
  );
  fairing.position.set(0, highWing ? B.radius * 0.55 : -B.radius * 0.35, W.rootChord * 0.28);
  root.add(fairing);

  // winglety — przesunięte do środka tak, by nie wystawały poza rozpiętość
  if (spec.id !== 'an225') {
    const wlW = 0.35;
    const wlH = W.tipChord * 0.9;
    const lean = 0.25;
    const outX = (wlW / 2) * Math.cos(lean) + (wlH / 2) * Math.sin(lean);
    for (const side of [-1, 1]) {
      const wl = new THREE.Mesh(
        new THREE.BoxGeometry(wlW, wlH, W.tipChord * 0.8),
        materials.stripe
      );
      wl.position.set(
        side * (W.span / 2 - outX),
        W.y + wlH * 0.5,
        wingZ + W.sweep + W.tipChord * 0.42
      );
      wl.rotation.z = side * -lean;
      root.add(wl);
    }
  }

  /* --- usterzenie ---
     Pozycje liczone tak, by krawędź spływu statecznika i steru kierunku
     kończyła się DOKŁADNIE na końcu kadłuba — bryła nie wystaje poza
     body.length, z którego physics.js liczy punkt „ogon". */
  const H = spec.hstab;
  // u A380 i B737 krawędź spływu statecznika jest skośna DO TYŁU
  // (sweep + tipChord > rootChord), więc o wysunięciu decyduje końcówka.
  const hstabZ = half - Math.max(H.rootChord, H.sweep + H.tipChord);
  const hstabT = Math.max(0.3, H.rootChord * 0.08);
  const hstab = buildPlanform(
    { span: H.span, rootChord: H.rootChord, tipChord: H.tipChord, sweep: H.sweep, thickness: hstabT },
    materials.wing
  );
  const hstabY = B.radius * 0.7;
  hstab.position.set(0, hstabY, hstabZ);
  root.add(hstab);

  for (const side of [-1, 1]) {
    const elev = buildControlStrip(H, side, 0.12, 0.95, 0.68, 1.0, hstabT * 1.1, materials.panel);
    elev.position.set(0, hstabY, hstabZ);
    root.add(elev);
  }

  const finThickness = Math.max(0.3, spec.fin.chord * 0.08);
  const finZ = half - spec.fin.chord;
  const finSweep = spec.fin.chord * 0.3;
  const finOffsets = spec.fin.type === 'twin' ? [-spec.fin.offset, spec.fin.offset] : [0];
  for (const ox of finOffsets) {
    const fin = buildFin(
      { height: spec.fin.height, chord: spec.fin.chord, sweep: finSweep, thickness: finThickness },
      materials.accent
    );
    fin.position.set(ox - finThickness / 2, hstabY, finZ);
    root.add(fin);

    // Ster kierunku: wąski pas przy krawędzi spływu steru. Ujemny skos sprawia,
    // że krawędź spływu steru pokrywa się z krawędzią spływu statecznika
    // (u góry jest ona pochylona DO PRZODU) i nic nie wystaje poza kadłub.
    const rudder = buildFin(
      {
        height: spec.fin.height * 0.88,
        chord: spec.fin.chord * 0.26,
        sweep: -spec.fin.chord * 0.1084,
        thickness: finThickness * 1.08,
        tipFrac: 0.26,
      },
      materials.panel
    );
    rudder.position.set(ox - finThickness * 0.54, hstabY, finZ + spec.fin.chord * 0.74);
    root.add(rudder);
  }

  /* --- silniki --- */
  const engineGroups = [];
  const engSegs = (spec.engines.spanFrac || spec.engines.positions).length >= 3 ? 10 : 12;
  for (const a of engineAnchors(spec)) {
    const e = buildEngine(spec, materials, engSegs);
    e.position.set(a.x, a.y, a.z);
    root.add(e);
    engineGroups.push(e);

    const zLE = wingZ + leadingEdgeAt(W, Math.abs(a.x) / (W.span / 2));
    root.add(
      buildPylon(
        a.x,
        a.y,
        spec.engines.length,
        spec.engines.radius,
        W.y,
        wingT,
        zLE,
        spec.engines.radius * 0.34,
        materials.wing
      )
    );
  }

  /* --- podwozie ---
     Koła muszą kończyć się DOKŁADNIE na -gear.height: tam physics.js stawia
     punkty kontaktu z pasem. Wcześniej goleń liczona jako
     gear.height - radius - wheelR wychodziła ujemna i maszyna wisiała
     0.3-0.9 m nad betonem. */
  const gearGroup = new THREE.Group();
  const wheelR = spec.gear.height * 0.17;
  const noseWheelR = wheelR * 0.8;
  const wheelGeo = new THREE.CylinderGeometry(1, 1, 0.7, WHEEL_SEG);
  wheelGeo.rotateZ(Math.PI / 2); // oś koła wzdłuż X
  const strutR = Math.max(0.12, wheelR * 0.24);

  const noseGearZ = -half + B.noseLen * 1.1;
  const noseContact = new THREE.Vector3(0, -spec.gear.height + noseWheelR, noseGearZ);
  gearGroup.add(
    buildStrut(
      new THREE.Vector3(0, -B.radius * 0.6, noseGearZ),
      noseContact,
      strutR * 0.8,
      materials.metal
    )
  );
  gearGroup.add(buildBogie(noseContact, noseWheelR, 2, wheelGeo, materials.tyre));

  const mainSpread = B.radius * 1.5;
  const mainGearZ = W.rootChord * 0.25;
  const bogies = spec.gear.wheels >= 5 ? 2 : 1;
  const wheelsPerBogie = spec.gear.wheels >= 5 ? 4 : 2;
  for (const side of [-1, 1]) {
    for (let b = 0; b < bogies; b++) {
      const x = side * (mainSpread + b * B.radius * 0.9);
      const z = mainGearZ + b * wheelR * 3.2;
      const contact = new THREE.Vector3(x, -spec.gear.height + wheelR, z);
      gearGroup.add(
        buildStrut(
          new THREE.Vector3(side * B.radius * 0.45, -B.radius * 0.5, z),
          contact,
          strutR,
          materials.metal
        )
      );
      gearGroup.add(buildBogie(contact, wheelR, wheelsPerBogie, wheelGeo, materials.tyre));
    }
  }
  root.add(gearGroup);

  // An-225 nosi podwozie w bocznych owiewkach kadłuba — bez nich golenie
  // wisiałyby przy burcie w powietrzu (górnopłat nie ma owiewki przy skrzydle).
  if (highWing) {
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), materials.body);
      pod.scale.set(B.radius * 0.42, B.radius * 0.62, W.rootChord * 1.1);
      pod.position.set(side * B.radius * 0.92, -B.radius * 0.5, mainGearZ + wheelR * 1.6);
      root.add(pod);
    }
  }

  /* --- światła nawigacyjne ---
     Promień odjęty od półrozpiętości: kula nie może wystawać poza wing.span,
     bo rozjechałby się zasięg bryły z deklaracją w spec. */
  const lightR = Math.max(0.25, W.span * 0.008);
  const navZ = wingZ + W.sweep + W.tipChord * 0.25;
  for (const [sx, color] of [[-1, 0xff3b30], [1, 0x34c759]]) {
    const l = new THREE.Mesh(
      new THREE.SphereGeometry(lightR, 6, 4),
      new THREE.MeshBasicMaterial({ color })
    );
    l.position.set(sx * (W.span / 2 - lightR), W.y + 0.25, navZ);
    root.add(l);
  }

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.2, W.span * 0.006), 6, 4),
    new THREE.MeshBasicMaterial({ color: 0xff2200 })
  );
  beacon.position.set(0, -B.radius * P.ovalY - 0.15, 0);
  root.add(beacon);

  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  return { group: root, gearGroup, beacon, materials, engineGroups };
}
