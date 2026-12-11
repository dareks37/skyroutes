import * as THREE from 'three';

/**
 * Specyfikacje samolotów. Wymiary w metrach, osiągi w SI.
 * Dziób samolotu patrzy w kierunku -Z modelu.
 */
export const AIRCRAFT = [
  {
    id: 'an225',
    name: 'Antonow An-225 Mrija',
    short: 'An-225',
    role: 'Cargo • 6 silników • gigant',
    desc: 'Najcięższy samolot świata. Rozpędza się powoli, w zakrętach ciężki jak czołg, potrzebuje długiego pasa.',
    body: { length: 84, radius: 4.4, noseLen: 9, tailLen: 14, deck: 'single' },
    wing: { span: 88, rootChord: 15, tipChord: 5, sweep: 7, y: 2.6 },
    hstab: { span: 32, rootChord: 7, tipChord: 3, sweep: 3 },
    fin: { type: 'twin', height: 11, chord: 9, offset: 14 },
    engines: { positions: [0.22, 0.38, 0.54], radius: 2.0, length: 7.5, y: -2.2 },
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
    engines: { positions: [0.26, 0.47], radius: 1.8, length: 7, y: -2.6 },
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
    engines: { positions: [0.3], radius: 1.3, length: 4.6, y: -1.5 },
    gear: { height: 2.6, wheels: 3 },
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
/*  Budowa modelu 3D z brył podstawowych                               */
/* ------------------------------------------------------------------ */

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.55,
    metalness: opts.metalness ?? 0.15,
    side: opts.side ?? THREE.FrontSide,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
  });
}

/**
 * Symetryczny płat (skrzydło / statecznik poziomy) jako wyciągnięty kształt.
 * Układ: X = rozpiętość, Z = cięciwa (+Z w stronę ogona), Y = grubość.
 */
function buildPlanform({ span, rootChord, tipChord, sweep, thickness }, material) {
  const h = span / 2;
  const s = new THREE.Shape();
  s.moveTo(-h, sweep);
  s.lineTo(0, 0);
  s.lineTo(h, sweep);
  s.lineTo(h, sweep + tipChord);
  s.lineTo(0, rootChord);
  s.lineTo(-h, sweep + tipChord);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

/** Statecznik pionowy: X = grubość, Y = wysokość, Z = cięciwa. */
function buildFin({ height, chord, sweep = 0, thickness }, material) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(0, chord);
  s.lineTo(height, sweep + chord * 0.42);
  s.lineTo(height, sweep + chord * 0.08);
  s.closePath();

  // shape: X = wysokość, Y = cięciwa -> obrót tak, by X->Y, Y->Z
  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.rotateZ(Math.PI / 2); // X -> Y
  geo.rotateY(Math.PI / 2); // głębokość wzdłuż X
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, material);
  m.rotation.set(0, 0, 0);
  return m;
}

function buildEngine(spec, materials) {
  const g = new THREE.Group();
  const { radius, length } = spec.engines;

  const nacelle = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 0.88, length, 14, 1, true),
    materials.body
  );
  nacelle.rotation.x = Math.PI / 2;
  g.add(nacelle);

  const lip = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.97, radius * 0.1, 8, 16),
    materials.stripe
  );
  lip.position.z = -length / 2;
  g.add(lip);

  const fan = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.9, 16),
    mat(0x1a1f27, { roughness: 0.4, metalness: 0.6 })
  );
  fan.position.z = -length / 2 + 0.6;
  fan.rotation.y = Math.PI;
  g.add(fan);

  const exhaust = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.6, 14),
    mat(0x2b2f36, { emissive: 0x331100 })
  );
  exhaust.position.z = length / 2 + 0.01;
  g.add(exhaust);

  return g;
}

function buildGearLeg(strutLen, wheelRadius, materials, wheels = 2) {
  const g = new THREE.Group();
  const strut = new THREE.Mesh(
    new THREE.CylinderGeometry(wheelRadius * 0.22, wheelRadius * 0.22, strutLen, 8),
    materials.metal
  );
  strut.position.y = -strutLen / 2;
  g.add(strut);

  const axleSpan = wheelRadius * 1.6;
  for (let i = 0; i < wheels; i++) {
    const w = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelRadius * 0.7, 12),
      materials.tyre
    );
    w.rotation.z = Math.PI / 2;
    w.position.set((i - (wheels - 1) / 2) * axleSpan, -strutLen, 0);
    g.add(w);
  }
  return g;
}

