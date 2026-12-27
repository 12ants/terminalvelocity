/**
 * The GPS the bus driver sends the player for: it lies at the foot of Kaknästornet, turning
 * over its own glow, until the player walks over it. The phone's rules for reaching and
 * moving are its rules too (phonePickup.ts). There is no money in the game, so nothing is paid.
 */
import type { LngLat } from '@/world/types';

/** On the paving in front of the entrance, south of its low building. Checked against the
 * shipped tiles (gpsPickup.test.ts): off every footprint, the driveway and the trees. */
export const GPS_PICKUP_LOCATION: LngLat = { lng: 18.126725, lat: 59.334676 };

/** The story flag that records it has been found, saved with the rest of the story. */
export const GPS_FOUND_FLAG = 'gps:found';
