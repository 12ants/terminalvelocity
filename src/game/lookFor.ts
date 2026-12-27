/**
 * The types of place a player can look for, in the order the panel lists them, and what the
 * map calls each. Subclasses where a class mixes things: the tiles' `fuel` is mostly
 * charging posts, which have no gas to loot.
 */
import type { PoiKind } from '@/world/providers/poiSearch';
import type { LngLat } from '@/world/types';
import { GPS_PICKUP_LOCATION } from './quests/gpsPickup';

export type LookForType =
  | 'landmark' | 'gas' | 'food' | 'cafe' | 'bar' | 'grocery' | 'shop' | 'hotel' | 'train' | 'bus'
  | 'parking' | 'sight' | 'park' | 'sport' | 'health';

interface LookForEntry {
  label: string;
  /** One of them, for a place the map has no name for. */
  one: string;
  classes: ReadonlySet<string>;
  only?: ReadonlySet<string>;
  except?: ReadonlySet<string>;
}

const entry = (label: string, one: string, classes: string[], filter: { only?: string[]; except?: string[] } = {}): LookForEntry => ({
  label, one, classes: new Set(classes),
  ...(filter.only ? { only: new Set(filter.only) } : {}),
  ...(filter.except ? { except: new Set(filter.except) } : {}),
});

export const LOOK_FOR: Readonly<Record<LookForType, LookForEntry>> = {
  // Listed by name, not by what the tiles call them (landmarkSearch.ts).
  landmark: entry('Landmarks', 'Landmark', []),
  gas: entry('Gas stations', 'Gas station', ['fuel'], { only: ['fuel'] }),
  food: entry('Restaurants', 'Restaurant', ['restaurant', 'fast_food']),
  cafe: entry('Cafés', 'Café', ['cafe', 'bakery', 'ice_cream']),
  bar: entry('Bars and pubs', 'Bar', ['bar', 'beer']),
  grocery: entry('Food shops', 'Food shop', ['grocery', 'shop', 'alcohol_shop', 'butcher'], {
    only: ['supermarket', 'deli', 'greengrocer', 'marketplace', 'convenience', 'kiosk', 'butcher', 'alcohol', 'wine', 'beverages'],
  }),
  shop: entry('Other shops', 'Shop', ['shop', 'clothing_store', 'music', 'car', 'bicycle'], { except: ['convenience', 'kiosk'] }),
  hotel: entry('Hotels', 'Hotel', ['lodging', 'campsite']),
  train: entry('Trains and metro', 'Station', ['railway']),
  bus: entry('Bus stops', 'Bus stop', ['bus']),
  parking: entry('Parking', 'Car park', ['parking']),
  sight: entry('Sights and museums', 'Sight', ['museum', 'attraction', 'castle', 'monument', 'art_gallery', 'theatre', 'cinema', 'zoo', 'theme_park'], { except: ['artwork'] }),
  park: entry('Parks', 'Park', ['park', 'garden', 'playground', 'picnic_site', 'dog_park'], { except: ['bbq'] }),
  sport: entry('Sports', 'Sports ground', ['pitch', 'sports_centre', 'stadium', 'swimming', 'swimming_pool', 'ice_rink', 'golf', 'climbing', 'athletics']),
  health: entry('Doctors and pharmacies', 'Clinic', ['hospital', 'doctors', 'pharmacy', 'dentist']),
};

export const LOOK_FOR_TYPES = Object.keys(LOOK_FOR) as LookForType[];

export function isLookedFor(type: LookForType, kind: PoiKind): boolean {
  const { classes, only, except } = LOOK_FOR[type];
  return classes.has(kind.class) && (!only || only.has(kind.subclass)) && !except?.has(kind.subclass);
}

/** A place being looked for, in the world's own metres. */
export interface LookTarget {
  id: string;
  name: string;
  x: number;
  z: number;
}

/** One place the story sends the player to, shown as what is being looked for. */
export interface LedPlace extends LngLat {
  id: string;
  name: string;
  /** What there is to do there, if anything, as the bar at the top of the screen says it. */
  errand?: string;
}

/** Where the bus driver sends the player (DriverDialogue). */
export const KAKNASTORNET: LedPlace = {
  id: 'story:kaknastornet', name: 'Kaknästornet', errand: 'Get a GPS', ...GPS_PICKUP_LOCATION,
};

/** What the place tags show in place of the ordinary names while something is looked for. */
export interface LookTargets {
  /** Nearest first when they were found. */
  places: readonly LookTarget[];
  /** The one the player picked out of them, or null to be led to whichever is nearest. */
  pickedId: string | null;
}
