/**
 * What the world inspector says about a thing, in words a player would use. The records on
 * the meshes (`@/world/inspection`) carry the map's own tags and ids: a house came out as
 * "Building maplibre:building:14/9014/4819:1652610:66". The names a player knows a place by
 * are in the map as labels beside the geometry, so they are found here, by where things stand.
 */
import { pointInFootprint, ringBounds } from '@/world/geo';
import type { WorldInspectionRecord } from '@/world/inspection';
import { getRoadFamily } from '@/world/roads/roadStyle';
import type { LocalPoint, WorldBuilding, WorldData, WorldLabel, WorldPlace, WorldRoad } from '@/world/types';

import { nearestRoadTo, resolveCurrentStreet, streetNameOf } from './currentStreet';

export interface InspectionDetails {
  title: string;
  /** What kind of thing it is, and where: "Building on Götgatan". Null where the title says it. */
  subtitle: string | null;
  facts: Array<{ label: string; value: string }>;
}

type InspectedWorld = Pick<WorldData, 'buildings' | 'roads' | 'labels' | 'names' | 'places'>;

const namesOf = (world: InspectedWorld) => world.names ?? world.labels;

/** The merged ground street mesh is every street in a tile and carries one record. */
const ROAD_SURFACE_ID = 'road-surface:';
/** How far from a road's centre line a point on the street surface may be: a wide junction. */
const ROAD_SURFACE_REACH = 25;
/** How far off a street still counts as the one a house stands on. */
const STREET_BESIDE = 60;
const METRES_PER_FLOOR = 3.1;
const NAMES_LISTED = 4;

/** Classes of place that are what the building is, rather than a tenant in it. */
const BUILDING_NAMING_CLASSES = new Set([
  'place_of_worship', 'museum', 'castle', 'town_hall', 'library', 'theatre', 'school', 'college',
  'hospital', 'stadium', 'lodging', 'attraction', 'monument', 'railway', 'police', 'fire_station',
]);

/** Where the map's class says something narrower than what it holds: a clinic is a
 * `hospital` to it and a community centre a `town_hall`. */
const PLACE_CLASSES: Record<string, string> = {
  town_hall: 'Civic building', hospital: 'Health care', lodging: 'Hotel', railway: 'Station', attraction: 'Sight',
  art_gallery: 'Art', multi: 'Sports', music: 'Music shop', car: 'Car dealer', post: 'Post office', beer: 'Pub',
};

const ROAD_NAMES: Record<string, string> = {
  motorway: 'Motorway', trunk: 'Main road', primary: 'Main road', secondary: 'Main street',
  tertiary: 'Through street', minor: 'Street', residential: 'Street', living_street: 'Street',
  unclassified: 'Street', service: 'Service road', track: 'Track', path: 'Footpath', footway: 'Footpath',
  cycleway: 'Cycle path', pier: 'Pier', busway: 'Bus road', raceway: 'Race track',
};

const AREA_NAMES: Record<string, string> = {
  residential: 'Residential area', commercial: 'Commercial area', industrial: 'Industrial area',
  retail: 'Shopping area', school: 'School grounds', kindergarten: 'Preschool grounds',
  college: 'College grounds', university: 'University grounds', hospital: 'Hospital grounds',
  railway: 'Railway land', pitch: 'Sports pitch', track: 'Running track', wood: 'Woodland',
  ocean: 'Sea', ground: 'Open ground', military: 'Military area', water: 'Water',
};

/** "bicycle_parking" as "Bicycle parking". */
export function readable(tag: string): string {
  const words = tag.replace(/[_:]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const metres = (value: number) => `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} m`;

const areaSizes = new WeakMap<object, Map<string, number>>();

/** A landuse polygon's size in square metres: the smaller of two lies drawn over the other. */
export function areaSizeOf(world: Pick<WorldData, 'parks'>, id: string): number {
  let sizes = areaSizes.get(world.parks);
  if (!sizes) {
    sizes = new Map(world.parks.map((area) => [area.id, ringArea(area.rings[0] ?? [])]));
    areaSizes.set(world.parks, sizes);
  }
  return sizes.get(id) ?? Infinity;
}

const buildingsById = new WeakMap<readonly WorldBuilding[], Map<string, WorldBuilding>>();

export function buildingById(buildings: readonly WorldBuilding[], id: string): WorldBuilding | null {
  let index = buildingsById.get(buildings);
  if (!index) {
    index = new Map(buildings.map((building) => [building.id, building]));
    buildingsById.set(buildings, index);
  }
  return index.get(id) ?? null;
}

function ringArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    twice += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return Math.abs(twice) / 2;
}

/** The named places the map puts inside a footprint, once each. */
function placesInside(rings: WorldBuilding['rings'], labels: readonly WorldLabel[]): WorldLabel[] {
  const outer = rings[0];
  if (!outer) return [];
  const box = ringBounds(outer);
  const seen = new Set<string>();
  return labels.filter((label) => {
    if (label.category !== 'POI') return false;
    const { x, z } = label.point;
    if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) return false;
    if (seen.has(label.text) || !pointInFootprint(label.point, rings)) return false;
    seen.add(label.text);
    return true;
  });
}

