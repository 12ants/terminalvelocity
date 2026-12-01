# Inventory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A twelve-slot inventory, held by the game runtime. It carries finds from the
abandoned places, the three weapons and their ammunition, and shows the phone. It is
saved across reloads and in save slots.

**Architecture:**

- A pure item catalogue and pure inventory operations live in `src/game/inventory/`.
- The runtime holds the inventory in a ref, as it holds stamina, and is its only writer.
  Places, combat and the HUD reach it through callbacks the runtime hands them.
- App loads and saves it under its own key, as it does stamina, and draws it as an overlay
  panel.

**Tech Stack:** TypeScript, React 19, Three.js, Vitest, Playwright; pnpm; every shell
command prefixed with `rtk`.

**Spec:** `docs/superpowers/specs/2026-11-27-inventory-design.md`

## Global Constraints

- Twelve slots (`INVENTORY_SLOTS = 12`). Stack sizes: a consumable 5, `pistol-rounds` 48,
  `shotgun-shells` 24, a weapon 1, a key item 1.
- Consumable effects:

  | Item | `staminaShare` (of max) | `health` |
  | --- | --- | --- |
  | `energy-drink` | 1 | 0 |
  | `cola` | 1 | 0 |
  | `water` | 0.5 | 20 |
  | `chocolate` | 0 | 40 |
  | `glucose` | 0.5 | 25 |

- The new-game inventory is a crowbar in slot 0 and nothing else. A player with no
  inventory save gets it.
- A gun spends one round per shot (one shell per shotgun shot, whatever its pellets).
  Empty, it does not fire and plays `empty`.
- Storage key `nacka.inventory.v1`. It is a progress key: NEW GAME and Reset both clear
  it. It is not scoped to the origin.
- The phone is never stored. The panel shows it whenever App's `hasPhone` is true.
- House style: comments say why, not what; `@/` across folders and `./` within one; no
  emojis or em dashes in code or docs.
- Done means `rtk pnpm check` and `rtk pnpm test:lean` pass, with the counts reported.

## Review Focus

- **A find with no room.** The inventory is full and the player searches the fridge. The
  find stays: the place is not marked found and the spot is not marked searched, so it
  can be had later. Task 3 pins it.
- **Dropping the weapon in hand.** The pistol is drawn, and the player drops it from the
  panel. It is holstered the same tick and cannot fire. Task 4 pins it.
- **A corrupt or edited save.** Unknown ids, counts over a stack, a weapon stacked to 9, a
  string in place of the array. The save loads with each bad slot empty, and never throws.
  A save that is not an array at all gives the new-game inventory. Task 2 pins it.
- **Ammunition with no gun.** Rounds carried without a pistol stay in the inventory, and 2
  still does nothing. Task 4 pins it.
- **An old save slot**, written before inventories. It loads with the crowbar, not empty
  and not with the inventory of the game being left. Task 2 pins it.

---

### Task 1: The item catalogue and inventory operations

**Files:**
- Create: `src/game/inventory/items.ts`
- Create: `src/game/inventory/inventory.ts`
- Test: `tests/game/inventory/items.test.ts`, `tests/game/inventory/inventory.test.ts`

**Interfaces:**
- Produces (`items.ts`):
  - `type ItemKind = 'consumable' | 'weapon' | 'ammo' | 'key'`
  - `type ItemId = 'energy-drink' | 'cola' | 'water' | 'chocolate' | 'glucose' | 'crowbar' | 'pistol' | 'shotgun' | 'pistol-rounds' | 'shotgun-shells' | 'phone'`
  - `interface ItemDef { id: ItemId; kind: ItemKind; label: string; description: string; stack: number; staminaShare?: number; health?: number; weapon?: WeaponKind; ammoFor?: WeaponKind }`
  - `const ITEMS: Record<ItemId, ItemDef>`
  - `function isItemId(value: unknown): value is ItemId`
  - `const WEAPON_ITEM: Record<WeaponKind, ItemId>`, mapping each weapon to its own item
  - `const AMMO_ITEM: Partial<Record<WeaponKind, ItemId>>`, with `pistol` to
    `pistol-rounds` and `shotgun` to `shotgun-shells`
