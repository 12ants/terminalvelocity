/**
 * Everything that can be carried: what each item is, how many stack in one slot, and what
 * using it does. Plain data, so the HUD can list it and the tests can read it, without the
 * runtime.
 */
import type { WeaponKind } from '@/game/combat/weapons';

export type ItemKind = 'consumable' | 'weapon' | 'ammo' | 'fuel' | 'material' | 'key';

export type ItemId =
  | 'energy-drink'
  | 'cola'
  | 'water'
  | 'chocolate'
  | 'glucose'
  | 'meat'
  | 'grilled-meat'
  | 'stew'
  | 'hot-chocolate'
  | 'first-aid'
  | 'scrap'
  | 'cloth'
  | 'crowbar'
  | 'pistol'
  | 'shotgun'
  | 'rifle'
  | 'sniper-rifle'
  | 'rpg'
  | 'grenade'
  | 'chainsaw'
  | 'pistol-rounds'
  | 'shotgun-shells'
  | 'rifle-rounds'
  | 'sniper-rounds'
  | 'rocket'
  | 'gas-can'
  | 'phone';

export interface ItemDef {
  id: ItemId;
  kind: ItemKind;
  /** As the HUD writes it. */
  label: string;
  description: string;
  /** Most of it one slot holds. */
  stack: number;
  /** Share of the stamina maximum using it gives back. */
  staminaShare?: number;
  /** Health points using it gives back. */
  health?: number;
  /** The weapon this item is. */
  weapon?: WeaponKind;
  /** The weapon this item feeds. */
  ammoFor?: WeaponKind;
}

/** What a find is worth: a sugary drink is all go and no repair, food the other way. */
const CONSUMABLE_STACK = 5;

