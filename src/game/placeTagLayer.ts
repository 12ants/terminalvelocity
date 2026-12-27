/**
 * Puts the place tags (placeTags.ts) over their places. They are a few DOM elements moved by
 * transform, not sprites in the scene: the phone's graphics chip is what limits the frame
 * rate, and text drawn in the scene would also be shrunk with it at low automatic quality.
 *
 * `HudPlaceTags` renders the empty tags once; the words and positions are written here,
 * past React, since they change with the camera on every frame.
 */
import * as THREE from 'three';

import type { WorldLabel } from '@/world/types';
import type { LookTargets } from './lookFor';
import {
  chooseLookTags, choosePlaceTags, edgeTagPoint, LOOK_RIGHT_MARGIN, LOOK_TOP_MARGIN, stackPlaceTags,
  type PlaceTag, type PlaceTagBox, type TagEdge,
} from './placeTags';

/** Metres over the ground a tag points at: about a shop's sign, and a street's own. */
const PLACE_LIFT = 4.5;
const STREET_LIFT = 3;

interface Slot {
  root: HTMLElement;
  box: HTMLElement;
  stem: HTMLElement;
  name: HTMLElement;
  note: HTMLElement;
  tag: PlaceTag | null;
  y: number;
  width: number;
  height: number;
  shown: boolean;
  edge: TagEdge | '';
}

export interface PlaceTagLayer {
  /** Chooses the places again; a few times a second is plenty. With `look`, the places
   * being looked for are named instead of the ordinary ones. */
  refresh(
    labels: readonly WorldLabel[],
    origin: Readonly<{ x: number; z: number }>,
    currentStreet: string | null,
    camera: THREE.Camera,
    groundAt: (x: number, z: number) => number,
    look?: LookTargets | null,
    /** What stands on the left edge of the screen, for the tags to keep clear of. */
    corner?: HTMLElement | null,
  ): void;
  /** Moves the tags to where this frame's camera sees their places. */
  place(camera: THREE.Camera, width: number, height: number): void;
}

function readSlots(container: HTMLElement): Slot[] {
  const part = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`[data-tag-${name}]`)!;
  return [...container.querySelectorAll<HTMLElement>('[data-place-tag]')].map((root) => ({
    root, box: part(root, 'box'), stem: part(root, 'stem'), name: part(root, 'name'), note: part(root, 'note'),
    tag: null, y: 0, width: 0, height: 0, shown: false, edge: '',
  }));
}

export function createPlaceTagLayer(container: HTMLElement): PlaceTagLayer {
  const slots = readSlots(container);
  /** The slots in use, best place first, which is the order they are given room in. */
  let ranked: Slot[] = [];
  let looking = false;
  let cornerBox: { right: number; top: number; bottom: number } | null = null;
  const clip = new THREE.Vector4();

  const project = (camera: THREE.Camera, x: number, y: number, z: number) => clip
    .set(x, y, z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  const onScreen = () => clip.w > 1e-6 && Math.abs(clip.x) <= clip.w && Math.abs(clip.y) <= clip.w;
  const show = (slot: Slot, shown: boolean) => {
    if (slot.shown === shown) return;
    slot.shown = shown;
    slot.root.toggleAttribute('data-shown', shown);
  };
  const setEdge = (slot: Slot, edge: TagEdge | '') => {
    if (slot.edge === edge) return;
    slot.edge = edge;
    if (edge) slot.root.dataset.edge = edge;
    else delete slot.root.dataset.edge;
  };
  const clear = () => {
    ranked = [];
    for (const slot of slots) {
      slot.tag = null;
      show(slot, false);
    }
  };

  return {
    refresh(labels, origin, currentStreet, camera, groundAt, look = null, corner = null) {
      if (container.hidden) return;
      const box = corner && !corner.hidden ? corner.getBoundingClientRect() : null;
      cornerBox = box && { right: box.right, top: box.top, bottom: box.bottom };
      const kept = new Set(slots.flatMap((slot) => (slot.tag ? [slot.tag.key] : [])));
      const inView = (x: number, z: number) => {
        project(camera, x, groundAt(x, z) + PLACE_LIFT, z);
        return onScreen();
      };
      looking = !!look;
      const tags = look
        ? chooseLookTags(look, origin, inView)
        : choosePlaceTags(labels, origin, currentStreet, kept, inView);
      // A place keeps its element for as long as it is up, so its tag never fades out and in
      // again somewhere else because a nearer place joined it.
      for (const slot of slots) {
        if (slot.tag && !tags.some((tag) => tag.key === slot.tag!.key)) {
          slot.tag = null;
          show(slot, false);
        }
      }
      ranked = tags.flatMap((tag) => {
        const slot = slots.find((candidate) => candidate.tag?.key === tag.key) ?? slots.find((candidate) => !candidate.tag);
        if (!slot) return [];
        const renamed = slot.name.textContent !== tag.name;
        const renoted = slot.note.textContent !== tag.note;
        if (renamed) slot.name.textContent = tag.name;
        if (renoted) slot.note.textContent = tag.note;
        slot.root.toggleAttribute('data-street', tag.street);
        // Measured only when the words changed: it forces a layout.
        // Its padding, for the arrow, is part of what is measured.
        const repinned = slot.root.hasAttribute('data-pinned') !== tag.pinned;
        if (repinned) slot.root.toggleAttribute('data-pinned', tag.pinned);
        if (renamed || renoted || repinned || slot.width === 0) {
          slot.width = slot.box.offsetWidth;
          slot.height = slot.box.offsetHeight;
        }
        slot.tag = tag;
        // Asked again each time, since the ground under a place can arrive after its name.
        slot.y = groundAt(tag.x, tag.z) + (tag.street ? STREET_LIFT : PLACE_LIFT);
        return [slot];
      });
      // A raised tag's line runs down past the better-ranked tags it was raised over, so
      // those are in front, or it would be drawn through their words.
      ranked.forEach((slot, rank) => { slot.root.style.zIndex = String(ranked.length - rank); });
    },
    place(camera, width, height) {
      if (container.hidden) {
        // Forgotten rather than frozen, or showing them again would flash the last places.
        if (ranked.length) clear();
        return;
      }
      if (!ranked.length) return;
      const boxes = ranked.map((slot): PlaceTagBox | null => {
        project(camera, slot.tag!.x, slot.y, slot.tag!.z);
        const { width: tagWidth, height: tagHeight } = slot;
        if (!onScreen()) {
          if (!slot.tag!.pinned) return null;
          const { x, y, edge } = edgeTagPoint(clip.x, clip.y, clip.w, width, height);
          setEdge(slot, edge);
          return { x, y, width: tagWidth, height: tagHeight };
        }
        setEdge(slot, '');
        return {
          x: (clip.x / clip.w + 1) / 2 * width,
          y: (1 - clip.y / clip.w) / 2 * height,
          width: tagWidth,
          height: tagHeight,
        };
      });
      const offsets = looking
        ? stackPlaceTags(boxes, width, LOOK_TOP_MARGIN, LOOK_RIGHT_MARGIN, cornerBox)
        : stackPlaceTags(boxes, width, undefined, undefined, cornerBox);
      offsets.forEach((offset, index) => {
        const slot = ranked[index];
        const box = boxes[index];
        show(slot, !!offset);
        if (!offset || !box) return;
        slot.root.style.transform = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
        slot.box.style.transform = `translate(${offset.dx.toFixed(1)}px, ${offset.dy.toFixed(1)}px) translate(-50%, -100%)`;
        slot.stem.style.transform = `scaleY(${Math.max(0, -offset.dy).toFixed(1)})`;
      });
    },
  };
}