/** The kind of building a place in it makes it. */
const kindOf = (label: WorldLabel): string | null =>
  (label.detail && label.detail !== 'place' ? PLACE_CLASSES[label.detail] ?? readable(label.detail) : null);

/** The place a building goes by, of those in it. */
const namingPlace = (inside: readonly WorldLabel[]): WorldLabel | null =>
  inside.find((label) => BUILDING_NAMING_CLASSES.has(label.detail ?? '')) ?? (inside.length === 1 ? inside[0] : null);

function insideFact(inside: readonly WorldLabel[], named: string | undefined): InspectionDetails['facts'] {
  const others = inside.map((label) => label.text).filter((text) => text !== named);
  if (!others.length) return [];
  const more = others.length - NAMES_LISTED;
  return [{ label: 'Inside', value: others.slice(0, NAMES_LISTED).join(', ') + (more > 0 ? ` and ${more} more` : '') }];
}

/**
 * A landmark's own model stands where the map's buildings do, which are not drawn. It goes by
 * what is written down of it (landmarks/landmarkPlaces.ts); one that is not listed, as in any
 * city but Stockholm, by the place the map has in it.
 */
function describeLandmark(record: WorldInspectionRecord, point: LocalPoint, world: InspectedWorld | null): InspectionDetails {
  const { name, kind, height, built, architect, also } = record.properties;
  const seen = new Set<string>();
  const inside = world ? (record.rings ?? []).flatMap((ring) => placesInside([ring], namesOf(world)))
    .filter((label) => !seen.has(label.text) && seen.add(label.text)) : [];
  const found = name ? null : namingPlace(inside);
  const title = name ? String(name) : found?.text ?? 'Landmark';
  const what = kind ? String(kind) : (found && kindOf(found)) ?? 'Landmark';
  const street = world && resolveCurrentStreet(point, world.roads, namesOf(world), STREET_BESIDE);
  const facts: InspectionDetails['facts'] = [];
  if (built) facts.push({ label: 'Built', value: String(built) });
  if (architect) facts.push({ label: 'Architect', value: String(architect) });
  facts.push({ label: 'Height', value: metres(Number(height)) });
  if (also) facts.push({ label: 'Also called', value: String(also) });
  return { title, subtitle: street ? `${what} by ${street}` : what === title ? null : what, facts: [...facts, ...insideFact(inside, title)] };
}

function describeBuilding(building: WorldBuilding, point: LocalPoint, world: InspectedWorld): InspectionDetails {
  const inside = placesInside(building.rings, namesOf(world));
  const named = namingPlace(inside);
  const appearance = building.appearance;
  const use = appearance?.buildingUse ?? appearance?.buildingKind;
  const kind = (named && kindOf(named)) ?? (use && use !== 'yes' ? readable(use) : 'Building');
  const street = resolveCurrentStreet(point, world.roads, namesOf(world), STREET_BESIDE);
  const address = street && appearance?.houseNumber ? `${street} ${appearance.houseNumber}` : street;
  const place = address ? `${kind} on ${address}` : kind;

  const base = building.minHeight ?? 0;
  const facts = [{ label: 'Height', value: metres(building.height) }];
  if (appearance?.levels) facts.push({ label: 'Floors', value: String(appearance.levels) });
  else if (building.height > base) {
    facts.push({ label: 'Floors', value: `about ${Math.max(1, Math.round((building.height - base) / METRES_PER_FLOOR))}` });
  }
  const area = building.rings.reduce((sum, ring, index) => sum + (index ? -1 : 1) * ringArea(ring), 0);
  if (area >= 1) facts.push({ label: 'Footprint', value: `${Math.round(area).toLocaleString('en-GB')} m²` });
  if (appearance?.material) facts.push({ label: 'Walls', value: readable(appearance.material) });
  facts.push(...insideFact(inside, named?.text));
  return { title: named?.text ?? place, subtitle: named ? place : null, facts };
}

function describePlace(place: WorldPlace, world: InspectedWorld): InspectionDetails {
  const use = readable(place.use);
  const street = resolveCurrentStreet(place.shop.center, world.roads, namesOf(world), STREET_BESIDE);
  const where = street ? `${use} on ${street}` : use;
  return {
    title: place.name ?? where,
    subtitle: place.name ? where : null,
    facts: [
      { label: 'State', value: 'Abandoned, and open to walk into' },
      { label: 'Height', value: metres(place.height) },
    ],
  };
}