export const ITEMS: Record<ItemId, ItemDef> = {
  'energy-drink': {
    id: 'energy-drink', kind: 'consumable', label: 'ENERGY DRINK', stack: CONSUMABLE_STACK, staminaShare: 1,
    description: 'A sealed can. All of your stamina back.',
  },
  cola: {
    id: 'cola', kind: 'consumable', label: 'COLA', stack: CONSUMABLE_STACK, staminaShare: 1,
    description: 'A sealed bottle, flat or not. All of your stamina back.',
  },
  water: {
    id: 'water', kind: 'consumable', label: 'WATER', stack: CONSUMABLE_STACK, staminaShare: 0.5, health: 20,
    description: 'Half your stamina back, and a little health.',
  },
  chocolate: {
    id: 'chocolate', kind: 'consumable', label: 'CHOCOLATE', stack: CONSUMABLE_STACK, health: 40,
    description: 'A bar, still good. Health back.',
  },
  glucose: {
    id: 'glucose', kind: 'consumable', label: 'GLUCOSE', stack: CONSUMABLE_STACK, staminaShare: 0.5, health: 25,
    description: 'Tablets, still sealed. Some stamina and some health back.',
  },
  meat: {
    id: 'meat', kind: 'consumable', label: 'MEAT', stack: CONSUMABLE_STACK, staminaShare: 0.25, health: 50,
    description: 'Cut from something you killed. A lot of health back, and a little stamina.',
  },
  'grilled-meat': {
    id: 'grilled-meat', kind: 'consumable', label: 'GRILLED MEAT', stack: CONSUMABLE_STACK, staminaShare: 0.5, health: 75,
    description: 'Off the stove in the RV. Most of your health back, and half your stamina.',
  },
  stew: {
    id: 'stew', kind: 'consumable', label: 'STEW', stack: CONSUMABLE_STACK, staminaShare: 1, health: 100,
    description: 'A proper meal. All of your health and stamina back.',
  },
  'hot-chocolate': {
    id: 'hot-chocolate', kind: 'consumable', label: 'HOT CHOCOLATE', stack: CONSUMABLE_STACK, staminaShare: 1, health: 30,
    description: 'From a flask. All of your stamina back, and some health.',
  },
  'first-aid': {
    id: 'first-aid', kind: 'consumable', label: 'FIRST AID', stack: CONSUMABLE_STACK, health: 100,
    description: 'Boiled dressings. All of your health back.',
  },
  scrap: {
    id: 'scrap', kind: 'material', label: 'SCRAP', stack: 20,
    description: 'Metal worth keeping. For the workbench in an RV.',
  },
  cloth: {
    id: 'cloth', kind: 'material', label: 'CLOTH', stack: 20,
    description: 'Clean enough. For the workbench in an RV.',
  },
  crowbar: {
    id: 'crowbar', kind: 'weapon', label: 'CROWBAR', stack: 1, weapon: 'crowbar',
    description: 'Opens things. Closes arguments. Needs nothing.',
  },
  pistol: {
    id: 'pistol', kind: 'weapon', label: 'PISTOL', stack: 1, weapon: 'pistol',
    description: 'Fires pistol rounds, one a shot.',
  },
  shotgun: {
    id: 'shotgun', kind: 'weapon', label: 'SHOTGUN', stack: 1, weapon: 'shotgun',
    description: 'Fires shotgun shells, one a shot.',
  },
  rifle: {
    id: 'rifle', kind: 'weapon', label: 'AK-47', stack: 1, weapon: 'rifle',
    description: 'Hold to keep firing. Ten rounds a second, not all of them where you point.',
  },
  'sniper-rifle': {
    id: 'sniper-rifle', kind: 'weapon', label: 'SNIPER RIFLE', stack: 1, weapon: 'sniper',
    description: 'One shot, a long way off. Q, the right button or SCOPE looks through its scope.',
  },
  rpg: {
    id: 'rpg', kind: 'weapon', label: 'RPG', stack: 1, weapon: 'launcher',
    description: 'Fires rockets. Not at anything close.',
  },
  grenade: {
    id: 'grenade', kind: 'weapon', label: 'GRENADE', stack: 20, weapon: 'grenade', ammoFor: 'grenade',
    description: 'Goes off a little over two seconds after it leaves your hand.',
  },
  chainsaw: {
    id: 'chainsaw', kind: 'weapon', label: 'CHAINSAW', stack: 1, weapon: 'chainsaw',
    description: 'Hold it to things. Trees, for one. Never seems to run out.',
  },
  'pistol-rounds': {
    id: 'pistol-rounds', kind: 'ammo', label: 'PISTOL ROUNDS', stack: 200, ammoFor: 'pistol',
    description: 'For the pistol.',
  },
  'shotgun-shells': {
    id: 'shotgun-shells', kind: 'ammo', label: 'SHOTGUN SHELLS', stack: 200, ammoFor: 'shotgun',
    description: 'For the shotgun.',
  },
  'rifle-rounds': {
    id: 'rifle-rounds', kind: 'ammo', label: 'AK ROUNDS', stack: 300, ammoFor: 'rifle',
    description: 'For the AK-47.',
  },
  'sniper-rounds': {
    id: 'sniper-rounds', kind: 'ammo', label: 'SNIPER ROUNDS', stack: 100, ammoFor: 'sniper',
    description: 'For the sniper rifle.',
  },
  rocket: {
    id: 'rocket', kind: 'ammo', label: 'ROCKETS', stack: 20, ammoFor: 'launcher',
    description: 'For the RPG.',
  },
  'gas-can': {
    id: 'gas-can', kind: 'fuel', label: 'GAS CAN', stack: 5,
    description: 'Ten litres. Pour it in from the driver\'s seat, or standing by the vehicle.',
  },
  phone: {
    id: 'phone', kind: 'key', label: 'PHONE', stack: 1,
    description: 'Old, cracked, and full of messages that make no sense yet.',
  },
};

export function isItemId(value: unknown): value is ItemId {
  return typeof value === 'string' && Object.hasOwn(ITEMS, value);
}

export const WEAPON_ITEM: Record<WeaponKind, ItemId> = {
  crowbar: 'crowbar',
  pistol: 'pistol',
  shotgun: 'shotgun',
  rifle: 'rifle',
  sniper: 'sniper-rifle',
  launcher: 'rpg',
  grenade: 'grenade',
  chainsaw: 'chainsaw',
};

export const AMMO_ITEM: Partial<Record<WeaponKind, ItemId>> = {
  pistol: 'pistol-rounds',
  shotgun: 'shotgun-shells',
  rifle: 'rifle-rounds',
  sniper: 'sniper-rounds',
  launcher: 'rocket',
  // What is thrown is what is carried.
  grenade: 'grenade',
};
