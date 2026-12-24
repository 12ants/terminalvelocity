import type { RenderOptions } from '@/world/render/renderOptions';
import type { TerrainReach, TerrainSettings } from '@/world/terrain/terrain';
import type { RoadNetwork, WorldGeneration } from '@/world/worldGeneration';
import { ChoiceRow, type Choice } from './ChoiceRow';

/** A few steps of each setting rather than a slider: each change rebuilds the world, and a
 * slider dragged across its range would start a rebuild at every pixel. */
const BUILDINGS: Choice<number>[] = [
  { value: 0, label: 'None' }, { value: 0.25, label: '25%' }, { value: 0.5, label: '50%' },
  { value: 0.75, label: '75%' }, { value: 1, label: 'All' },
];
const BUILDING_HEIGHTS: Choice<number>[] = [
  { value: 0.6, label: 'Lower' }, { value: 1, label: 'Mapped' }, { value: 1.5, label: 'Taller' },
];
const ROADS: Choice<RoadNetwork>[] = [
  { value: 'main', label: 'Main' }, { value: 'streets', label: 'Streets' }, { value: 'all', label: 'All' },
];
const ON_OFF: Choice<'off' | 'on'>[] = [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }];
const ROAD_WIDTHS: Choice<number>[] = [
  { value: 0.85, label: 'Narrow' }, { value: 1, label: 'Mapped' }, { value: 1.25, label: 'Wide' },
];
/** Height differences: 0 lays every polygon flat (terrain off); the rest scale the mapped
 * relief, up to hills a car has to take run at. */
const RELIEF: Choice<number>[] = [
  { value: 0, label: 'Flat' }, { value: 0.5, label: 'Low' }, { value: 1, label: 'Mapped' },
  { value: 3, label: 'Hilly' }, { value: 6, label: 'Steep' },
];
type Hills = 'flat' | 'tagged' | 'gentle' | 'real' | 'steep';
/** The ground under the world: none, only the heights tagged in OpenStreetMap
 * (terrain/taggedHeights.ts), or the surveyed ground (terrain/elevation.ts) at a share of
 * its height. */
const HILLS: Choice<Hills>[] = [
  { value: 'flat', label: 'Flat' }, { value: 'tagged', label: 'OSM peaks' },
  { value: 'gentle', label: 'Gentle' }, { value: 'real', label: 'Real' }, { value: 'steep', label: 'Steep' },
];
const HILLS_SETTINGS: Readonly<Record<Hills, Pick<TerrainSettings, 'elevation' | 'heights'>>> = {
  flat: { elevation: 0, heights: 'survey' },
  tagged: { elevation: 1, heights: 'osm' },
  gentle: { elevation: 0.5, heights: 'survey' },
  real: { elevation: 1, heights: 'survey' },
  steep: { elevation: 2, heights: 'survey' },
};

/** The choice a terrain shows as: a height between the steps, as the nearest. */
function hillsOf({ elevation, heights }: TerrainSettings): Hills {
  if (heights === 'osm' && elevation > 0) return 'tagged';
  const surveyed = HILLS.map(({ value }) => value).filter((value) => value !== 'tagged');
  const miss = (hills: Hills) => Math.abs(HILLS_SETTINGS[hills].elevation - elevation);
  return surveyed.reduce((best, hills) => (miss(hills) < miss(best) ? hills : best));
}
/** Run of a bank per metre of rise: the gentler, the longer and lower the slope. */
const SLOPES: Choice<number>[] = [
  { value: 12, label: 'Gentle' }, { value: 6, label: 'Normal' }, { value: 3, label: 'Sharp' },
];
const REACHES: Choice<TerrainReach>[] = [
  { value: 'nature', label: 'Wild' }, { value: 'green', label: 'Green' }, { value: 'all', label: 'All' },
];
const TREES: Choice<number>[] = [
  { value: 0, label: 'None' }, { value: 0.5, label: 'Few' }, { value: 1, label: 'Normal' }, { value: 1.6, label: 'Lush' },
];