- Produces (`inventory.ts`):
  - `const INVENTORY_SLOTS = 12`
  - `interface ItemStack { item: ItemId; count: number }`
  - `type Inventory = ReadonlyArray<ItemStack | null>`, always `INVENTORY_SLOTS` long
  - `emptyInventory(): Inventory`
  - `newGameInventory(): Inventory`
  - `countOf(inventory: Inventory, item: ItemId): number`
  - `addAll(inventory: Inventory, stacks: readonly ItemStack[]): Inventory | null`: all or
    nothing, topping up stacks of the same item first, then the first empty slots. Null
    when they do not all fit.
  - `spend(inventory: Inventory, item: ItemId, count?: number): Inventory | null`: takes
    from the last stack of that item first. Null when there are fewer than `count`.
  - `removeSlot(inventory: Inventory, slot: number): Inventory`: no change for an empty or
    out-of-range slot.
- Every operation returns a new array and never mutates its input.

- [ ] **Step 1: Write the failing tests.**
  - `items.test.ts`:
    - every `ITEMS[id].id === id`;
    - stacks are as in Global Constraints;
    - each consumable's `staminaShare` and `health` match the table;
    - `isItemId('pistol')` is true, and `isItemId('bazooka')` and `isItemId(3)` are false;
    - `AMMO_ITEM.crowbar` is undefined.
  - `inventory.test.ts`:
    - `newGameInventory()` is the crowbar in slot 0 with 11 nulls;
    - `addAll` tops up 3 water onto a stack of 4 water: the stack goes to 5 and 2 more go
      into the next empty slot;
    - `addAll` returns null when 13 single items do not fit, and the input is unchanged;
    - `addAll` of a pistol with 6 rounds into a full inventory returns null;
    - `spend` takes rounds across two stacks;
    - `spend` returns null when one short;
    - `removeSlot` empties the slot;
    - `countOf` sums across stacks.
- [ ] **Step 2: Run them and see them fail.**
  `rtk pnpm vitest run tests/game/inventory`. Expected: FAIL, as the modules do not exist.
- [ ] **Step 3: Implement both modules.** Labels are upper case words, as the HUD writes
  them: `ENERGY DRINK`, `PISTOL ROUNDS`. Each description is one short sentence.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit.** "Add an item catalogue and inventory operations".

### Task 2: Saving the inventory, in its own key and in save slots

**Files:**
- Create: `src/game/inventory/inventorySave.ts`
- Modify: `src/game/saveGame.ts`, adding `inventory` to `SavedGame`,
  `normalizeSavedGame` and `prepareLoad`
- Modify: `src/game/resetGame.ts`, adding the key to `NACKA_STORAGE_KEYS` and
  `NACKA_PROGRESS_STORAGE_KEYS`
- Test: `tests/game/inventory/inventorySave.test.ts`, `tests/game/saveGame.test.ts`,
  `tests/game/resetGame.test.ts`

**Interfaces:**
- Consumes: Task 1's `Inventory`, `newGameInventory`, `ITEMS`, `isItemId`,
  `INVENTORY_SLOTS`.
- Produces:
  - `INVENTORY_SAVE_STORAGE_KEY = 'nacka.inventory.v1'`
  - `normalizeInventory(raw: unknown): Inventory`
  - `loadInventory(storage: Pick<Storage, 'getItem'>): Inventory`
  - `saveInventory(storage: Pick<Storage, 'setItem'>, inventory: Inventory): void`,
    which swallows a storage failure as `saveStaminaSave` does
  - `SavedGame.inventory: Inventory`

- [ ] **Step 1: Write the failing tests.**
  - `normalizeInventory`:
    - round-trips a mixed inventory;
    - pads a short array, and trims a long one, to 12;
    - empties a slot with an unknown id, a count that is zero, negative, fractional or over
      its stack, or a weapon with a count of 2;
    - `normalizeInventory('x')`, `normalizeInventory(null)` and an unparseable stored
      string give `newGameInventory()`.
  - `loadInventory` with nothing stored gives the crowbar.
  - `normalizeSavedGame` of a slot with no `inventory` gives `newGameInventory()`.
  - `prepareLoad` writes the slot's inventory under the key.
  - `NACKA_PROGRESS_STORAGE_KEYS` and `NACKA_STORAGE_KEYS` contain the key.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Copy `staminaSave.ts` for the shape of `load` and `save`.
- [ ] **Step 4: Run them and see them pass.** Then run `rtk pnpm typecheck`: every test
  fixture that builds a `SavedGame` needs `inventory`.
- [ ] **Step 5: Commit.** "Save the inventory, and keep it in save slots".

