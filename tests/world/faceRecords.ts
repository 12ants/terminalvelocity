import type * as THREE from 'three';
import { FaceRecords, INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';

/** A mesh's inspection records, one an instance or a triangle; none for a mesh that has one
 * record for all of it, or no record. */
export function recordList(object: THREE.Object3D): WorldInspectionRecord[] {
  const records = object.userData[INSPECTION_USER_DATA_KEY] as FaceRecords | WorldInspectionRecord[] | WorldInspectionRecord | undefined;
  if (records instanceof FaceRecords) return Array.from({ length: records.faces }, (_face, index) => records.at(index)!);
  return Array.isArray(records) ? records : [];
}
