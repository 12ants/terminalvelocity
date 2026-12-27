import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEPTH_BIAS, GROUND_SURFACE_PULL } from '@/world/render/depthBias';
import { createGroundBlendUniforms } from '@/world/terrain/groundBlend';
import { sceneLighting } from '@/world/render/timeOfDay';
import {
  getRoadFamily,
  getRoadStyle,
  getRoadStyleKey,
  getOrCreateRoadMaterial,
  isPhysicalRoadKind,
  isRenderedRoadKind,
  isRenderedWay,
  isBusDrivableKind,
  PEDESTRIAN_STREET_KINDS,
  ROAD_FRAGMENT_SHADER,
  ROAD_VERTEX_SHADER,
  roadMarkingLayout,
  roadMarkingLines,
  PIER_PLANK_PITCH,
  ROAD_LANES,
  ROAD_PAINT_KIND,
  rampWidth,
  roadMeshRenderOrder,
  roadPaint,
  LAST_ROAD_RENDER_ORDER,
  UNPAINTED_WEAR,
  PAVEMENT_DECK_DEPTH_BIAS,
  COBBLE_KIND,
  DECK_CONCRETE_COLOR,
  effectiveRoadKind,
  roadSurfaceOverride,
  ZEBRA_GAP,
  ZEBRA_STRIPE,
  type RoadStyleKey,
} from '@/world/roads/roadStyle';