### Task 3: Places hand out items instead of refilling stamina

**Files:**
- Modify: `src/game/places/placeState.ts`: `PlaceUse`, `pressSpot`, the `FIND` table, a
  new spot loot
- Modify: `src/game/places/placeLayer.ts`: `use(target, t, take)`
- Test: `tests/game/places/placeState.test.ts`, `tests/game/places/placeSave.test.ts`,
  `tests/game/places/placeLayer.test.ts`

**Interfaces:**
- Consumes: Task 1's `ItemStack`, `ItemId`.
- Produces:
  - `interface PlaceUse { line: string | null; took: readonly ItemStack[] }`. The
    `refill` field is gone.
  - `type TakeItems = (stacks: readonly ItemStack[]) => boolean`. It is all or nothing,
    and returns whether they were taken.
  - `pressSpot(id, kind, spot, layout, state, t, take: TakeItems): PlaceUse`
  - `PlaceLayer.use(target: PlaceSpotTarget, t: number, take: TakeItems): PlaceUse`
  - `spotLoot(id: string, kind: PlaceKind, spot: PlaceSpot): { stacks: ItemStack[]; line: string } | null`
- The finds become items. Each keeps its spot and line:

  | Find | Item |
  | --- | --- |
  | fuel fridge | `energy-drink` |
  | shop fridge | `water` |
  | diner kitchen | `cola` |
  | fallback shelves | `chocolate` |
  | fallback till | `glucose` |

- Spot loot covers searchable spots other than the find's. It is decided by
  `hash(\`${id}:${spot.id}\`, 7)` for whether there is any and `hash(..., 8)` for its
  count. The chances (builder's start, from the spec's "a gun within ten minutes"):

  | Spot | Loot |
  | --- | --- |
  | fuel till | pistol 0.3 |
  | shop till | pistol 0.15 |
  | diner kitchen | shotgun 0.25 |
  | any till, kitchen or shelves without a gun | pistol rounds 0.3, else shotgun shells 0.2 |
  | fridges, pumps | nothing |

  - A pistol comes with 6 rounds and a shotgun with 4 shells, as one all-or-nothing take.
  - Rounds come 6 to 12, shells 4 to 8.
  - Lines: "A pistol, wrapped in a tea towel. Six rounds in it." "A sawn-off shotgun
    under the counter, and four shells." "A box of pistol rounds." "A handful of shotgun
    shells."
- When `take` returns false, the line is "No room to carry it.", and neither `found` nor
  `searched` changes.

- [ ] **Step 1: Update and add the tests.**
  - Replace every `refill` assertion with `took`. A place's one find returns
    `took: [{ item, count: 1 }]` for its kind's item; a second search returns `took: []`
    and "Nothing else here.".
  - New: with `take` always false, the find returns "No room to carry it.", `state.found`
    stays false and the spot is not in `state.searched`. Pressing again with a `take` that
    accepts gives the find.
  - New: across 400 seeded fuel places, the share whose till gives a pistol is between
    0.2 and 0.4.
  - New: `spotLoot` is the same for the same place and spot every time.
  - New: no fridge or pump ever has loot.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** In `pressSpot`, try the take before touching `state`.
- [ ] **Step 4: Run them and see them pass.** Then run `rtk pnpm typecheck`.
  `nackaRuntime.tsx`'s call to `use` fails to compile until Task 5. Leave that one error
  for Task 5 and note it in the commit message.
- [ ] **Step 5: Commit.** "Places hand out items: their finds, and now and then a gun or
  ammunition".

### Task 4: Combat reads the inventory: carried weapons, ammunition, drops and healing

**Files:**
- Modify: `src/game/combat/combatSystem.ts`
- Modify: `src/game/combat/combatModels.ts`, adding `drawPickups(pickups, now)`
- Modify: `src/game/audio/combatSounds.ts`, adding the sounds `empty` and `pickup`
- Modify: `src/ui/components/CombatHud.tsx`, showing the ammunition count, or OUT OF AMMO
  at zero
- Test: `tests/game/combat/combatSystem.test.ts`, `tests/game/audio/combatSounds.test.ts`,
  `tests/ui/components/CombatHud.test.tsx` (new)

