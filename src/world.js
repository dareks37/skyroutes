/**
 * world.js — budowa i animacja całego świata gry.
 *
 * Układ współrzędnych (zgodny z terrain.js / airports.js / physics.js):
 *   +X = wschód, -Z = północ, +Y = w górę. Wszystko w metrach.
 *   heading w stopniach: 0 = północ, 90 = wschód; wektor = (sin h, 0, -cos h).
 *
 * Kontrakt:
 *   const world = createWorld(scene);
 *   world.setDestination('ALP' | null);
 *   world.update(dt, aircraftPosition, camera, elapsed);
 *   world.sunLight  -> THREE.DirectionalLight
 *   world.dispose();
 *
 * Założenia wydajnościowe (gra ma chodzić na telefonie):
 *   - zero cieni (shadow maps), materiały Lambert/Basic zamiast Standard,
 *   - wszystko co powtarzalne (światła, chmury, drzewa, skały) na InstancedMesh,
 *   - teren to jedna siatka = jeden drawcall.
 */

import * as THREE from 'three';
import { WORLD_SIZE, SEA_LEVEL, terrainHeight, terrainColor } from './terrain.js';
import { AIRPORTS, runwayLabel } from './airports.js';

/* ------------------------------------------------------------------ */
/*  Stałe konfiguracyjne                                               */
/* ------------------------------------------------------------------ */

const TERRAIN_SEGMENTS = 320; // 321x321 wierzchołków, ~205k trójkątów, 1 drawcall
const SKY_RADIUS = 60000;
const SKY_TOP = 0x1b4fa8; // głęboki błękit zenitu
const SKY_HORIZON = 0xbcd6ea; // jasna mgiełka przy horyzoncie
const FOG_DENSITY = 0.000016;

const CLOUD_COUNT = 120;
const CLOUD_MIN_Y = 1200;
const CLOUD_MAX_Y = 3500;
const CLOUD_DRIFT = 7; // m/s — delikatny dryf na wschód

const TREE_COUNT = 520;
const ROCK_COUNT = 180;
const SCATTER_MIN_H = 5; // nie sadzimy w wodzie / na plaży
const SCATTER_MAX_H = 900; // ani powyżej górnej granicy lasu

const SHADOW_MAX_AGL = 800; // powyżej tej wysokości nad terenem cień znika

/* ------------------------------------------------------------------ */
/*  Deterministyczny RNG (mulberry32) — scena identyczna po restarcie   */
/* ------------------------------------------------------------------ */

function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/*  Mapowanie wierzchołka siatki terenu na współrzędne świata          */
/* ------------------------------------------------------------------ */

/**
 * PlaneGeometry(W, W, seg, seg) układa wierzchołki w XY, wiersz po wierszu:
 *   index = iy * (seg + 1) + ix
 *   px = -W/2 + ix * step
 *   py = +W/2 - iy * step
 * Po geometry.rotateX(-PI/2) punkt (px, py, 0) trafia na (px, 0, -py), czyli:
 *   x =  px = -W/2 + ix * step
 *   z = -py = -W/2 + iy * step
 * Dzięki temu oba indeksy rosną w tę samą stronę i mapowanie jest symetryczne.
 * Eksportowane, bo na tej samej funkcji opiera się weryfikacja zgodności
 * siatki z terrainHeight() używanym przez fizykę.
 */
export function _vertexToWorld(ix, iy, segments) {
  const step = WORLD_SIZE / segments;
  const half = WORLD_SIZE / 2;
  return { x: -half + ix * step, z: -half + iy * step };
}

/* ------------------------------------------------------------------ */
/*  Tekstury proceduralne (canvas)                                     */
/* ------------------------------------------------------------------ */

function newCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