/**
 * Zwraca { group, gearGroup, engineGlows } gotowe do wstawienia na scenę.
 */
export function buildAircraftModel(spec) {
  const c = spec.colors;
  const materials = {
    body: mat(c.body, { roughness: 0.45, metalness: 0.25 }),
    wing: mat(c.wing, { roughness: 0.5, metalness: 0.2 }),
    stripe: mat(c.stripe, { roughness: 0.4, metalness: 0.3 }),
    accent: mat(c.accent, { roughness: 0.4, metalness: 0.3 }),
    metal: mat(0x9aa3ad, { roughness: 0.35, metalness: 0.8 }),
    tyre: mat(0x1c1f24, { roughness: 0.9, metalness: 0 }),
    glass: mat(0x0d1a2b, { roughness: 0.1, metalness: 0.6, emissive: 0x16304f }),
  };

  const root = new THREE.Group();
  const B = spec.body;
  const half = B.length / 2;
  const bodyLen = B.length - B.noseLen - B.tailLen;

  /* --- kadłub --- */
  const fuselage = new THREE.Mesh(
    new THREE.CylinderGeometry(B.radius, B.radius, bodyLen, 20, 1),
    materials.body
  );
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = half - B.noseLen - bodyLen / 2;
  if (B.deck === 'double') fuselage.scale.set(1, 1, 1.12); // lekko owalny przekrój
  root.add(fuselage);

  const nose = new THREE.Mesh(
    new THREE.CylinderGeometry(B.radius * 0.18, B.radius, B.noseLen, 20, 1),
    materials.body
  );
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -half + B.noseLen / 2;
  root.add(nose);

  const noseCap = new THREE.Mesh(new THREE.SphereGeometry(B.radius * 0.19, 12, 8), materials.stripe);
  noseCap.position.z = -half + 0.1;
  root.add(noseCap);

  const tail = new THREE.Mesh(
    new THREE.CylinderGeometry(B.radius * 0.22, B.radius, B.tailLen, 20, 1),
    materials.body
  );
  tail.rotation.x = Math.PI / 2;
  tail.position.set(0, B.radius * 0.35, half - B.tailLen / 2);
  root.add(tail);

  /* --- okna i pas malowania --- */
  const windowRows = B.deck === 'double' ? 2 : 1;
  for (let r = 0; r < windowRows; r++) {
    const yy = B.deck === 'double' ? (r === 0 ? B.radius * 0.45 : -B.radius * 0.25) : B.radius * 0.3;
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, B.radius * 0.22, bodyLen * 0.92),
        materials.glass
      );
      strip.position.set(side * B.radius * 0.97, yy, fuselage.position.z);
      root.add(strip);
    }
  }

  const cockpit = new THREE.Mesh(
    new THREE.BoxGeometry(B.radius * 1.3, B.radius * 0.4, B.noseLen * 0.4),
    materials.glass
  );
  cockpit.position.set(0, B.radius * 0.45, -half + B.noseLen * 0.55);
  root.add(cockpit);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(B.radius * 2.04, B.radius * 0.3, B.length * 0.72),
    materials.stripe
  );
  stripe.position.set(0, -B.radius * 0.5, 0);
  root.add(stripe);

  /* --- skrzydła --- */
  const wing = buildPlanform(
    {
      span: spec.wing.span,
      rootChord: spec.wing.rootChord,
      tipChord: spec.wing.tipChord,
      sweep: spec.wing.sweep,
      thickness: Math.max(0.5, spec.wing.rootChord * 0.07),
    },
    materials.wing
  );
  wing.position.set(0, spec.wing.y, -spec.wing.rootChord * 0.15);
  root.add(wing);

  // winglety
  if (spec.id !== 'an225') {
    for (const side of [-1, 1]) {
      const wl = new THREE.Mesh(
        new THREE.BoxGeometry(0.35, spec.wing.tipChord * 0.9, spec.wing.tipChord * 0.8),
        materials.stripe
      );
      wl.position.set(
        (side * spec.wing.span) / 2,
        spec.wing.y + spec.wing.tipChord * 0.45,
        -spec.wing.rootChord * 0.15 + spec.wing.sweep + spec.wing.tipChord * 0.5
      );
      wl.rotation.z = side * -0.25;
      root.add(wl);
    }
  }

  /* --- usterzenie --- */
  const hstabZ = half - spec.hstab.rootChord * 0.9;
  const hstab = buildPlanform(
    {
      span: spec.hstab.span,
      rootChord: spec.hstab.rootChord,
      tipChord: spec.hstab.tipChord,
      sweep: spec.hstab.sweep,
      thickness: Math.max(0.3, spec.hstab.rootChord * 0.08),
    },
    materials.wing
  );
  hstab.position.set(0, B.radius * 0.7, hstabZ);
  root.add(hstab);

  const finThickness = Math.max(0.3, spec.fin.chord * 0.08);
  const finOffsets = spec.fin.type === 'twin' ? [-spec.fin.offset, spec.fin.offset] : [0];
  for (const ox of finOffsets) {
    const fin = buildFin(
      { height: spec.fin.height, chord: spec.fin.chord, sweep: spec.fin.chord * 0.3, thickness: finThickness },
      materials.accent
    );
    fin.position.set(ox - finThickness / 2, B.radius * 0.7, hstabZ - spec.fin.chord * 0.1);
    root.add(fin);
  }

  /* --- silniki --- */
  const engineGroups = [];
  for (const posFrac of spec.engines.positions) {
    for (const side of [-1, 1]) {
      const e = buildEngine(spec, materials);
      const ex = side * (spec.wing.span / 2) * posFrac * 2;
      const sweepAtX = (Math.abs(ex) / (spec.wing.span / 2)) * spec.wing.sweep;
      e.position.set(
        ex,
        spec.wing.y + spec.engines.y,
        -spec.wing.rootChord * 0.15 + sweepAtX - spec.engines.length * 0.35
      );
      root.add(e);
      engineGroups.push(e);

      const pylon = new THREE.Mesh(
        new THREE.BoxGeometry(spec.engines.radius * 0.5, Math.abs(spec.engines.y), spec.engines.length * 0.5),
        materials.wing
      );
      pylon.position.set(ex, spec.wing.y + spec.engines.y / 2, e.position.z + spec.engines.length * 0.2);
      root.add(pylon);
    }
  }

  /* --- podwozie --- */
  const gearGroup = new THREE.Group();
  const wheelR = spec.gear.height * 0.17;
  const strutLen = spec.gear.height - B.radius - wheelR;

  const noseGear = buildGearLeg(strutLen * 0.9, wheelR * 0.8, materials, 2);
  noseGear.position.set(0, -B.radius * 0.85, -half + B.noseLen * 1.1);
  gearGroup.add(noseGear);

  const mainSpread = B.radius * 1.5;
  for (const side of [-1, 1]) {
    const bogies = spec.gear.wheels >= 5 ? 2 : 1;
    for (let b = 0; b < bogies; b++) {
      const leg = buildGearLeg(strutLen, wheelR, materials, spec.gear.wheels >= 5 ? 4 : 2);
      leg.position.set(
        side * (mainSpread + b * B.radius * 0.9),
        -B.radius * 0.85,
        spec.wing.rootChord * 0.25 + b * 2.5
      );
      gearGroup.add(leg);
    }
  }
  root.add(gearGroup);

  /* --- światła nawigacyjne --- */
  const lights = [];
  const lightDefs = [
    { x: -spec.wing.span / 2, color: 0xff3b30 },
    { x: spec.wing.span / 2, color: 0x34c759 },
  ];
  for (const d of lightDefs) {
    const l = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.25, spec.wing.span * 0.008), 8, 6),
      new THREE.MeshBasicMaterial({ color: d.color })
    );
    l.position.set(d.x, spec.wing.y + 0.3, -spec.wing.rootChord * 0.15 + spec.wing.sweep);
    root.add(l);
    lights.push(l);
  }

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(0.2, spec.wing.span * 0.006), 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2200 })
  );
  beacon.position.set(0, -B.radius - 0.2, 0);
  root.add(beacon);

  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  return { group: root, gearGroup, beacon, materials, engineGroups };
}