/**
 * How much of the map the world is generated from, and how (worldGeneration.ts). Every
 * choice rebuilds the world around the player. The street furniture along it is a graphics
 * option now (GraphicsOptions' Props), set with the quality tier.
 */
export function WorldOptions({ renderOptions, onUpdate }: {
  renderOptions: RenderOptions;
  onUpdate: (next: RenderOptions) => void;
}) {
  const world = renderOptions.world;
  const terrain = renderOptions.terrain;
  const set = (patch: Partial<WorldGeneration>) => onUpdate({ ...renderOptions, world: { ...world, ...patch } });
  const setTerrain = (patch: Partial<TerrainSettings>) => onUpdate({ ...renderOptions, terrain: { ...terrain, ...patch } });
  // A scale between the steps (the developer panel's slider) shows as the nearest one.
  const relief = terrain.enabled
    ? RELIEF.slice(1).reduce((best, choice) => (Math.abs(choice.value - terrain.scale) < Math.abs(best.value - terrain.scale) ? choice : best)).value
    : 0;
  const slope = SLOPES.reduce((best, choice) => (Math.abs(choice.value - terrain.slope) < Math.abs(best.value - terrain.slope) ? choice : best)).value;
  return (
    <div className="world-options">
      <ChoiceRow info="buildings" label="Buildings" hint="how many stand; the smallest go first" choices={BUILDINGS} value={world.buildings} onPick={(buildings) => set({ buildings })} />
      <ChoiceRow info="buildingHeight" label="Building height" hint="against the mapped heights" choices={BUILDING_HEIGHTS} value={world.buildingHeight} onPick={(buildingHeight) => set({ buildingHeight })} />
      <ChoiceRow
        info="landmarks"
        label="3D landmarks"
        hint="detailed landmark models from Mapbox"
        choices={ON_OFF}
        value={renderOptions.landmarks ? 'on' : 'off'}
        onPick={(choice) => onUpdate({ ...renderOptions, landmarks: choice === 'on' })}
      />
      <ChoiceRow info="roads" label="Roads" hint="main roads, all but walking paths, or every way" choices={ROADS} value={world.roads} onPick={(roads) => set({ roads })} />
      <ChoiceRow info="roadWidth" label="Road width" hint="against each road's class" choices={ROAD_WIDTHS} value={world.roadWidth} onPick={(roadWidth) => set({ roadWidth })} />
      <ChoiceRow
        info="cycleways"
        label="Cycle paths"
        hint="the cycleways mapped beside the streets"
        choices={ON_OFF}
        value={world.cycleways ? 'on' : 'off'}
        onPick={(choice) => set({ cycleways: choice === 'on' })}
      />
      <ChoiceRow
        info="tunnels"
        label="Tunnels"
        hint="for roads and trains; without them both stop at the mouth"
        choices={ON_OFF}
        value={world.tunnels ? 'on' : 'off'}
        onPick={(choice) => set({ tunnels: choice === 'on' })}
      />
      <ChoiceRow info="trees" label="Trees" hint="in parks and woods" choices={TREES} value={world.trees} onPick={(trees) => set({ trees })} />
      <ChoiceRow
        info="hills"
        label="Hills"
        hint="flat, only the peaks with a height in OpenStreetMap, or the surveyed land"
        choices={HILLS}
        value={hillsOf(terrain)}
        onPick={(hills) => setTerrain(HILLS_SETTINGS[hills])}
      />
      <ChoiceRow
        info="relief"
        label="Height differences"
        hint="how far the ground rises; drawn and driven alike"
        choices={RELIEF}
        value={relief}
        onPick={(value) => setTerrain(value === 0 ? { enabled: false } : { enabled: true, scale: value })}
      />
      {terrain.enabled ? (
        <>
          <ChoiceRow info="slopes" label="Slopes" hint="how a rise meets the flat" choices={SLOPES} value={slope} onPick={(next) => setTerrain({ slope: next })} />
          <ChoiceRow
            info="reach"
            label="Rising ground"
            hint="woods and rock only, the parks too, or every block"
            choices={REACHES}
            value={terrain.reach}
            onPick={(reach) => setTerrain({ reach })}
          />
        </>
      ) : null}
    </div>
  );
}
