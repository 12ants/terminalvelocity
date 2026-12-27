import type { LocalPoint, WorldSource } from './types';

export const INSPECTION_USER_DATA_KEY = 'terminalVelocityInspection';

export interface WorldInspectionRecord {
  id: string;
  category: 'building' | 'roof' | 'landmark' | 'road' | 'area' | 'water' | 'object' | 'vehicle' | 'player';
  title: string;
  source: WorldSource | 'runtime';
  properties: Record<string, string | number | boolean>;
  /** What it stands on, for a thing that is not among the map's buildings to look that up in. */
  rings?: LocalPoint[][];
}

/**
 * The records of a merged mesh, by its faces: a road or a park is some hundreds of triangles in
 * a row, so each is kept once with where its run ends. A record a triangle, as it was until
 * 2026-12-27, was 105 000 references in the middle of Stockholm (614 000 on the High tier), made
 * anew with every piece of map and walked by every memory clean-up.
 */
export class FaceRecords {
  private readonly ends: number[] = [];
  private readonly records: WorldInspectionRecord[] = [];

  /** Faces told of so far. */
  get faces(): number {
    return this.ends[this.ends.length - 1] ?? 0;
  }

  /** The next `faces` are `record`'s. */
  add(record: WorldInspectionRecord, faces: number): void {
    if (faces <= 0) return;
    const end = this.faces + faces;
    if (this.records[this.records.length - 1] === record) this.ends[this.ends.length - 1] = end;
    else {
      this.ends.push(end);
      this.records.push(record);
    }
  }

  private runAt(face: number): number {
    let low = 0;
    let high = this.ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.ends[middle] > face) high = middle;
      else low = middle + 1;
    }
    return low;
  }

  at(face: number): WorldInspectionRecord | null {
    return face >= 0 ? this.records[this.runAt(face)] ?? null : null;
  }

  /** The unbroken stretch of one record's faces that `face` is in, or null past the last. */
  runOf(face: number): { start: number; count: number } | null {
    const run = this.runAt(face);
    if (face < 0 || run >= this.ends.length) return null;
    const start = run ? this.ends[run - 1] : 0;
    return { start, count: this.ends[run] - start };
  }

  /** Those of the faces listed, in the list's order: a tile's of the mesh it was cut from. */
  pick(faces: ArrayLike<number>): FaceRecords {
    const picked = new FaceRecords();
    let start = 0;
    let end = 0;
    let record: WorldInspectionRecord | undefined;
    for (let index = 0; index < faces.length; index += 1) {
      const face = faces[index];
      if (face < start || face >= end) {
        const run = this.runAt(face);
        start = run ? this.ends[run - 1] : 0;
        end = this.ends[run] ?? Infinity;
        record = this.records[run];
      }
      if (record) picked.add(record, 1);
    }
    return picked;
  }
}

/** The records of a mesh whose faces are told apart by a number each. */
export function faceRecordsOf(numbers: ArrayLike<number>, records: readonly WorldInspectionRecord[]): FaceRecords {
  const faces = new FaceRecords();
  for (let face = 0; face < numbers.length; face += 1) faces.add(records[numbers[face]], 1);
  return faces;
}

export function sanitizeInspectionProperties(
  input: Record<string, unknown>,
): Record<string, string | number | boolean> {
  const entries = Object.entries(input)
    .filter((entry): entry is [string, string | number | boolean] => {
      const type = typeof entry[1];
      return type === 'string' || type === 'number' || type === 'boolean';
    })
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(0, 16)
    .map(([key, value]) => [
      key.slice(0, 48),
      typeof value === 'string' ? value.slice(0, 160) : value,
    ] as const);
  return Object.fromEntries(entries);
}