/** Miękka plama — baza dla „placków" chmur. */
function makeCloudTexture() {
  const S = 128;
  const cv = newCanvas(S, S);
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Subtelna „kratka fal" dla wody — animujemy jej offset. */
function makeWaterTexture() {
  const S = 256;
  const cv = newCanvas(S, S);
  const g = cv.getContext('2d');
  g.fillStyle = '#dceaf6';
  g.fillRect(0, 0, S, S);

  const rng = makeRng(0x51ea);
  for (let i = 0; i < 260; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const w = 8 + rng() * 26;
    const h = 1.5 + rng() * 3;
    g.globalAlpha = 0.10 + rng() * 0.18;
    g.fillStyle = rng() > 0.5 ? '#ffffff' : '#9fc3dd';
    g.beginPath();
    g.ellipse(x, y, w, h, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 90);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Nawierzchnia pasa startowego: asfalt, przerywana oś, progi „zebra",
 * punkty celowania i numery pasa na obu końcach.
 *
 * Orientacja: canvas rysujemy w układzie, w którym oś pionowa obrazu
 * odpowiada długości pasa. Po nałożeniu na geometrię (patrz groundPlane)
 * górny brzeg obrazu (v = 1) leży na progu w kierunku `heading`, a dolny
 * (v = 0) na progu przeciwnym.
 */
function makeRunwayTexture(ap) {
  const W = 256;
  const H = 2048;
  const cv = newCanvas(W, H);
  const g = cv.getContext('2d');

  // metry -> piksele
  const mz = (m) => (m * H) / ap.runwayLength;
  const mx = (m) => (m * W) / ap.runwayWidth;

  // --- asfalt + ziarno ---
  g.fillStyle = '#2f3337';
  g.fillRect(0, 0, W, H);
  const rng = makeRng(0xa5f0 + ap.id.charCodeAt(0));
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(rng() * W, rng() * H, 1 + rng() * 10, 1 + rng() * 10);
  }
  // ciemniejszy ślad opon wzdłuż osi
  g.fillStyle = 'rgba(0,0,0,0.12)';
  g.fillRect(W * 0.34, 0, W * 0.07, H);
  g.fillRect(W * 0.59, 0, W * 0.07, H);

  const white = '#eceff2';
  const thrLen = mz(55); // długość pól „zebry"
  const endMargin = mz(12);

  // --- linie krawędziowe ---
  g.fillStyle = white;
  const edgeW = Math.max(2, mx(1.0));
  g.fillRect(mx(2.5), thrLen, edgeW, H - 2 * thrLen);
  g.fillRect(W - mx(2.5) - edgeW, thrLen, edgeW, H - 2 * thrLen);

  // --- przerywana linia środkowa (30 m kreska / 20 m przerwa) ---
  const dashW = Math.max(2, mx(0.9));
  const dash = mz(30);
  const gap = mz(20);
  for (let y = thrLen + gap; y < H - thrLen - dash; y += dash + gap) {
    g.fillRect(W / 2 - dashW / 2, y, dashW, dash);
  }

  // --- progi: zebra na obu końcach ---
  const bars = 8;
  const barW = mx(1.8);
  const barGap = (W - bars * barW) / (bars + 1);
  for (let i = 0; i < bars; i++) {
    const x = barGap + i * (barW + barGap);
    g.fillStyle = white;
    g.fillRect(x, endMargin, barW, thrLen - endMargin * 1.2);
    g.fillRect(x, H - thrLen, barW, thrLen - endMargin * 1.2);
  }

  // --- punkty celowania (dwa grube prostokąty ~400 m od progu) ---
  const aimW = mx(6);
  const aimL = mz(45);
  for (const yTop of [mz(400), H - mz(400) - aimL]) {
    g.fillStyle = white;
    g.fillRect(W / 2 - mx(12) - aimW, yTop, aimW, aimL);
    g.fillRect(W / 2 + mx(12), yTop, aimW, aimL);
  }

  // --- numery pasa ---
  const drawNumber = (label, yCenter, flip) => {
    g.save();
    g.translate(W / 2, yCenter);
    if (flip) g.rotate(Math.PI);
    g.fillStyle = white;
    g.font = `bold ${Math.round(W * 0.42)}px "Arial Narrow", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // lekkie rozstrzelenie cyfr, jak na prawdziwym pasie
    const chars = label.split('');
    const spacing = W * 0.3;
    chars.forEach((ch, i) => {
      g.fillText(ch, (i - (chars.length - 1) / 2) * spacing, 0);
    });
    g.restore();
  };
  // dół obrazu (v = 0) = próg, na który podchodzi się lecąc kursem `heading`
  drawNumber(runwayLabel(ap.heading), H - thrLen - mz(90), false);
  // góra obrazu (v = 1) = próg przeciwny, numer obrócony o 180°
  drawNumber(runwayLabel(ap.heading + 180), thrLen + mz(90), true);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8; // three przytnie do możliwości GPU
  return tex;
}

/* ------------------------------------------------------------------ */
/*  Pomocnicze                                                         */
/* ------------------------------------------------------------------ */

/**
 * Poziomy prostokąt: `width` wzdłuż lokalnego X, `length` wzdłuż lokalnego Z.
 * Po rotateX(-PI/2) brzeg v = 1 tekstury leży po stronie -Z.
 */
function groundPlane(width, length) {
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/* ------------------------------------------------------------------ */
/*  1. NIEBO                                                           */
/* ------------------------------------------------------------------ */

function buildSky() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      topColor: { value: new THREE.Color(SKY_TOP) },
      horizonColor: { value: new THREE.Color(SKY_HORIZON) },
      exponent: { value: 0.62 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform float exponent;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, exponent));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 24, 16), material);
  mesh.name = 'skyDome';
  mesh.renderOrder = -1000; // rysujemy jako pierwsze, reszta sceny idzie na wierzch
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  2. TEREN                                                           */
/* ------------------------------------------------------------------ */

function buildTerrain() {
  const seg = TERRAIN_SEGMENTS;
  const n = seg + 1;
  const step = WORLD_SIZE / seg;

  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2); // po obrocie: (px, py, 0) -> (px, 0, -py)

  // 1) wysokości dla całej siatki (indeks = iy * n + ix, zgodnie z PlaneGeometry)
  const heights = new Float32Array(n * n);
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const w = _vertexToWorld(ix, iy, seg);
      heights[iy * n + ix] = terrainHeight(w.x, w.z);
    }
  }

  // 2) wpisanie wysokości do atrybutu pozycji (modyfikujemy tylko Y)
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heights[i]);
  }
  pos.needsUpdate = true;

  // 3) kolory w wierzchołkach — nachylenie z różnic centralnych sąsiadów
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const i = iy * n + ix;
      const xl = heights[iy * n + Math.max(0, ix - 1)];
      const xr = heights[iy * n + Math.min(n - 1, ix + 1)];
      const zl = heights[Math.max(0, iy - 1) * n + ix];
      const zr = heights[Math.min(n - 1, iy + 1) * n + ix];
      const dx = (xr - xl) / (2 * step);
      const dz = (zr - zl) / (2 * step);
      const slope = Math.hypot(dx, dz);

      const c = terrainColor(heights[i], slope);
      // paleta w terrain.js jest podana „jak w sRGB" — konwertujemy do
      // przestrzeni roboczej, żeby kolory nie były wyblakłe.
      col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  3. WODA                                                            */
/* ------------------------------------------------------------------ */

function buildWater() {
  const tex = makeWaterTexture();
  const mat = new THREE.MeshLambertMaterial({
    color: 0x2f6f9e,
    map: tex,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(groundPlane(WORLD_SIZE * 1.6, WORLD_SIZE * 1.6), mat);
  mesh.position.y = SEA_LEVEL;
  mesh.renderOrder = 1;
  mesh.name = 'water';
  return mesh;
}

/* ------------------------------------------------------------------ */
/*  4. LOTNISKA                                                        */
/* ------------------------------------------------------------------ */

/**
 * Buduje jedną grupę na lotnisko.
 *
 * Grupa jest przesunięta na (ap.x, ap.elevation, ap.z) i obrócona o -heading
 * wokół Y. Dzięki temu w układzie lokalnym:
 *   -Z = kierunek kursu pasa (próg „wylotowy"),
 *   +X = prawa strona widziana z kabiny lecącej kursem `heading`,
 *   +Y = wysokość nad poziomem lotniska.
 * (sprawdzenie: R_y(-h) * (0,0,-1) = (sin h, 0, -cos h) = headingToVector(h))
 */
function buildAirport(ap, shared) {
  const grp = new THREE.Group();
  grp.name = ap.id;
  grp.position.set(ap.x, ap.elevation, ap.z);
  grp.rotation.y = -THREE.MathUtils.degToRad(ap.heading);

  const L = ap.runwayLength;
  const W = ap.runwayWidth;
  // (s = wzdłuż kursu, d = w bok) -> lokalne (x, z)
  const lx = (d) => d;
  const lz = (s) => -s;

  /* --- obrys: trawa / beton wokół pasa --- */
  const skirt = new THREE.Mesh(groundPlane(W + 220, L + 520), shared.matSkirt);
  skirt.position.y = 0.12;
  grp.add(skirt);

  /* --- nawierzchnia pasa --- */
  const runwayTex = makeRunwayTexture(ap);
  const runwayMat = new THREE.MeshLambertMaterial({ map: runwayTex });
  const runway = new THREE.Mesh(groundPlane(W, L), runwayMat);
  runway.position.y = 0.3; // nad terenem, żeby nie było z-fightingu
  runway.name = 'runway';
  grp.add(runway);

  /* --- droga kołowania + płyta postojowa --- */
  const taxi = new THREE.Mesh(groundPlane(45, L * 0.72), shared.matConcrete);
  taxi.position.set(lx(W / 2 + 95), 0.22, lz(0));
  grp.add(taxi);

  for (const s of [L * 0.3, -L * 0.3]) {
    const link = new THREE.Mesh(groundPlane(190, 42), shared.matConcrete);
    link.position.set(lx(W / 2 + 50), 0.22, lz(s));
    grp.add(link);
  }

  const apron = new THREE.Mesh(groundPlane(260, 460), shared.matConcrete);
  apron.position.set(lx(W / 2 + 250), 0.24, lz(0));
  grp.add(apron);

  /* --- terminal --- */
  const terminalX = lx(W / 2 + 430);
  const hall = new THREE.Mesh(new THREE.BoxGeometry(95, 26, 280), shared.matBuilding);
  hall.position.set(terminalX, 13, lz(0));
  grp.add(hall);

  const hallGlass = new THREE.Mesh(new THREE.BoxGeometry(97, 7, 272), shared.matGlass);
  hallGlass.position.set(terminalX, 16, lz(0));
  grp.add(hallGlass);

  for (const s of [190, -190]) {
    const wingBld = new THREE.Mesh(new THREE.BoxGeometry(62, 16, 110), shared.matBuilding);
    wingBld.position.set(terminalX - 10, 8, lz(s));
    grp.add(wingBld);

    const wingGlass = new THREE.Mesh(new THREE.BoxGeometry(64, 4, 104), shared.matGlass);
    wingGlass.position.set(terminalX - 10, 10, lz(s));
    grp.add(wingGlass);
  }

  /* --- wieża kontroli lotów --- */
  const towerX = lx(W / 2 + 330);
  const towerZ = lz(-230);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7, 9.5, 58, 12), shared.matBuilding);
  shaft.position.set(towerX, 29, towerZ);
  grp.add(shaft);

  const cab = new THREE.Mesh(new THREE.CylinderGeometry(14, 11, 11, 12), shared.matGlass);
  cab.position.set(towerX, 63, towerZ);
  grp.add(cab);

  const roof = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 2, 12), shared.matBuilding);
  roof.position.set(towerX, 69.5, towerZ);
  grp.add(roof);

  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 24, 6), shared.matMetal);
  antenna.position.set(towerX, 82, towerZ);
  grp.add(antenna);

  const antennaTip = new THREE.Mesh(shared.geoLightSphere, shared.matLightRed);
  antennaTip.position.set(towerX, 94.5, towerZ);
  antennaTip.scale.setScalar(2.2);
  grp.add(antennaTip);

  /* --- wiatrowskaz --- */
  const sockX = lx(-(W / 2 + 70));
  const sockZ = lz(L * 0.12);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 15, 6), shared.matMetal);
  mast.position.set(sockX, 7.5, sockZ);
  grp.add(mast);

  const sock = new THREE.Mesh(new THREE.ConeGeometry(3.2, 13, 8, 1, true), shared.matWindsock);
  sock.rotation.z = -Math.PI / 2; // oś stożka wzdłuż lokalnego +X
  sock.position.set(sockX + 7.5, 14.5, sockZ);
  sock.name = 'windsock';
  grp.add(sock);

  /* --- światła: wszystkie na jednym InstancedMesh (1 drawcall) --- */
  const defs = [];
  const add = (s, d, y, color, size) => defs.push({ s, d, y, color, size });

  // krawędziowe co ~150 m, białe
  const edgeD = W / 2 + 5;
  const edgeSteps = Math.floor(L / 150);
  for (let i = 0; i <= edgeSteps; i++) {
    const s = -L / 2 + (i * L) / edgeSteps;
    add(s, -edgeD, 1.0, 0xfff4d6, 3.2);
    add(s, edgeD, 1.0, 0xfff4d6, 3.2);
  }

  // progi (zielone) i końce pasa (czerwone)
  const across = 8;
  for (let i = 0; i < across; i++) {
    const d = -W / 2 + (i * W) / (across - 1);
    add(-L / 2, d, 1.0, 0x2ad46a, 3.0);
    add(L / 2, d, 1.0, 0x2ad46a, 3.0);
    add(-L / 2 - 28, d, 1.0, 0xff3322, 3.0);
    add(L / 2 + 28, d, 1.0, 0xff3322, 3.0);
  }

  // światła podejścia: ~900 m przed każdym progiem, w osi pasa
  for (const sign of [-1, 1]) {
    for (let k = 1; k <= 15; k++) {
      const s = sign * (L / 2 + k * 60);
      add(s, 0, 1.4, 0xffffff, 3.4);
      if (k === 8) {
        // poprzeczka 300 m przed progiem
        for (const d of [-45, -22, 22, 45]) add(s, d, 1.4, 0xffffff, 3.2);
      }
    }
  }

  // PAPI — po lewej stronie progu, patrząc z podchodzącego samolotu
  const papiColors = [0xffffff, 0xffffff, 0xff3322, 0xff3322];
  for (const sign of [-1, 1]) {
    const s = sign * (L / 2 - 330);
    for (let k = 0; k < 4; k++) {
      // dla progu -L/2 lewa strona to lokalne -X, dla +L/2 odwrotnie
      const d = -sign * (W / 2 + 28 + k * 11);
      add(s, d, 1.6, papiColors[k], 4.2);
    }
  }

  const lights = new THREE.InstancedMesh(shared.geoLightBox, shared.matLights, defs.length);
  lights.name = 'lights';
  lights.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  defs.forEach((o, i) => {
    dummy.position.set(lx(o.d), o.y, lz(o.s));
    dummy.scale.setScalar(o.size);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    lights.setMatrixAt(i, dummy.matrix);
    lights.setColorAt(i, tmpColor.setHex(o.color));
  });
  lights.instanceMatrix.needsUpdate = true;
  if (lights.instanceColor) lights.instanceColor.needsUpdate = true;
  grp.add(lights);

  /* --- słup światła nad celem (domyślnie wyłączony) --- */
  const pillarMat = new THREE.MeshBasicMaterial({
    color: ap.color,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const pillar = new THREE.Mesh(shared.geoPillar, pillarMat);
  pillar.position.set(0, 2000, 0); // lokalnie nad środkiem pasa
  pillar.visible = false;
  pillar.renderOrder = 2;
  pillar.name = 'pillar';
  grp.add(pillar);

  return { group: grp, pillar, windsock: sock };
}

/* ------------------------------------------------------------------ */
/*  5. CHMURY                                                          */
/* ------------------------------------------------------------------ */

function buildClouds() {
  const tex = makeCloudTexture();
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, CLOUD_COUNT);
  mesh.name = 'clouds';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  const rng = makeRng(0xc10d5);
  const data = [];
  const half = WORLD_SIZE / 2;
  for (let i = 0; i < CLOUD_COUNT; i++) {
    data.push({
      x: (rng() * 2 - 1) * half,
      y: CLOUD_MIN_Y + rng() * (CLOUD_MAX_Y - CLOUD_MIN_Y),
      z: (rng() * 2 - 1) * half,
      w: 900 + rng() * 2200,
      h: 260 + rng() * 420,
      speed: 0.6 + rng() * 0.9,
    });
  }
  return { mesh, data };
}

/* ------------------------------------------------------------------ */
/*  6. DRZEWA I SKAŁY (punkty orientacyjne)                            */
/* ------------------------------------------------------------------ */

function buildScatter() {
  const rng = makeRng(0x7bee5);
  const half = WORLD_SIZE / 2 - 1500;

  const trees = [];
  const rocks = [];
  const needed = TREE_COUNT + ROCK_COUNT;
  let guard = 0;

  while (trees.length + rocks.length < needed && guard < needed * 40) {
    guard++;
    const x = (rng() * 2 - 1) * half;
    const z = (rng() * 2 - 1) * half;

    // z dala od lotnisk — żeby nic nie rosło na pasie ani w strefie podejścia
    let nearAirport = false;
    for (const ap of AIRPORTS) {
      if (Math.hypot(x - ap.x, z - ap.z) < ap.flatRadius * 1.4) {
        nearAirport = true;
        break;
      }
    }
    if (nearAirport) continue;

    const h = terrainHeight(x, z);
    if (h < SCATTER_MIN_H || h > SCATTER_MAX_H) continue;

    const target = trees.length < TREE_COUNT ? trees : rocks;
    target.push({ x, y: h, z, s: 0.7 + rng() * 0.7, rot: rng() * Math.PI * 2 });
  }

  const dummy = new THREE.Object3D();

  // drzewa — stożki (korona) na wspólnej instancji
  const treeGeo = new THREE.ConeGeometry(26, 90, 6);
  treeGeo.translate(0, 45, 0); // podstawa w y = 0
  const treeMat = new THREE.MeshLambertMaterial({ color: 0x24401f, flatShading: true });
  const treeMesh = new THREE.InstancedMesh(treeGeo, treeMat, Math.max(1, trees.length));
  treeMesh.name = 'trees';
  trees.forEach((t, i) => {
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.rot, 0);
    dummy.scale.set(t.s, t.s * (0.8 + t.s * 0.4), t.s);
    dummy.updateMatrix();
    treeMesh.setMatrixAt(i, dummy.matrix);
  });
  treeMesh.instanceMatrix.needsUpdate = true;
  treeMesh.computeBoundingSphere();

  // skały — ostrosłupy (tetraedry)
  const rockGeo = new THREE.TetrahedronGeometry(34, 0);
  rockGeo.translate(0, 16, 0);
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x5c5a55, flatShading: true });
  const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, Math.max(1, rocks.length));
  rockMesh.name = 'rocks';
  rocks.forEach((r, i) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(0, r.rot, 0);
    dummy.scale.set(r.s * 1.2, r.s, r.s * 1.2);
    dummy.updateMatrix();
    rockMesh.setMatrixAt(i, dummy.matrix);
  });
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.computeBoundingSphere();

  return [treeMesh, rockMesh];
}

/* ------------------------------------------------------------------ */
/*  7. ŚWIAT                                                           */
/* ------------------------------------------------------------------ */

export function createWorld(scene) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  const horizon = new THREE.Color(SKY_HORIZON);
  scene.background = horizon.clone();
  scene.fog = new THREE.FogExp2(horizon.getHex(), FOG_DENSITY);

  /* --- niebo --- */
  const skyDome = buildSky();
  root.add(skyDome);

  /* --- oświetlenie (bez cieni) --- */
  const hemiLight = new THREE.HemisphereLight(0xbcd6ea, 0x3c4a33, 0.85);
  root.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff0d8, 1.35);
  sunLight.position.set(0.42, 0.82, 0.38).normalize().multiplyScalar(20000);
  sunLight.castShadow = false;
  root.add(sunLight);
  root.add(sunLight.target);

  const ambientLight = new THREE.AmbientLight(0xffffff, 0.18);
  root.add(ambientLight);

  /* --- teren i woda --- */
  const terrain = buildTerrain();
  root.add(terrain);

  const water = buildWater();
  root.add(water);

  /* --- współdzielone geometrie i materiały lotnisk --- */
  const shared = {
    geoLightBox: new THREE.BoxGeometry(1, 1, 1),
    geoLightSphere: new THREE.SphereGeometry(1, 6, 4),
    geoPillar: new THREE.CylinderGeometry(400, 400, 4000, 24, 1, true),
    matSkirt: new THREE.MeshLambertMaterial({ color: 0x3f5533 }),
    matConcrete: new THREE.MeshLambertMaterial({ color: 0x55595d }),
    matBuilding: new THREE.MeshLambertMaterial({ color: 0xc9ced6, flatShading: true }),
    matGlass: new THREE.MeshLambertMaterial({ color: 0x16263a, emissive: 0x0d1a2b }),
    matMetal: new THREE.MeshLambertMaterial({ color: 0x9aa3ad }),
    matWindsock: new THREE.MeshLambertMaterial({
      color: 0xff7a1a,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
    matLights: new THREE.MeshBasicMaterial({ toneMapped: false }),
    matLightRed: new THREE.MeshBasicMaterial({ color: 0xff2200, toneMapped: false }),
  };

  /* --- lotniska --- */
  const pillars = new Map();
  const windsocks = []; // podręczna lista — żeby nie szukać po nazwie co klatkę
  for (const ap of AIRPORTS) {
    const built = buildAirport(ap, shared);
    root.add(built.group);
    pillars.set(ap.id, built.pillar);
    windsocks.push({ mesh: built.windsock, phase: ap.x * 0.0001 });
  }

  /* --- chmury --- */
  const clouds = buildClouds();
  root.add(clouds.mesh);

  /* --- drzewa i skały --- */
  for (const m of buildScatter()) root.add(m);

  /* --- cień samolotu --- */
  const shadowGeo = new THREE.CircleGeometry(1, 24);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b1208,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  const aircraftShadow = new THREE.Mesh(shadowGeo, shadowMat);
  aircraftShadow.name = 'aircraftShadow';
  aircraftShadow.renderOrder = 2;
  aircraftShadow.visible = false;
  root.add(aircraftShadow);

  /* ---------------- stan i narzędzia pętli ---------------- */

  const cloudDummy = new THREE.Object3D();
  const halfWorld = WORLD_SIZE / 2;
  let destinationId = null;

  function setDestination(id) {
    destinationId = id ?? null;
    for (const [apId, pillar] of pillars) {
      pillar.visible = apId === destinationId;
    }
  }

  /**
   * @param {number} dt            czas klatki w sekundach
   * @param {THREE.Vector3} aircraftPosition pozycja samolotu (może być null)
   * @param {THREE.Camera} camera  aktywna kamera
   * @param {number} elapsed       czas od startu gry w sekundach
   */
  function update(dt, aircraftPosition, camera, elapsed) {
    const t = elapsed || 0;

    // --- kopuła nieba podąża za kamerą; skalujemy pod far plane ---
    if (camera) {
      skyDome.position.copy(camera.position);
      const far = camera.far || SKY_RADIUS * 2;
      skyDome.scale.setScalar(Math.min(1, Math.max(0.05, (far * 0.9) / SKY_RADIUS)));
    }

    // --- woda: dryf tekstury + delikatne pulsowanie jasności ---
    if (water.material.map) {
      water.material.map.offset.x = (t * 0.004) % 1;
      water.material.map.offset.y = (Math.sin(t * 0.07) * 0.02) % 1;
    }
    water.material.opacity = 0.84 + Math.sin(t * 0.5) * 0.02;

    // --- chmury: dryf + billboard tylko wokół osi Y ---
    let camX = 0;
    let camZ = 0;
    if (camera) {
      camX = camera.position.x;
      camZ = camera.position.z;
    }
    const shift = CLOUD_DRIFT * dt;
    for (let i = 0; i < clouds.data.length; i++) {
      const c = clouds.data[i];
      c.x += shift * c.speed;
      if (c.x > halfWorld) c.x -= WORLD_SIZE; // zawijanie mapy
      cloudDummy.position.set(c.x, c.y, c.z);
      cloudDummy.rotation.set(0, Math.atan2(camX - c.x, camZ - c.z), 0);
      cloudDummy.scale.set(c.w, c.h, 1);
      cloudDummy.updateMatrix();
      clouds.mesh.setMatrixAt(i, cloudDummy.matrix);
    }
    clouds.mesh.instanceMatrix.needsUpdate = true;

    // --- wiatrowskazy: leniwe kołysanie ---
    for (const w of windsocks) {
      w.mesh.rotation.y = Math.sin(t * 0.6 + w.phase) * 0.25;
    }

    // --- cień samolotu na terenie ---
    if (aircraftPosition) {
      const gh = terrainHeight(aircraftPosition.x, aircraftPosition.z);
      const agl = aircraftPosition.y - gh;
      if (agl > 2 && agl < SHADOW_MAX_AGL && gh > SEA_LEVEL - 2) {
        const fade = 1 - agl / SHADOW_MAX_AGL;
        aircraftShadow.visible = true;
        aircraftShadow.position.set(aircraftPosition.x, gh + 0.5, aircraftPosition.z);
        aircraftShadow.scale.setScalar(22 + agl * 0.045);
        aircraftShadow.material.opacity = 0.35 * fade * fade;
      } else {
        aircraftShadow.visible = false;
      }
    } else {
      aircraftShadow.visible = false;
    }
  }

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    root.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of list) {
          materials.add(m);
          for (const key of ['map', 'alphaMap', 'emissiveMap']) {
            if (m[key]) textures.add(m[key]);
          }
        }
      }
    });
    // geometrie współdzielone, które mogły nie trafić do żadnego mesha
    geometries.add(shared.geoLightBox);
    geometries.add(shared.geoLightSphere);
    geometries.add(shared.geoPillar);

    for (const t of textures) t.dispose();
    for (const m of materials) m.dispose();
    for (const g of geometries) g.dispose();

    root.clear();
    scene.remove(root);
    scene.fog = null;
    scene.background = null;
  }

  // start bez wskazanego celu
  setDestination(null);

  return { setDestination, update, sunLight, dispose };
}
