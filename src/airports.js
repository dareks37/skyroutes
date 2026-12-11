/**
 * Dane lotnisk. Układ współrzędnych świata:
 *   +X = wschód, -Z = północ, +Y = w górę (wszystko w metrach).
 *   heading w stopniach: 0 = północ, 90 = wschód.
 */

export const AIRPORTS = [
  {
    id: 'WAW',
    name: 'Warszawa Nizinna',
    city: 'teren płaski, długi pas — dobry na pierwszy lot',
    x: 0,
    z: 0,
    elevation: 110,
    heading: 90, // pas 09/27
    runwayLength: 3700,
    runwayWidth: 60,
    flatRadius: 3200,
    color: 0x4cc2ff,
  },
  {
    id: 'ALP',
    name: 'Alpenberg',
    city: 'wysoko w górach, krótki pas — poziom trudny',
    x: 24000,
    z: -16000,
    elevation: 740,
    heading: 150, // pas 15/33
    runwayLength: 3000,
    runwayWidth: 50,
    flatRadius: 2600,
    color: 0xffd24c,
  },
  {
    id: 'ISL',
    name: 'Isla Verde',
    city: 'nadmorskie, podejście nad wodą',
    x: -20000,
    z: 19000,
    elevation: 14,
    heading: 20, // pas 02/20
    runwayLength: 3400,
    runwayWidth: 55,
    flatRadius: 3000,
    color: 0x58e08a,
  },
];

export function getAirport(id) {
  return AIRPORTS.find((a) => a.id === id);
}

/** Wektor kierunku dla kursu w stopniach (0 = północ = -Z). */
export function headingToVector(deg) {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r), z: -Math.cos(r) };
}

/** Kurs (0-360) z wektora kierunku w płaszczyźnie XZ. */
export function vectorToHeading(x, z) {
  let deg = (Math.atan2(x, -z) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

/** Dwucyfrowe oznaczenie pasa, np. 90° -> "09". */
export function runwayLabel(deg) {
  const n = Math.round((((deg % 360) + 360) % 360) / 10) || 36;
  return String(n).padStart(2, '0');
}

/**
 * Punkt na osi pasa. t = -1 (jeden próg) .. +1 (drugi próg),
 * przy czym +1 leży w kierunku `heading`.
 */
export function runwayPoint(ap, t) {
  const dir = headingToVector(ap.heading);
  const half = ap.runwayLength / 2;
  return {
    x: ap.x + dir.x * half * t,
    z: ap.z + dir.z * half * t,
  };
}