**Interfaces:**
- Consumes: Task 1's `ItemStack`, `AMMO_ITEM`, `WEAPON_ITEM`.
- Produces, on `CombatWorld`:
  - `hasWeapon(kind: WeaponKind): boolean`
  - `rounds(kind: WeaponKind): number | null`, null for the crowbar
  - `spendRound(kind: WeaponKind): boolean`
  - `take(stacks: readonly ItemStack[]): boolean`
- Produces, on `CombatSystem`:
  - `selectWeapon(kind): boolean`, false when the weapon is not carried
  - `cycleWeapon()`, through carried weapons only
  - `heal(points: number): void`
- Produces, on results and readings:
  - `CombatTickResult.dry: boolean`: the trigger was pulled on an empty gun this tick
  - `CombatTickResult.picked: readonly ItemStack[]`
  - `CombatReading.ammo: number | null`, the rounds for the gun in hand
- Drops:
  - On any kill, `random() < 0.35` drops a pickup at the box. It is `pistol-rounds` (6
    to 12) when the next `random() < 0.6`, else `shotgun-shells` (4 to 8).
  - It lasts 60 s, at most 16 are kept (the oldest goes first), and it is collected
    within 1.2 m of an on-foot walker when `take` accepts it.
  - A pickup `take` refuses stays. It sets `CombatTickResult.noRoom` once, on the tick it
    is first refused, and not again while the walker stands on it, so the runtime can say
    "No room to carry it." without repeating it every tick.

- [ ] **Step 1: Write the failing tests.**
  - Give the test `setup()` a carried set and a rounds map, so `hasWeapon`, `rounds` and
    `spendRound` work as the runtime's will. Existing tests carry everything, with
    rounds 999.
  - New tests:
    - `selectWeapon('pistol')` with no pistol is false and `weapon.drawn` stays null;
    - with a pistol and 2 rounds, a held trigger fires twice, then gives `dry: true` and
      the sound `empty`, and fires nothing more;
    - a shotgun shot spends 1 shell;
    - a weapon no longer carried is holstered on the next tick (`hasWeapon` turned false
      between ticks);
    - with `random` always 0, a kill drops a pickup;
    - walking onto a pickup gives `picked` with it, and the sound `pickup`;
    - a pickup refused by `take` stays, with `noRoom` true on the first tick only;
    - a pickup is gone after 60 s;
    - `heal(40)` caps at max health.
  - CombatHud shows "PISTOL 12" and, at 0, "OUT OF AMMO".
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
  - `tryAttack` runs first, so the cooldown paces the dry clicks too.
  - Then a gun asks `spendRound`; a refusal marks the tick dry and fires nothing.
  - The holster check runs at the top of `tick`.
  - Pickups are drawn as an instanced mesh of 0.25 m amber boxes, bobbing on the clock.
- [ ] **Step 4: Run them and see them pass.**
- [ ] **Step 5: Commit.** "Weapons and ammunition come from the inventory, and boxes drop
  rounds".

### Task 5: The runtime holds the inventory

