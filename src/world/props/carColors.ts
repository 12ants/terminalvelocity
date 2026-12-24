/**
 * The paints of a 90s street, sRGB. Shared by the cars that can be driven
 * (game/vehicles/carPaint.ts) and the still ones in the car parks (osmProps.ts), so the two
 * look like one town's cars.
 */
export const CAR_COLORS = {
  white: 0xd6d4cb,
  silver: 0x8b9196,
  black: 0x1c1f23,
  navy: 0x1b2c55,
  blue: 0x2f5d9b,
  sky: 0x6f9bb8,
  red: 0xa3161a,
  maroon: 0x561622,
  green: 0x173c33,
  grass: 0x4d7a4a,
  teal: 0x0a5a66,
  purple: 0x57357f,
  beige: 0xb8a67e,
  yellow: 0xc99a1e,
  orange: 0xb9531c,
  brown: 0x5a3b26,
  olive: 0x5d6238,
  grey: 0x565b60,
} as const;
