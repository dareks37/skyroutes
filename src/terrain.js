import { AIRPORTS } from './airports.js';

/* ---------- prosty, deterministyczny szum wartościowy ---------- */

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smoothstep01(x - xi);
  const v = smoothstep01(y - yi);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, octaves = 4) {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return smoothstep01(t);
}

/* ---------- ukształtowanie terenu ---------- */

export const WORLD_SIZE = 90000; // bok mapy w metrach
export const SEA_LEVEL = 0;

/** Wysokość terenu w metrach dla punktu (x, z). Lotniska są spłaszczone. */
export function terrainHeight(x, z) {
  // duże pasma górskie
  const base = fbm(x / 11000 + 13.7, z / 11000 - 5.2, 4);
  let h = Math.pow(base, 2.4) * 2600 - 90;

  // pagórki i faktura
  h += (fbm(x / 2600 - 2.1, z / 2600 + 7.4, 3) - 0.5) * 220;
  h += (fbm(x / 700, z / 700, 2) - 0.5) * 35;

  // wygładzenie wokół lotnisk
  for (const ap of AIRPORTS) {
    const d = Math.hypot(x - ap.x, z - ap.z);
    const outer = ap.flatRadius * 2.6;
    if (d < outer) {
      const t = 1 - smoothstep(ap.flatRadius, outer, d);
      h = h * (1 - t) + ap.elevation * t;
    }
  }

  return h;
}

/** Kolor terenu zależny od wysokości i nachylenia (zwraca [r,g,b] 0..1). */
export function terrainColor(h, slope) {
  let c;
  if (h < 4) c = [0.76, 0.71, 0.52]; // plaża
  else if (h < 260) c = [0.27, 0.42, 0.22]; // łąki
  else if (h < 700) c = [0.24, 0.36, 0.2] // lasy
  else if (h < 1400) c = [0.38, 0.35, 0.3]; // skały
  else c = [0.86, 0.88, 0.92]; // śnieg

  // strome zbocza = skała
  const rock = smoothstep(0.35, 0.75, slope);
  c = [
    c[0] * (1 - rock) + 0.36 * rock,
    c[1] * (1 - rock) + 0.33 * rock,
    c[2] * (1 - rock) + 0.3 * rock,
  ];

  // delikatne zróżnicowanie
  return c;
}