describe('road styling', () => {
  it('rejects non-physical way kinds (ferries, rail) that should never render as a paved ribbon', () => {
    for (const kind of ['ferry', 'rail', 'transit', 'aerialway', 'light_rail', 'subway']) {
      expect(isPhysicalRoadKind(kind)).toBe(false);
    }
    for (const kind of ['residential', 'primary', 'footway', 'service']) {
      expect(isPhysicalRoadKind(kind)).toBe(true);
    }
  });

  it('classifies pedestrian-scale ways as paths', () => {
    for (const kind of ['footway', 'path', 'pedestrian', 'cycleway', 'track']) {
      expect(getRoadFamily(kind)).toBe('path');
    }
  });

  it('classifies arterial ways as major', () => {
    for (const kind of ['motorway', 'trunk', 'primary', 'secondary']) {
      expect(getRoadFamily(kind)).toBe('major');
    }
  });

  it('paints motorway/trunk as their own highway tier without moving them out of major', () => {
    // trafficLights.ts and busStops.ts both key off `getRoadFamily === 'major'` for
    // motorway/trunk already — only the paint tier splits.
    for (const kind of ['motorway', 'trunk']) {
      expect(getRoadFamily(kind)).toBe('major');
      expect(getRoadStyleKey(kind)).toBe('highway');
    }
    for (const kind of ['primary', 'secondary']) {
      expect(getRoadStyleKey(kind)).toBe('major');
    }
    for (const kind of ['residential', 'footway']) {
      expect(getRoadStyleKey(kind)).toBe(getRoadFamily(kind));
    }
  });

  it('paints a highway carriageway as one side of a divided road: lane dividers and edge lines, no centre line', () => {
    const highway = getRoadStyle('motorway');
    const major = getRoadStyle('primary');
    // An 18m motorway way is four 4.5m lanes: three dashed dividers, and a solid line
    // 35cm in from each edge.
    const lines = roadMarkingLines(highway.markings, 18);
    expect(highway.markings.centreHalfWidth).toBe(0);
    const dividers = lines.filter((line) => line.dashed).map((line) => line.offset);
    expect(dividers).toHaveLength(3);
    [-4.5, 0, 4.5].forEach((x, i) => expect(dividers[i]).toBeCloseTo(x, 9));
    const edges = lines.filter((line) => !line.dashed).map((line) => line.offset);
    expect(edges).toHaveLength(2);
    [-8.65, 8.65].forEach((x, i) => expect(edges[i]).toBeCloseTo(x, 9));
    // One asphalt for every class: a slip road joining a street does not change grey.
    expect(highway.color).toBe(major.color);
    expect(getRoadStyle('residential').color).toBe(major.color);
  });

  it('paints markings in metres, so a line is as wide on a wide road as on a narrow one', () => {
    // As a fraction of the width, the centre line was 0.54m on a 12m secondary and 1.08m
    // down an 18m motorway; real ones are a tenth of that.
    for (const key of ['major', 'highway'] as const) {
      const layout = roadMarkingLayout(key);
      const painted = new Set([layout.centreHalfWidth, layout.laneHalfWidth, layout.edgeHalfWidth]);
      for (const width of [10, 12, 14, 18, 24]) {
        const lines = roadMarkingLines(layout, width);
        expect(lines.length).toBeGreaterThan(0);
        for (const { halfWidth } of lines) {
          expect(painted.has(halfWidth)).toBe(true);
          expect(halfWidth).toBeGreaterThanOrEqual(0.04);
          expect(halfWidth).toBeLessThanOrEqual(0.1);
        }
      }
    }
    expect(roadMarkingLines(roadMarkingLayout('major'), 12)[0].halfWidth)
      .toBe(roadMarkingLines(roadMarkingLayout('major'), 18).find((line) => line.offset === 0)!.halfWidth);
  });

  it('paints no line of a style\'s layout in the shader: they are strips of their own', () => {
    const cache = new Map<string, THREE.ShaderMaterial>();
    for (const kind of ['footway', 'residential', 'primary', 'motorway']) {
      const material = getOrCreateRoadMaterial(kind, cache);
      expect(material.uniforms.uPaintLine.value).toBe(0);
    }
    // Nor any uniform to lay one out with: a crossing's stripes are all the shader paints.
    for (const uniform of ['uCentreHalfWidth', 'uLaneWidth', 'uEdgeInset']) {
      expect(ROAD_FRAGMENT_SHADER).not.toContain(uniform);
    }
    // Road paint is drawn as its line's share of each pixel of a wider strip, over the
    // surface it marks, and writes no depth on a deck either.
    const paint = getOrCreateRoadMaterial(ROAD_PAINT_KIND, cache);
    expect(getRoadStyleKey(ROAD_PAINT_KIND)).toBe('paint');
    expect(paint.uniforms.uPaintLine.value).toBe(1);
    expect(ROAD_FRAGMENT_SHADER).toContain('alpha *= paintedLine(vRoadUV.y * halfWidth, vRoadUV.x, sidePixel)');
    const deckPaint = getOrCreateRoadMaterial(ROAD_PAINT_KIND, cache, true);
    expect(deckPaint.depthWrite).toBe(false);
    expect(deckPaint.uniforms.uAlphaClip.value).toBe(0);
    expect(roadMeshRenderOrder('paint', false)).toBeGreaterThan(roadMeshRenderOrder('highway', false));
    expect(roadMeshRenderOrder('paint', true)).toBeGreaterThan(roadMeshRenderOrder('highway', true));
    expect(ROAD_VERTEX_SHADER).toContain('vHalfWidth = aRoadSide.y');
    // The half-width rides in the across-direction's unused y, which the camber must not see.
    expect(ROAD_VERTEX_SHADER).toContain('vec4(aRoadSide.x, 0.0, aRoadSide.z, 0.0)');
  });

  it('lights a road in a tube about as the sun and sky light an open one at noon', () => {
    // shadeSurface for a level road at noon: the sky's ambient and the sun's direct light,
    // over pi. A tube's road at half of it came out black under tone mapping, beside walls
    // drawn unlit at nearly white.
    const noon = sceneLighting(12);
    const luminance = (color: THREE.Color) => 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    const open = new THREE.Color(noon.skyColor).multiplyScalar(noon.ambientIntensity)
      .add(new THREE.Color(noon.sunColor).multiplyScalar(noon.sunIntensity * Math.max(0, noon.sunDirection.y)))
      .multiplyScalar(1 / Math.PI);
    const tunnel = getOrCreateRoadMaterial('primary', new Map(), false, true);
    expect(tunnel.uniforms.uInTunnel.value).toBe(1);
    const lit = luminance(tunnel.uniforms.uTunnelLight.value as THREE.Color);
    expect(lit / luminance(open)).toBeGreaterThan(0.9);
    expect(lit / luminance(open)).toBeLessThan(1.2);
  });

  it('paints a pier as an opaque timber deck of boards, not a strip of asphalt', () => {
    expect(getRoadStyleKey('pier')).toBe('pier');
    const cache = new Map<string, THREE.ShaderMaterial>();
    const pier = getOrCreateRoadMaterial('pier', cache);
    expect(pier).not.toBe(getOrCreateRoadMaterial('residential', cache));
    expect(pier.uniforms.uPlanks.value).toBe(1);
    expect(getOrCreateRoadMaterial('residential', cache).uniforms.uPlanks.value).toBe(0);
    // No asphalt grain, wheel tracks or crown, and no paint.
    expect(pier.uniforms.uWear.value).toBe(0);
    expect(pier.uniforms.uCamber.value).toBe(0);
    expect(pier.uniforms.uOpacity.value).toBe(1);
    expect(roadMarkingLines(getRoadStyle('pier').markings, 3)).toEqual([]);
    expect(ROAD_FRAGMENT_SHADER).toContain(`vRoadUV.x / ${PIER_PLANK_PITCH.toFixed(3)}`);
  });

  it('draws a deck\'s walls and underside in concrete, lit by the ground as well as the sky', () => {
    const cache = new Map<string, THREE.ShaderMaterial>();
    for (const material of [getOrCreateRoadMaterial('motorway', cache, true), getOrCreateRoadMaterial('residential', cache)]) {
      expect((material.uniforms.uStructureColor.value as THREE.Color).getHex()).toBe(new THREE.Color(DECK_CONCRETE_COLOR).getHex());
    }
    // Told by the face's own normal, so a slab of any builder (a sheet, a ribbon's walls) is
    // concrete wherever it does not look up; a pier's timber keeps its boards.
    expect(ROAD_FRAGMENT_SHADER).toContain('1.0 - smoothstep(0.3, 0.6, geometryNormal.y)');
    expect(ROAD_FRAGMENT_SHADER).toContain('uPlanks > 0.5 ? 0.0');
    // The bounce reaches faces turned down, and nothing in a tube.
    expect(ROAD_FRAGMENT_SHADER).toMatch(/bounce = structure \* \(1\.0 - uInTunnel\)/);
    // And neither the night fill nor the lamp pools, graded for asphalt, light it cream.
    expect(ROAD_FRAGMENT_SHADER).toContain('color * street * structure');
  });

  it('fades a path\'s edge on its top alone, so a footbridge\'s walls are not holed', () => {
    // A wall is at the edge (side 1) everywhere, so the fade's footprint there is noise.
    const fade = ROAD_FRAGMENT_SHADER.indexOf('if (uEdgeFade > 0.5 && geometryNormal.y > 0.45)');
    expect(fade).toBeGreaterThan(ROAD_FRAGMENT_SHADER.indexOf('vec3 geometryNormal ='));
    expect(ROAD_FRAGMENT_SHADER.match(/uEdgeFade >/g)).toHaveLength(1);
  });

  it('falls back to minor for local/unknown ways', () => {
    for (const kind of ['residential', 'service', 'tertiary', 'unclassified', 'something-unknown']) {
      expect(getRoadFamily(kind)).toBe('minor');
    }
  });

  it('gives paths a lighter colour, antialiased at the edges, that reads against residential ground', () => {
    const style = getRoadStyle('footway');
    expect(style.edgeFade).toBe(true);
    expect(roadMarkingLines(style.markings, 2)).toEqual([]);
    const color = new THREE.Color(style.color);
    // Lighter than the dark asphalt used for minor/major roads.
    expect(color.r + color.g + color.b).toBeGreaterThan(new THREE.Color(getRoadStyle('residential').color).r
      + new THREE.Color(getRoadStyle('residential').color).g + new THREE.Color(getRoadStyle('residential').color).b);
    // Not the residential landuse's own pale grey (#9b9b86), which an opaque path in a
    // housing block vanished into: warmer, gravel.
    expect(color.r - color.b).toBeGreaterThan(0.06);
  });

  it('paints a one-way carriageway without a centre line, its lanes counted across its width', () => {
    const major = getRoadStyle('primary').markings;
    // 11m one way: three 3.67m lanes, two dividers, nothing down the middle.
    const lines = roadMarkingLines(major, 11, ROAD_LANES.oneWay);
    expect(lines.map((line) => line.offset)).toEqual([expect.closeTo(-11 / 6, 6), expect.closeTo(11 / 6, 6)]);
    expect(lines.some((line) => line.offset === 0)).toBe(false);
    // A motorway carriageway already is one.
    const highway = getRoadStyle('motorway').markings;
    expect(roadMarkingLines(highway, 14, ROAD_LANES.oneWay)).toEqual(roadMarkingLines(highway, 14));
  });

  it('gives major roads a dashed centre line, dividers where a side holds two lanes, and no edge lines', () => {
    const major = getRoadStyle('primary').markings;
    // A 12m secondary is one 6m lane each way; a 14m primary is two 3.5m lanes each way.
    expect(roadMarkingLines(major, 12)).toEqual([{ offset: 0, halfWidth: major.centreHalfWidth, dashed: true }]);
    expect(roadMarkingLines(major, 14).map((line) => line.offset)).toEqual([-3.5, 0, 3.5]);
    expect(roadMarkingLines(major, 14).every((line) => line.dashed)).toBe(true);
    // Edge lines in from each kerb read as motorway hatching on an ordinary street and
    // fought the kerb dirt for the same pixels, so only a highway has them.
    expect(major.edgeInset).toBe(0);
    expect(roadMarkingLines(getRoadStyle('residential').markings, 9)).toEqual([]);
    expect(roadMarkingLines(getRoadStyle('footway').markings, 2)).toEqual([]);
  });

  it('crowns paved carriageways in the shading, and leaves paths flat', () => {
    // The ribbon is two vertices wide and stays geometrically flat; the cross-fall is a
    // normal tilt, which is what makes a wide road read as a shaped surface.
    expect(ROAD_VERTEX_SHADER).toContain('attribute vec3 aRoadSide');
    expect(ROAD_FRAGMENT_SHADER).toContain('vec3 cambered = normalize(vWorldNormal - vRoadSide * (vRoadUV.y * uCamber))');

    const cache = new Map<string, THREE.ShaderMaterial>();
    expect(getOrCreateRoadMaterial('primary', cache).uniforms.uCamber.value).toBeGreaterThan(0);
    expect(getOrCreateRoadMaterial('footway', cache).uniforms.uCamber.value).toBe(0);
  });

  it('draws every class of asphalt with one material, and other surfaces with their own', () => {
    const cache = new Map<string, THREE.ShaderMaterial>();
    const primary = getOrCreateRoadMaterial('primary', cache);
    for (const kind of ['secondary', 'residential', 'motorway', 'trunk']) {
      expect(getOrCreateRoadMaterial(kind, cache)).toBe(primary);
    }
    expect(getOrCreateRoadMaterial('footway', cache)).not.toBe(primary);
    expect(getOrCreateRoadMaterial('motorway', cache, true)).not.toBe(primary);
    expect(getOrCreateRoadMaterial('motorway', cache, true)).toBe(getOrCreateRoadMaterial('residential', cache, true));
    expect(cache.size).toBe(3);
  });

  it('lets a carriageway deck win over a pavement deck lying level on it, as on the ground', () => {
    // Both decks write depth: level with each other the two flickered, beige through
    // asphalt, and won by the pavement it widened in a square step where its deck began.
    const cache = new Map<string, THREE.ShaderMaterial>();
    const bias = (value: number) => `vFragDepth *= ${(1 - value).toFixed(8)};`;
    expect(PAVEMENT_DECK_DEPTH_BIAS).toBeLessThan(DEPTH_BIAS.surface);
    expect(PAVEMENT_DECK_DEPTH_BIAS).toBeGreaterThan(0);
    expect(getOrCreateRoadMaterial('footway', cache, true).vertexShader).toContain(bias(PAVEMENT_DECK_DEPTH_BIAS));
    for (const kind of ['tertiary', 'trunk', 'residential']) {
      expect(getOrCreateRoadMaterial(kind, cache, true).vertexShader).toContain(bias(DEPTH_BIAS.surface));
    }
    // On the ground nothing writes depth, and draw order decides as it always has. What a
    // surface laid there is pulled by is the ground's own: a fraction of its distance, to
    // a cap, the same for the carriageway, the paths and the paint on them.
    const pull = `( min(groundDepth * ${GROUND_SURFACE_PULL.fraction.toFixed(6)}, ${GROUND_SURFACE_PULL.cap.toFixed(4)})`;
    for (const kind of ['footway', 'residential', 'motorway', ROAD_PAINT_KIND]) {
      expect(getOrCreateRoadMaterial(kind, cache).fragmentShader).toContain(pull);
    }
    // A deck writes its depth, and its paint has to clear that by the slope of it too.
    expect(getOrCreateRoadMaterial(ROAD_PAINT_KIND, cache, true).fragmentShader).toContain(pull);
    // A pier is a deck over the water, whichever variant draws it.
    expect(getOrCreateRoadMaterial('pier', cache).fragmentShader).not.toContain(pull);
    expect(GROUND_SURFACE_PULL.cap).toBeLessThan(0.2);
  });

  it('blends every road family without writing depth, so crossings cannot z-fight', () => {
    // Same-class roads are exactly coplanar where they cross, so the depth test cannot
    // separate them and the winner flipped as the camera moved. With no depth writes the
    // crossing resolves purely by roadRenderOrder, which is deterministic per road.
    const cache = new Map<string, THREE.ShaderMaterial>();
    for (const kind of ['footway', 'residential', 'primary']) {
      const material = getOrCreateRoadMaterial(kind, cache);
      expect(material.transparent).toBe(true);
      expect(material.depthWrite).toBe(false);
      // Still depth-*tested*, so terrain and buildings occlude roads normally.
      expect(material.depthTest).toBe(true);
    }
  });

  it('dissolves each road tip instead of ending on a hard rectangular lip', () => {
    expect(ROAD_FRAGMENT_SHADER).toContain('clamp(vRoadUV.z, 0.0, 1.0)');
    // The edge's antialiasing multiplies into the tip fade rather than replacing it, so a
    // path gets both; and it is a pixel and a half wide, not the outer three fifths.
    expect(ROAD_FRAGMENT_SHADER).toContain('alpha *= 1.0 - smoothstep(1.0 - acrossPixel * 1.5, 1.0, side)');
    expect(ROAD_FRAGMENT_SHADER).not.toContain('smoothstep(0.4, 1.0, side)');
  });

  it('draws paths opaque, so a crossing or a join is the colour of the paths into it', () => {
    // At 0.22 two overlapping paths came out at 0.39 coverage, and a footbridge deck, which
    // clips below 0.35, drew nothing at all.
    const path = getRoadStyle('footway');
    expect(path.opacity).toBe(1);

    const cache = new Map<string, THREE.ShaderMaterial>();
    const pathMaterial = getOrCreateRoadMaterial('footway', cache);
    expect(pathMaterial.uniforms.uOpacity.value).toBe(path.opacity);

    const minorMaterial = getOrCreateRoadMaterial('residential', cache);
    expect(minorMaterial.uniforms.uOpacity.value).toBe(1);
    // A footbridge's deck draws: its body clears the deck variant's alpha clip.
    const deck = getOrCreateRoadMaterial('footway', cache, true);
    expect(deck.uniforms.uOpacity.value).toBeGreaterThan(deck.uniforms.uAlphaClip.value);
  });

  it('lights road surfaces from the shared scene lighting and receives the scene shadow', () => {
    // Asphalt used to be lit by a fixed direction with a 0.55 floor and no shadow term,
    // so a road looked identical at noon and midnight and the car's own shadow — which
    // almost always lands on a road — was invisible.
    expect(ROAD_FRAGMENT_SHADER).not.toContain('uLightDir');
    expect(ROAD_FRAGMENT_SHADER).toContain('shadeSurface(color, cambered, shadowMask, vViewPosition)');
    expect(ROAD_FRAGMENT_SHADER).toContain('shadowMask = getShadowMask() * cloudSunlight(vWorldPosition);');
    expect(ROAD_VERTEX_SHADER).toContain('#include <shadowmap_vertex>');

    const material = getOrCreateRoadMaterial('primary', new Map<string, THREE.ShaderMaterial>());
    expect(material.lights).toBe(true);
    expect(material.uniforms.uSunDirection).toBeDefined();
    expect(material.uniforms.directionalShadowMatrix).toBeDefined();
  });

  it('antialiases lane markings against their own screen footprint', () => {
    // A painted line is centimeters wide on a surface receding to the horizon; a
    // fixed-width smoothstep shimmers at any real driving distance.
    // Across the road the footprint comes from the signed coordinate: abs() folds a pixel
    // quad straddling the centreline onto itself, and a footprint taken after it is zero
    // exactly where the centre line is painted.
    expect(ROAD_FRAGMENT_SHADER).toContain('float sidePixel = fwidth(vRoadUV.y) * halfWidth');
    expect(ROAD_FRAGMENT_SHADER).not.toMatch(/fwidth\((side|sideMetres|abs\()/);
    expect(ROAD_FRAGMENT_SHADER).toContain('float alongPixel = fwidth(vRoadUV.x)');
    expect(ROAD_FRAGMENT_SHADER).toContain('smoothstep(-alongPixel, alongPixel, dash.x - phase)');
  });

  it('is tone mapped like every built-in material in the same frame', () => {
    expect(ROAD_FRAGMENT_SHADER).toContain('#include <tonemapping_fragment>');
  });

  it('grains, wears and dirties paved surfaces but leaves paths clean', () => {
    expect(getRoadStyle('primary').wear).toBe(1);
    expect(getRoadStyle('residential').wear).toBe(1);
    // Paths are a faint edge-faded suggestion of a trail; graining them just adds noise.
    expect(getRoadStyle('footway').wear).toBe(0);

    const cache = new Map<string, THREE.ShaderMaterial>();
    expect(getOrCreateRoadMaterial('primary', cache).uniforms.uWear.value).toBe(1);
    expect(getOrCreateRoadMaterial('footway', cache).uniforms.uWear.value).toBe(0);
  });

  it('wears the unpainted road surface evenly, as much as tracks and grime wear a ribbon', () => {
    // Laid flat with neither, it was a shade lighter than every deck and ramp it meets.
    expect(UNPAINTED_WEAR).toBeGreaterThan(0);
    expect(ROAD_FRAGMENT_SHADER).toContain(`color *= 1.0 - ${UNPAINTED_WEAR.toFixed(3)} * (plate ? 1.0 : 1.0 - paintWeight) * detailFade;`);
    // A crossing is painted, but worn by neither tracks nor grime: its edges are no kerb.
    // Nor the road surface, which is unpainted and has no kerb side of its own.
    expect(ROAD_FRAGMENT_SHADER).toContain('smoothstep(0.42, 0.78, patched) * detailFade * paintWeight * (plate ? 0.0 : 1.0)');
  });

  it('carries each vertex\'s paint weight, lane layout and shade', () => {
    expect(Array.from(roadPaint(2, 1, ROAD_LANES.oneWay))).toEqual([1, ROAD_LANES.oneWay, 1, 1, ROAD_LANES.oneWay, 1]);
    expect(ROAD_VERTEX_SHADER).toContain('attribute vec3 aRoadPaint;');
    expect(ROAD_FRAGMENT_SHADER).toContain('vec3 color = uColor * vRoadPaint.z;');
  });

  it('draws a compound junction after every road on the ground and before every deck', () => {
    const junction = roadMeshRenderOrder('minor', false, true);
    for (const key of ['path', 'pier', 'minor', 'major', 'highway'] as RoadStyleKey[]) {
      expect(junction).toBeGreaterThan(roadMeshRenderOrder(key, false));
      expect(junction).toBeLessThan(roadMeshRenderOrder(key, true));
    }
    expect(junction).toBeLessThan(LAST_ROAD_RENDER_ORDER);
  });

  it('stripes a crossing in half-metre bands, after the junctions and before the decks', () => {
    expect(ROAD_LANES.crossing).toBe(3);
    expect(ROAD_FRAGMENT_SHADER).toContain(`dashed(vec2(${ZEBRA_STRIPE.toFixed(3)}, ${ZEBRA_GAP.toFixed(3)}), alongPixel)`);
    // Worn evenly, no tracks, no grime, none of the street's lines.
    expect(ROAD_FRAGMENT_SHADER).toContain('bool plate = vRoadPaint.y > 2.5;');
    expect(roadMarkingLines(roadMarkingLayout('major'), 9, ROAD_LANES.crossing)).toEqual([{ offset: 0, halfWidth: 4.5, dashed: true }]);
    const crossing = roadMeshRenderOrder('major', false, false, true);
    expect(crossing).toBeGreaterThan(roadMeshRenderOrder('major', false, true));
    for (const key of ['path', 'pier', 'minor', 'major', 'highway'] as RoadStyleKey[]) {
      expect(crossing).toBeLessThan(roadMeshRenderOrder(key, true));
    }
  });

  it('fades surface detail out with distance instead of aliasing it into noise', () => {
    expect(ROAD_FRAGMENT_SHADER).toContain('float detailFade = uWear * (1.0 - smoothstep(40.0, 110.0, vFogDepth))');
  });

  it('lays its patches in the ground\'s broad noise, and a shade all along a kerb\'s foot', () => {
    expect(ROAD_FRAGMENT_SHADER).toContain('float spread = surfaceBroad(vWorldPosition.xz)');
    // Added to the dirt, which lies in stretches, not multiplied by where it lies.
    expect(ROAD_FRAGMENT_SHADER).toMatch(/float dark = dirt \+ foot \* foot \* 0\.\d+ \* \(1\.0 - dirt\);/);
  });

  it('picks the sky up at a grazing angle, the way real asphalt does', () => {
    // Needs the world position of the fragment, not just its road-local UV.
    expect(ROAD_VERTEX_SHADER).toContain('vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz');
    expect(ROAD_FRAGMENT_SHADER).toContain('normalize(cameraPosition - vWorldPosition)');
    expect(ROAD_FRAGMENT_SHADER).toContain('uSkyColor * uAmbientIntensity * grazing');
  });
});

describe('slip roads', () => {
  it('are a lane and its shoulders wide, whatever class they link, and never wider than it', () => {
    expect(rampWidth('motorway', 13.6)).toBe(6.5);
    expect(rampWidth('trunk', 11)).toBe(6.5);
    expect(rampWidth('primary', 10)).toBe(6);
    expect(rampWidth('service', 4.5)).toBe(4.5);
  });
});

describe('which ways get drawn and driven', () => {
  it('drops bus-only carriageways from the drawn world', () => {
    // A bus guideway painted as ordinary asphalt puts a road where general traffic
    // cannot go, and OSM often maps one alongside the street it runs beside — two
    // overlapping ribbons.
    expect(isRenderedRoadKind('bus')).toBe(false);
    expect(isRenderedRoadKind('bus_guideway')).toBe(false);

    expect(isRenderedRoadKind('primary')).toBe(true);
    expect(isRenderedRoadKind('residential')).toBe(true);
    expect(isRenderedRoadKind('footway')).toBe(true);
  });

  it('drops driveways and parking aisles but keeps real service roads', () => {
    // `service` covers two different things. The stubs are clutter across every yard;
    // the plain ones are the park drives and back streets that make up most of the
    // drivable network here — dropping the class wholesale left the spawn point with no
    // road under it, since both ways within 120m of it are service.
    expect(isRenderedWay('service', { service: 'driveway' })).toBe(false);
    expect(isRenderedWay('service', { service: 'parking_aisle' })).toBe(false);
    expect(isRenderedWay('service', { service: 'alley' })).toBe(false);
    expect(isRenderedWay('service', { subclass: 'driveway' })).toBe(false);

    expect(isRenderedWay('service', {})).toBe(true);
    expect(isRenderedWay('service', { name: 'Djurgårdsvägen' })).toBe(true);
  });

  it('drops the corridors and stairs inside a building or a station, but not a covered footbridge', () => {
    // Odenplan's concourse is mapped indoor on layer -1 with no tunnel tag: kept, the
    // streets over it rose to clear it.
    expect(isRenderedWay('path', { subclass: 'footway', indoor: 1, layer: -1 })).toBe(false);
    expect(isRenderedWay('path', { subclass: 'steps', indoor: 1, level: 0, layer: -1 })).toBe(false);
    expect(isRenderedWay('path', { subclass: 'footway', indoor: 1, brunnel: 'tunnel' })).toBe(false);
    expect(isRenderedWay('path', { subclass: 'footway', indoor: 1 })).toBe(false);
    expect(isRenderedWay('path', { subclass: 'footway', indoor: 1, brunnel: 'bridge' })).toBe(true);
    expect(isRenderedWay('path', { subclass: 'footway', indoor: 0, layer: -1 })).toBe(true);
    expect(isRenderedWay('path', { subclass: 'footway' })).toBe(true);
  });

  it('keeps tunnels and negative-layer ways in the world for routing, even though they will not be drawn', () => {
    // Inclusion in WorldData is separate from surface rendering — see backlog item 9 and
    // surfaceVisibility.ts. A tunnel edge still has to exist for a route to cross it.
    expect(isRenderedWay('primary', { brunnel: 'tunnel' })).toBe(true);
    expect(isRenderedWay('primary', { tunnel: 'yes' })).toBe(true);
    expect(isRenderedWay('primary', { layer: -1 })).toBe(true);
    expect(isRenderedWay('primary', { layer: '-2' })).toBe(true);

    // Bridges and raised ways are above ground and stay.
    expect(isRenderedWay('primary', { brunnel: 'bridge', layer: 1 })).toBe(true);
    expect(isRenderedWay('primary', {})).toBe(true);
  });

  it('routes the bus over paved public carriageways only', () => {
    // The graph used to include every way, so a route could send an 11-metre vehicle
    // down a gravel walking path between two lawns.
    for (const kind of ['footway', 'path', 'steps', 'cycleway', 'track']) {
      expect(isBusDrivableKind(kind)).toBe(false);
    }
    // Service stays drivable: the driveways and parking aisles were already dropped from
    // the world by isRenderedWay, so what reaches the graph under this class is real road
    // — and in Djurgården it is most of the road there is.
    expect(isBusDrivableKind('service')).toBe(true);

    for (const kind of ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'street']) {
      expect(isBusDrivableKind(kind)).toBe(true);
    }
  });

  it('draws a way under construction as the class it will be, and routes nothing over it', () => {
    // OpenMapTiles' `<class>_construction`. Read literally it was in no set, so a footpath
    // being laid across a park was a minor street: asphalt, and routable.
    expect(getRoadFamily('path_construction')).toBe('path');
    expect(getRoadFamily('minor_construction')).toBe('minor');
    expect(getRoadFamily('primary_construction')).toBe('major');
    expect(getRoadStyleKey('motorway_construction')).toBe('highway');
    for (const kind of ['path_construction', 'minor_construction', 'primary_construction', 'motorway_construction']) {
      expect(isBusDrivableKind(kind)).toBe(false);
    }
  });
});

describe('PEDESTRIAN_STREET_KINDS', () => {
  it('speaks the live provider\'s vocabulary as well as raw OSM tags', () => {
    // OpenMapTiles' `minor` class is what residential streets arrive as in real data.
    for (const kind of ['minor', 'street', 'residential', 'living_street', 'unclassified', 'tertiary']) {
      expect(PEDESTRIAN_STREET_KINDS.has(kind)).toBe(true);
    }
  });

  it('leaves out the roads nobody walks along, and the paths too narrow for furniture', () => {
    for (const kind of ['motorway', 'trunk', 'primary', 'secondary', 'service', 'footway', 'path', 'cycleway']) {
      expect(PEDESTRIAN_STREET_KINDS.has(kind)).toBe(false);
    }
  });
});

describe('road surface overrides', () => {
  it('classifies cobblestone, wood, and unpaved surface tags cleanly', () => {
    expect(roadSurfaceOverride('cobblestone')).toBe('cobble');
    expect(roadSurfaceOverride('sett')).toBe('cobble');
    expect(roadSurfaceOverride('wood')).toBe('wood');
    expect(roadSurfaceOverride('gravel')).toBe('unpaved');
    expect(roadSurfaceOverride('asphalt')).toBeNull();
    expect(roadSurfaceOverride(undefined)).toBeNull();
  });

  it('routes cobbled minor streets to cobble, wooden walkways to pier, and unpaved minor roads to gravel', () => {
    expect(effectiveRoadKind({ kind: 'residential', surface: 'cobblestone' })).toBe(COBBLE_KIND);
    expect(effectiveRoadKind({ kind: 'primary', surface: 'cobblestone' })).toBe('primary');
    expect(effectiveRoadKind({ kind: 'footway', surface: 'wood' })).toBe('pier');
    expect(effectiveRoadKind({ kind: 'minor', surface: 'gravel' })).toBe('path');
    expect(effectiveRoadKind({ kind: 'residential', surface: 'asphalt' })).toBe('residential');
  });

  it('activates the procedural cobblestone sett pattern on cobble road materials only', () => {
    const cache = new Map<string, THREE.ShaderMaterial>();
    expect(getRoadStyleKey(COBBLE_KIND)).toBe('cobble');
    expect(getOrCreateRoadMaterial(COBBLE_KIND, cache).uniforms.uCobble.value).toBe(1);
    expect(getOrCreateRoadMaterial('residential', cache).uniforms.uCobble.value).toBe(0);
    expect(ROAD_FRAGMENT_SHADER).toContain('uCobble');
  });

  it('runs out into the build\'s own map of the ground, by reference', () => {
    // Shown only once the landuse is laid, after the roads: a copy would never see it.
    const ground = createGroundBlendUniforms();
    const paint = getOrCreateRoadMaterial(ROAD_PAINT_KIND, new Map(), false, false, false, ground);
    expect(paint.uniforms.uGroundBlend).toBe(ground.uGroundBlend);
    expect(paint.uniforms.uGroundBlendFrame).toBe(ground.uGroundBlendFrame);
    // The shader names the samplers in every road's program, so none may go without one.
    const road = getOrCreateRoadMaterial('residential', new Map());
    expect(road.uniforms.uGroundBlend.value).toBeInstanceOf(THREE.Texture);
    expect(road.uniforms.uSurfaceNoise.value).toBeInstanceOf(THREE.Texture);
  });
});
