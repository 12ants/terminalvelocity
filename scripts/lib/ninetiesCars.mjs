/**
 * The cars of the 90s streets, as the numbers carBody.mjs builds them from. The first six
 * are shapes of the decade with no single model behind them; the Saabs and Ladas after them
 * are the older cars still on those streets, by their real proportions and without badges.
 * The keys are the file names: car_<key>.glb.
 *
 * Metres, with z = 0 at the middle of the car, +z the nose, +x the driver's side and y = 0
 * the road.
 *
 * - `edge`: the height of the body's top edge along the car, as [z, y] points: bonnet,
 *   window line, boot.
 * - `rowsFront`/`rowsRear`: the heights of the horizontal lines round each end: valance,
 *   lower bumper, bumper bottom, bumper top, lamp bottom, lamp top.
 * - `wear`: how far gone it is, 0 to 1: rust, dirt, chalked paint and dents (carWear.mjs).
 * - `glass`: the side windows' uprights, front to back, as [z at the window line, z at the
 *   roof, what lies between this one and the next].
 */
const FRONT_ROWS = [0.19, 0.29, 0.41, 0.55, 0.575, 0.7];
const REAR_ROWS = [0.22, 0.3, 0.42, 0.57, 0.63, 0.82];

export const NINETIES_CARS = {
  // The square one: upright glass, grey plastic bumpers and strips, plastic wheel covers.
  '90s_saloon': {
    wear: 0.55, bumpers: 'plastic', strip: 'plastic', wheel: 'cover',
    length: 4.7, halfWidth: 0.86, axles: [1.42, -1.27], roof: 1.46, tyre: 0.315,
    corner: [0.15, 0.1], bow: 0.07, taper: [0.05, 0.04], tumble: 0.13,
    edge: [[-2.35, 0.97], [-1.5, 0.98], [-0.2, 0.93], [0.9, 0.9], [1.7, 0.83], [2.35, 0.735]],
    rowsFront: FRONT_ROWS, rowsRear: REAR_ROWS,
    doors: [0.93, -0.13, -1.0],
    glass: [
      [0.98, 0.32, 'pillar'], [0.9, 0.24, 'glass'], [-0.09, -0.12, 'post'], [-0.17, -0.2, 'glass'],
      [-0.96, -0.88, 'pillar'], [-1.62, -1.12, 'end'],
    ],
    roofEnds: 0.03, screenBow: 0.1, front: { lampU: 0.56, grille: 'slats' }, rear: { lampU: 0.52 },
    plate: 'LUG 194',
  },
  // The same car with a long roof, as half the driveways of the decade had it.
  '90s_estate': {
    wear: 0.7, bumpers: 'plastic', strip: 'plastic', wheel: 'cover',
    length: 4.75, halfWidth: 0.86, axles: [1.44, -1.25], roof: 1.48, tyre: 0.315,
    corner: [0.12, 0.09], bow: 0.05, taper: [0.05, 0.02], tumble: 0.12,
    edge: [[-2.375, 0.95], [-1.5, 0.95], [-0.2, 0.93], [0.9, 0.9], [1.72, 0.83], [2.375, 0.735]],
    rowsFront: FRONT_ROWS, rowsRear: [0.22, 0.3, 0.42, 0.57, 0.63, 0.9],
    doors: [0.95, -0.11, -0.98],
    glass: [
      [1.0, 0.34, 'pillar'], [0.92, 0.26, 'glass'], [-0.07, -0.1, 'post'], [-0.15, -0.18, 'glass'],
      [-0.94, -0.94, 'post'], [-1.04, -1.04, 'glass'], [-1.92, -1.78, 'pillar'], [-2.2, -1.96, 'end'],
    ],
    roofEnds: 0.03, screenBow: 0.1, front: { lampU: 0.56, grille: 'slats' }, rear: { lampU: 0.72 },
    rails: true, plate: 'KLB 372',
  },
  // Late in the decade: long, low and rounded off, all in body colour on alloys.
  '90s_executive': {
    wear: 0.3, bumpers: 'paint', strip: 'paint', wheel: 'fan',
    length: 4.82, halfWidth: 0.9, axles: [1.45, -1.36], roof: 1.45, tyre: 0.325,
    corner: [0.28, 0.2], bow: 0.12, taper: [0.09, 0.09], tumble: 0.17,
    edge: [[-2.41, 0.92], [-1.8, 0.98], [-0.6, 0.95], [0.9, 0.9], [1.7, 0.82], [2.41, 0.68]],
    rowsFront: [0.17, 0.28, 0.4, 0.51, 0.53, 0.645], rowsRear: [0.21, 0.3, 0.42, 0.58, 0.64, 0.8],
    doors: [0.92, -0.18, -1.08],
    glass: [
      [1.06, 0.22, 'pillar'], [0.95, 0.12, 'glass'], [-0.14, -0.2, 'post'], [-0.22, -0.28, 'glass'],
      [-1.12, -0.96, 'pillar'], [-1.82, -1.04, 'end'],
    ],
    roofEnds: 0.06, screenBow: 0.14, front: { lampU: 0.5, grille: 'chrome' }, rear: { lampU: 0.46 },
    plate: 'ECO 918',
  },
  // Three doors, a deep front bumper and a lip over the back window.
  '90s_hatch': {
    wear: 0.5, bumpers: 'paint', strip: 'plastic', wheel: 'five',
    length: 4.02, halfWidth: 0.85, axles: [1.24, -1.23], roof: 1.43, tyre: 0.31,
    corner: [0.2, 0.14], bow: 0.09, taper: [0.06, 0.05], tumble: 0.15, flare: 0.03,
    edge: [[-2.01, 0.9], [-1.4, 0.93], [-0.2, 0.92], [0.7, 0.89], [1.4, 0.81], [2.01, 0.7]],
    rowsFront: [0.15, 0.25, 0.37, 0.52, 0.54, 0.665], rowsRear: [0.19, 0.28, 0.4, 0.56, 0.63, 0.84],
    doors: [0.74, -0.42],
    glass: [
      [0.85, 0.2, 'pillar'], [0.76, 0.11, 'glass'], [-0.38, -0.38, 'post'], [-0.47, -0.47, 'glass'],
      [-1.28, -1.12, 'pillar'], [-1.86, -1.46, 'end'],
    ],
    roofEnds: 0.05, screenBow: 0.11, front: { lampU: 0.55, grille: 'red', fogs: true }, rear: { lampU: 0.66 },
    lip: true, plate: 'GOA 160',
  },
  // Low, wide and glassy, with the wing on the boot.
  '90s_coupe': {
    wear: 0.4, bumpers: 'paint', strip: 'paint', wheel: 'five',
    length: 4.48, halfWidth: 0.89, axles: [1.32, -1.23], roof: 1.35, tyre: 0.32,
    corner: [0.34, 0.26], bow: 0.16, taper: [0.1, 0.08], tumble: 0.19, flare: 0.02,
    edge: [[-2.24, 0.89], [-1.7, 0.93], [-0.4, 0.86], [0.8, 0.82], [1.5, 0.76], [2.24, 0.6]],
    rowsFront: [0.14, 0.23, 0.35, 0.475, 0.485, 0.57], rowsRear: [0.2, 0.29, 0.41, 0.58, 0.63, 0.77],
    doors: [0.8, -0.48],
    glass: [
      [1.0, 0.1, 'pillar'], [0.86, 0.0, 'glass'], [-0.44, -0.4, 'post'], [-0.5, -0.46, 'glass'],
      [-1.04, -0.78, 'pillar'], [-1.72, -0.86, 'end'],
    ],
    roofEnds: 0.05, screenBow: 0.16, front: { lampU: 0.58, grille: 'none', fogs: true }, rear: { lampU: 0.42 },
    wing: true, plate: 'PLU 200',
  },
  // The jelly bean: short, tall and round, on narrow wheels.
  '90s_compact': {
    wear: 0.6, bumpers: 'plastic', strip: 'none', wheel: 'cover',
    length: 3.72, halfWidth: 0.81, axles: [1.15, -1.17], roof: 1.49, tyre: 0.285,
    corner: [0.3, 0.22], bow: 0.13, taper: [0.1, 0.08], tumble: 0.17,
    edge: [[-1.86, 0.88], [-1.3, 0.93], [-0.2, 0.92], [0.7, 0.9], [1.3, 0.83], [1.86, 0.68]],
    rowsFront: [0.17, 0.27, 0.38, 0.5, 0.52, 0.65], rowsRear: [0.2, 0.29, 0.4, 0.54, 0.62, 0.82],
    doors: [0.7, -0.44],
    glass: [
      [0.88, 0.22, 'pillar'], [0.77, 0.12, 'glass'], [-0.4, -0.38, 'post'], [-0.48, -0.46, 'glass'],
      [-1.18, -1.0, 'pillar'], [-1.68, -1.26, 'end'],
    ],
    roofEnds: 0.07, screenBow: 0.14, front: { lampU: 0.5, grille: 'none' }, rear: { lampU: 0.66 },
    plate: 'BUB 527',
  },
  // The long-nosed one: a short upright cabin, a deep curved screen and a tail that slopes
  // all the way down.
  saab_900: {
    wear: 0.6, bumpers: 'plastic', strip: 'plastic', wheel: 'fan',
    length: 4.68, halfWidth: 0.845, axles: [1.36, -1.16], roof: 1.45, tyre: 0.31,
    corner: [0.13, 0.12], bow: 0.12, taper: [0.09, 0.12], tumble: 0.15,
    edge: [[-2.34, 0.8], [-1.7, 0.92], [-0.6, 0.93], [0.7, 0.92], [1.6, 0.87], [2.34, 0.76]],
    rowsFront: [0.2, 0.3, 0.43, 0.57, 0.59, 0.725], rowsRear: [0.24, 0.32, 0.43, 0.57, 0.6, 0.74],
    doors: [0.66, -0.58],
    glass: [
      [0.7, 0.36, 'pillar'], [0.62, 0.28, 'glass'], [-0.54, -0.52, 'post'], [-0.62, -0.6, 'glass'],
      [-1.2, -1.0, 'pillar'], [-2.06, -0.98, 'end'],
    ],
    roofEnds: 0.05, screenBow: 0.24, front: { lampU: 0.5, grille: 'slats' }, rear: { lampU: 0.52 },
    plate: 'BAB 900',
  },
  // The big one, five doors and a hatch.
  saab_9000: {
    wear: 0.45, bumpers: 'plastic', strip: 'plastic', wheel: 'five',
    length: 4.64, halfWidth: 0.88, axles: [1.42, -1.25], roof: 1.45, tyre: 0.315,
    corner: [0.16, 0.12], bow: 0.09, taper: [0.07, 0.07], tumble: 0.15,
    edge: [[-2.32, 0.94], [-1.7, 0.97], [-0.4, 0.94], [0.9, 0.91], [1.7, 0.83], [2.32, 0.72]],
    rowsFront: [0.17, 0.28, 0.41, 0.55, 0.57, 0.685], rowsRear: [0.21, 0.3, 0.42, 0.57, 0.63, 0.81],
    doors: [0.92, -0.14, -1.02],
    glass: [
      [1.04, 0.36, 'pillar'], [0.95, 0.27, 'glass'], [-0.1, -0.13, 'post'], [-0.18, -0.21, 'glass'],
      [-0.98, -0.92, 'post'], [-1.06, -1.0, 'glass'], [-1.42, -1.16, 'pillar'], [-1.98, -1.24, 'end'],
    ],
    roofEnds: 0.05, screenBow: 0.13, front: { lampU: 0.5, grille: 'slats' }, rear: { lampU: 0.54 },
    plate: 'TRO 931',
  },
  // A box with a box on it, bright bumpers and a great deal of rust.
  lada_2105: {
    wear: 0.95, bumpers: 'chrome', strip: 'none', wheel: 'cover',
    length: 4.13, halfWidth: 0.81, axles: [1.36, -1.07], roof: 1.47, tyre: 0.295,
    corner: [0.06, 0.05], bow: 0.02, taper: [0.02, 0.03], tumble: 0.12,
    edge: [[-2.065, 0.93], [-1.3, 0.945], [0, 0.94], [0.8, 0.925], [1.5, 0.89], [2.065, 0.83]],
    rowsFront: [0.24, 0.33, 0.44, 0.545, 0.6, 0.79], rowsRear: [0.26, 0.34, 0.44, 0.545, 0.62, 0.84],
    doors: [0.8, -0.16, -0.94],
    glass: [
      [0.8, 0.4, 'pillar'], [0.73, 0.33, 'glass'], [-0.12, -0.14, 'post'], [-0.19, -0.21, 'glass'],
      [-0.86, -0.82, 'pillar'], [-1.32, -1.04, 'end'],
    ],
    roofEnds: 0.025, screenBow: 0.06, front: { lampU: 0.58, grille: 'slats' }, rear: { lampU: 0.56 },
    plate: 'LAD 215',
  },
  lada_2104: {
    wear: 0.85, bumpers: 'chrome', strip: 'none', wheel: 'cover',
    length: 4.12, halfWidth: 0.81, axles: [1.355, -1.075], roof: 1.48, tyre: 0.295,
    corner: [0.06, 0.05], bow: 0.02, taper: [0.02, 0.01], tumble: 0.12,
    edge: [[-2.06, 0.93], [-1.3, 0.945], [0, 0.94], [0.8, 0.925], [1.5, 0.89], [2.06, 0.83]],
    rowsFront: [0.24, 0.33, 0.44, 0.545, 0.6, 0.79], rowsRear: [0.26, 0.34, 0.44, 0.545, 0.6, 0.88],
    doors: [0.8, -0.16, -0.94],
    glass: [
      [0.8, 0.4, 'pillar'], [0.73, 0.33, 'glass'], [-0.12, -0.14, 'post'], [-0.19, -0.21, 'glass'],
      [-0.88, -0.88, 'post'], [-0.96, -0.96, 'glass'], [-1.74, -1.64, 'pillar'], [-1.95, -1.76, 'end'],
    ],
    roofEnds: 0.025, screenBow: 0.06, front: { lampU: 0.58, grille: 'slats' }, rear: { lampU: 0.74 },
    rails: true, plate: 'LAD 214',
  },
  // The wedge, all grey plastic at both ends.
  lada_samara: {
    wear: 0.8, bumpers: 'plastic', strip: 'plastic', wheel: 'cover',
    length: 4.0, halfWidth: 0.825, axles: [1.26, -1.2], roof: 1.43, tyre: 0.29,
    corner: [0.1, 0.08], bow: 0.04, taper: [0.04, 0.04], tumble: 0.14,
    edge: [[-2, 0.94], [-1.4, 0.95], [-0.2, 0.92], [0.7, 0.89], [1.4, 0.82], [2, 0.735]],
    rowsFront: [0.2, 0.3, 0.41, 0.56, 0.58, 0.7], rowsRear: [0.23, 0.31, 0.42, 0.57, 0.63, 0.83],
    doors: [0.74, -0.48],
    glass: [
      [0.86, 0.26, 'pillar'], [0.77, 0.17, 'glass'], [-0.44, -0.44, 'post'], [-0.52, -0.52, 'glass'],
      [-1.3, -1.16, 'pillar'], [-1.88, -1.4, 'end'],
    ],
    roofEnds: 0.03, screenBow: 0.08, front: { lampU: 0.58, grille: 'none' }, rear: { lampU: 0.66 },
    plate: 'LAD 218',
  },
  // Short, tall and on big wheels, with round lamps.
  lada_niva: {
    wear: 0.9, bumpers: 'chrome', strip: 'none', wheel: 'cover',
    length: 3.72, halfWidth: 0.84, axles: [1.12, -1.08], roof: 1.66, tyre: 0.345, lift: 0.13,
    corner: [0.07, 0.06], bow: 0.02, taper: [0.03, 0.02], tumble: 0.12, flare: 0.025,
    edge: [[-1.86, 1.06], [-1.2, 1.07], [0, 1.07], [0.6, 1.06], [1.2, 1.02], [1.86, 0.97]],
    rowsFront: [0.36, 0.45, 0.55, 0.65, 0.7, 0.93], rowsRear: [0.38, 0.46, 0.55, 0.65, 0.72, 0.94],
    doors: [0.62, -0.46],
    glass: [
      [0.66, 0.34, 'pillar'], [0.58, 0.26, 'glass'], [-0.42, -0.43, 'post'], [-0.5, -0.51, 'glass'],
      [-1.32, -1.22, 'pillar'], [-1.72, -1.42, 'end'],
    ],
    roofEnds: 0.025, screenBow: 0.05, front: { lampU: 0.58, grille: 'slats', round: true }, rear: { lampU: 0.72 },
    plate: 'LAD 221',
  },
};