function describeRoad(road: WorldRoad, point: LocalPoint, world: InspectedWorld): InspectionDetails {
  const isPath = getRoadFamily(road.kind) === 'path' || road.kind === 'service';
  const kind = road.steps ? 'Steps' : road.pedestrian ? 'Pedestrian street'
    : ROAD_NAMES[road.kind] ?? readable(road.kind);
  const what = road.structure === 'bridge' ? `${kind} on a bridge` : road.structure === 'tunnel' ? `${kind} in a tunnel` : kind;
  // A label belongs to a road by lying near it, and a footpath runs along the street whose
  // name that is: it is by the street, not called it.
  const own = isPath && !road.pedestrian ? null : streetNameOf(road, point, namesOf(world));
  const near = own ? null : resolveCurrentStreet(point, world.roads, namesOf(world), STREET_BESIDE);
  const facts = [{ label: 'Width', value: metres(road.width) }];
  if (road.surface) facts.push({ label: 'Surface', value: readable(road.surface) });
  if (road.oneway) facts.push({ label: 'Traffic', value: 'One way' });
  return { title: own ?? what, subtitle: own ? what : near ? `By ${near}` : null, facts };
}

/**
 * The merged ground surface's record made out to the street under `point`, or the record as
 * it is. The surface's own layer says which sort was hit: a path and the street beside it
 * are metres apart.
 */
export function recordOfRoadAt(record: WorldInspectionRecord, point: LocalPoint, roads: readonly WorldRoad[]): WorldInspectionRecord {
  if (!record.id.startsWith(ROAD_SURFACE_ID)) return record;
  const paths = record.id === `${ROAD_SURFACE_ID}paths`;
  const onGround = (road: WorldRoad) => road.structure !== 'bridge' && road.structure !== 'tunnel';
  const road = nearestRoadTo(point, roads, ROAD_SURFACE_REACH, (each) => onGround(each) && (getRoadFamily(each.kind) === 'path') === paths)
    ?? nearestRoadTo(point, roads, ROAD_SURFACE_REACH, onGround);
  if (!road) return record;
  return {
    ...record,
    id: road.id,
    title: readable(road.kind),
    properties: { kind: road.kind, width: road.width, ...(road.surface ? { surface: road.surface } : {}) },
  };
}

const roadsById = new WeakMap<readonly WorldRoad[], Map<string, WorldRoad>>();

export function roadById(roads: readonly WorldRoad[], id: string): WorldRoad | null {
  let index = roadsById.get(roads);
  if (!index) {
    index = new Map(roads.map((road) => [road.id, road]));
    roadsById.set(roads, index);
  }
  return index.get(id) ?? null;
}

function nameOf(record: WorldInspectionRecord): string | null {
  const name = record.properties.name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/** Describes what was hit at `point`. Works without a world too, from the record alone. */
export function describeInspection(
  record: WorldInspectionRecord,
  point: LocalPoint,
  world: InspectedWorld | null,
): InspectionDetails {
  const kind = String(record.properties.kind ?? record.category);
  if (world) {
    if (record.category === 'building' || record.category === 'roof') {
      const place = world.places?.find((candidate) => candidate.id === record.id);
      if (place) return describePlace(place, world);
      const building = buildingById(world.buildings, record.id);
      if (building) return describeBuilding(building, point, world);
    }
    if (record.category === 'road') {
      const road = roadById(world.roads, record.id);
      if (road) return describeRoad(road, point, world);
    }
  }
  if (record.category === 'landmark') return describeLandmark(record, point, world);
  if (record.category === 'building' || record.category === 'roof') return { title: 'Building', subtitle: null, facts: [] };

  const near = world && record.category !== 'vehicle' && record.category !== 'player'
    ? resolveCurrentStreet(point, world.roads, namesOf(world), STREET_BESIDE) : null;
  const by = near ? `by ${near}` : null;
  if (record.category === 'area' || record.category === 'water') {
    return { title: AREA_NAMES[kind] ?? readable(kind), subtitle: by && readable(by), facts: [] };
  }
  const name = nameOf(record);
  const title = name ?? readable(record.title);
  const what = readable(kind);
  const subtitle = title === what || record.category === 'vehicle' || record.category === 'player' ? by && readable(by)
    : by ? `${what} ${by}` : what;
  return { title, subtitle, facts: factsOf(record, title) };
}

/** Tags worth a line of their own on street furniture and the like. */
const OBJECT_FACTS: Record<string, string> = {
  artist_name: 'Artist', artist: 'Artist', operator: 'Run by', ref: 'Number', material: 'Material', height: 'Height', answer: 'Answer', warmth: 'Warmth',
};

function factsOf(record: WorldInspectionRecord, title: string): InspectionDetails['facts'] {
  return Object.entries(record.properties)
    .filter(([key, value]) => OBJECT_FACTS[key] && String(value) !== title)
    .map(([key, value]) => ({ label: OBJECT_FACTS[key], value: readable(String(value)) }));
}