**Files:**
- Modify: `src/game/nackaRuntime.tsx`
- Modify: `src/game/combat/combatDebugBridge.ts`, adding `give(item: ItemId, count: number): boolean`
- Test: `tests/game/nackaRuntime.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3 and 4.
- Produces:
  - `RuntimeOptions.initialInventory?: Inventory`
  - `RuntimeOptions.onInventory: (inventory: Inventory) => void`, required and fired on
    change
  - `NackaRuntime.useItem(slot: number): void`, `NackaRuntime.dropItem(slot: number): void`
  - The runtime also holds a ref, `control.inventoryRequests: Array<{ action: 'use' | 'drop'; slot: number }>`.
  - The scene's own inventory ref is the single writer of the inventory.
- What using a slot does:
  - a consumable spends one, then applies `staminaShare` of the max (capped) and
    `combat.heal(health)`;
  - a weapon is drawn, as its number key would, and only on foot;
  - ammunition does nothing, and says "Carry a gun for it.";
  - an empty slot does nothing.
- Dropping a slot empties it.
- Requests are drained once a frame beside `weaponRequests`, and `onInventory` fires when
  the array identity changes.
- Wiring:
  - `placesRef.current.use(spot, t, take)`, where `take` commits `addAll` only when it is
    non-null;
  - the combat world's four inventory callbacks;
  - a speech line for a pickup ("PISTOL ROUNDS, 8"), and "No room to carry it." on
    `noRoom`.
  - A weapon key for a weapon not carried says "No pistol." (by its label).

- [ ] **Step 1: Write the failing tests.** In `nackaRuntime.test.ts`:
  - `useItem` and `dropItem` queue into `control.inventoryRequests`;
  - the scene gets `onInventory` in its callbacks;
  - `control.initialInventory` is the one passed, or null.
  - Fix the three existing options literals to pass `onInventory`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Follow the pattern of `weaponRequests` and `initialStamina`.
- [ ] **Step 4: Run `rtk pnpm check` and see it pass.** The Task 3 compile error is gone.
- [ ] **Step 5: Commit.** "The runtime holds the inventory: finds, weapons and ammunition
  go through it".

### Task 6: The inventory panel, the I key, saving it, and the HUD

**Files:**
- Create: `src/ui/components/InventoryPanel.tsx`, `src/ui/components/inventory-panel.css`
- Modify: `src/ui/hooks/useOverlayController.ts`, adding `'inventory'` to `ActiveOverlay`
- Modify: `src/App.tsx`: the I key, the overlay, `onInventory`, the save throttle,
  `initialInventory`, the save slot capture, and the GameMenu row
- Modify: `src/ui/components/GameMenu.tsx`, adding an `onInventory` row (INVENTORY)
- Modify: `src/ui/components/ControlLegend.tsx`, adding an `I INVENTORY` chip on foot
- Test: `tests/ui/components/InventoryPanel.test.tsx`, `tests/App.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2 and 5.
- Produces: `InventoryPanel({ inventory, hasPhone, drawn, onUse, onDrop, onPhone, onClose }: {
  inventory: Inventory; hasPhone: boolean; drawn: WeaponKind | null;
  onUse(slot: number): void; onDrop(slot: number): void; onPhone(): void; onClose(): void })`
- What the panel shows:
  - a 4 by 3 grid of slot buttons, each with an icon (a CSS-drawn square in its kind's
    colour), its label and its count;
  - a details area for the selected slot, with Use (consumable), Draw (weapon) and Drop;
  - a "Key items" row with the phone when `hasPhone`;
  - a dialog role and a title, "Inventory", with focus handled by `useDialogFocus` as the
    world panel's is.

- [ ] **Step 1: Write the failing tests.**
  - `InventoryPanel`:
    - draws 12 slots;
    - a consumable shows Use, and pressing it calls `onUse(slot)`;
    - a weapon shows Draw;
    - Drop calls `onDrop`;
    - the phone row appears only with `hasPhone`, and Use on it calls `onPhone`;
    - the drawn weapon's slot is marked.
  - `App`:
    - I opens and closes the panel;
    - it passes `initialInventory` to the runtime from storage;
    - `onInventory` re-renders the panel, and its throttled save writes the key;
    - saving a slot includes the inventory;
    - NEW GAME clears it.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Use the stamina throttle and the places throttle in App as the
  pattern, with one difference: the inventory is loaded and written away from home too,
  with no `AT_HOME` guard, since it is not scoped to the origin.
- [ ] **Step 4: Run `rtk pnpm check` and see it pass.**
- [ ] **Step 5: Commit.** "Open the inventory with I: use, draw and drop what is carried".

### Task 7: End to end, documents, and the done gate

**Files:**
- Modify: `e2e/combat.spec.ts`. Before pressing 2, `give('pistol', 1)` and
  `give('pistol-rounds', 24)` through the bridge. Afterwards, assert the HUD reads
  `PISTOL` and a number below 24. Then press I and see the "Inventory" dialog list
  PISTOL.
- Create: `docs/logs/2026-11-27-inventory.md`
- Modify: `docs/PROGRESS.md`, `docs/todo/combat.md` (ammunition is done),
  `docs/todo/play.md` (an inventory now exists for the GPS), and a new
  `docs/todo/inventory.md` with its row in `docs/todo/README.md`

- [ ] **Step 1: Update the e2e spec, and run it alone.**
  `rtk pnpm exec playwright test e2e/combat.spec.ts --trace off`. Expected: PASS.
- [ ] **Step 2: Play it headless against `rtk pnpm dev`.** Find a place with
  `window.__NACKA_PLACES__.places()`, stand at its find, press E, and check that the find
  lands in the inventory (the panel lists it) and that using it changes `stamina()`.
  Screenshot the panel.
- [ ] **Step 3: Write the log and update the docs.**
- [ ] **Step 4: Run `rtk pnpm test:lean` and record the counts.**
- [ ] **Step 5: Commit, push, and open the PR.**
