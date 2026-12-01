import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  NO_SHADOW_LEAD,
  resolveShadowFocus,
  SHADOW_LEAD_FRACTION,
  SHADOW_LEAD_SECTORS,
  shadowLeadOffset,
  shadowLeadSector,
} from '@/world/render/shadowLead';

/** A camera heading `degrees` clockwise from +z, as getWorldDirection would return it,
 * pitched slightly down like every chase rig. */
function heading(degrees: number, pitch = -0.2): THREE.Vector3 {
  const radians = THREE.MathUtils.degToRad(degrees);
  return new THREE.Vector3(Math.sin(radians), pitch, Math.cos(radians)).normalize();
}

describe('shadow frustum lead', () => {
  it('centres the frustum ahead of a camera looking down -z', () => {
    const sector = shadowLeadSector(new THREE.Vector3(0, 0, -1), NO_SHADOW_LEAD);
    const offset = shadowLeadOffset(sector, 130);
    expect(offset.x).toBeCloseTo(0, 6);
    expect(offset.y).toBe(0);
    expect(offset.z).toBeCloseTo(-130 * SHADOW_LEAD_FRACTION, 6);
  });

  it('leads along the camera heading, never sideways or back', () => {
    for (let degrees = 0; degrees < 360; degrees += 7) {
      const forward = heading(degrees);
      const offset = shadowLeadOffset(shadowLeadSector(forward, NO_SHADOW_LEAD), 105);
      const flat = new THREE.Vector3(forward.x, 0, forward.z).normalize();
      // Within half a sector of the true heading.
      expect(offset.clone().normalize().dot(flat)).toBeGreaterThan(Math.cos(Math.PI / SHADOW_LEAD_SECTORS) - 1e-9);
    }
  });

  it('does not lead a camera looking at its own feet', () => {
    expect(shadowLeadSector(new THREE.Vector3(0.05, -1, 0.05).normalize(), NO_SHADOW_LEAD))
      .toBe(NO_SHADOW_LEAD);
  });

  it('holds still while the camera turns a few degrees, so it does not re-bake every frame', () => {
    const sector = shadowLeadSector(heading(0), NO_SHADOW_LEAD);
    expect(shadowLeadSector(heading(5), sector)).toBe(sector);
    expect(shadowLeadSector(heading(-5), sector)).toBe(sector);
  });

  it('does not flip in and out of leading for a camera pitched at the look-down cutoff', () => {
    // hypot(x, z) of 0.3 and 0.31, either side of a single 0.3 cutoff.
    const pitched = (horizontal: number) =>
      new THREE.Vector3(0, -Math.sqrt(1 - horizontal * horizontal), -horizontal);
    let sector = shadowLeadSector(pitched(0.5), NO_SHADOW_LEAD);
    expect(sector).not.toBe(NO_SHADOW_LEAD);
    for (let frame = 0; frame < 10; frame += 1) {
      const next = shadowLeadSector(pitched(frame % 2 ? 0.31 : 0.29), sector);
      expect(next).toBe(sector);
      sector = next;
    }
    expect(shadowLeadSector(pitched(0.2), sector)).toBe(NO_SHADOW_LEAD);
    expect(shadowLeadSector(pitched(0.31), NO_SHADOW_LEAD)).toBe(NO_SHADOW_LEAD);
  });

  it('does not flip between two sectors for a heading that sits on their boundary', () => {
    const boundary = 360 / SHADOW_LEAD_SECTORS / 2;
    let sector = shadowLeadSector(heading(boundary - 0.5), NO_SHADOW_LEAD);
    const first = sector;
    let changes = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const next = shadowLeadSector(heading(boundary + (frame % 2 === 0 ? 0.5 : -0.5)), sector);
      if (next !== sector) changes += 1;
      sector = next;
    }
    expect(changes).toBe(0);
    expect(sector).toBe(first);
  });

  it('moves on once the heading has clearly left the sector', () => {
    const sector = shadowLeadSector(heading(0), NO_SHADOW_LEAD);
    expect(shadowLeadSector(heading(45), sector)).not.toBe(sector);
  });

  it('wraps across the -z seam where the heading angle jumps from +180 to -180 degrees', () => {
    const sector = shadowLeadSector(heading(179), NO_SHADOW_LEAD);
    expect(shadowLeadSector(heading(-179), sector)).toBe(sector);
    expect(sector).toBeGreaterThanOrEqual(0);
    expect(sector).toBeLessThan(SHADOW_LEAD_SECTORS);
  });

  it('writes into the vector it is given, so the frame loop does not allocate', () => {
    const out = new THREE.Vector3(9, 9, 9);
    expect(shadowLeadOffset(3, 130, out)).toBe(out);
    expect(shadowLeadOffset(NO_SHADOW_LEAD, 130, out).length()).toBe(0);
  });
});

describe('resolveShadowFocus', () => {
  const subject = new THREE.Vector3(10, 0, 20);
  const freecam = new THREE.Vector3(-300, 40, 500);

  it('centres a planted shot between the plant and its subject, and does not lead it', () => {
    // A pass-by planted 80m ahead, looking back: led along that view, the map's near edge
    // fell short of the lens. Centred between the two, both are well inside it.
    const plant = new THREE.Vector3(10, 1.4, 100);
    const out = new THREE.Vector3();
    expect(resolveShadowFocus('cinematic', subject, freecam, plant, out)).toBe(false);
    expect(out.toArray()).toEqual([10, 0.7, 60]);
    const extent = 130;
    expect(out.distanceTo(plant)).toBeLessThan(extent * (1 - SHADOW_LEAD_FRACTION));
    expect(out.distanceTo(subject)).toBeLessThan(extent * (1 - SHADOW_LEAD_FRACTION));
  });

  it('follows the subject, led, in every rig that frames it, and the camera in freecam', () => {
    const out = new THREE.Vector3();
    for (const mode of ['chase', 'cinematic'] as const) {
      expect(resolveShadowFocus(mode, subject, freecam, null, out)).toBe(true);
      expect(out.equals(subject)).toBe(true);
    }
    expect(resolveShadowFocus('freecam', subject, freecam, null, out)).toBe(true);
    expect(out.equals(freecam)).toBe(true);
  });
});
