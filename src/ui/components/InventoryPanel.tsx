import { useRef, useState } from 'react';
import { countOf, type Inventory } from '@/game/inventory/inventory';
import { AMMO_ITEM, ITEMS, type ItemKind } from '@/game/inventory/items';
import type { WeaponKind } from '@/game/combat/weapons';
import type { LngLat } from '@/world/types';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import './inventory-panel.css';

const ACTION: Record<ItemKind, string | null> = {
  consumable: 'Use',
  weapon: 'Draw',
  ammo: null,
  fuel: 'Pour',
  material: null,
  key: null,
};

function formatCoord(value: number, pos: string, neg: string): string {
  return `${Math.abs(value).toFixed(5)}° ${value >= 0 ? pos : neg}`;
}

function formatGps(lngLat: LngLat): string {
  return `${formatCoord(lngLat.lat, 'N', 'S')}  ${formatCoord(lngLat.lng, 'E', 'W')}`;
}

/**
 * Bottom-docked inventory tray: twelve slots, weapon ammo counters, click-to-draw weapons,
 * phone shortcut, live GPS coordinates, and the building info toggle.
 */
export function InventoryPanel({
  inventory,
  drawn,
  inspectorEnabled,
  lngLat,
  area,
  phoneUnread = 0,
  onUse,
  onDrop,
  onPhone,
  onToggleInspector,
  onClose,
}: {
  inventory: Inventory;
  drawn: WeaponKind | null;
  inspectorEnabled: boolean;
  lngLat: LngLat;
  area: string | null;
  phoneUnread?: number;
  onUse: (slot: number) => void;
  onDrop: (slot: number) => void;
  onPhone: () => void;
  onToggleInspector: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  const [selected, setSelected] = useState<number | null>(null);
  const picked = selected === null ? null : inventory[selected];
  const pickedItem = picked ? ITEMS[picked.item] : null;
  const pickedInHand = !!pickedItem?.weapon && pickedItem.weapon === drawn;
  const pickedAmmoId = pickedItem?.weapon ? AMMO_ITEM[pickedItem.weapon] : undefined;
  const pickedAmmo = pickedAmmoId ? countOf(inventory, pickedAmmoId) : null;
  const action = pickedItem
    ? pickedItem.kind === 'weapon'
      ? pickedInHand
        ? 'Holster'
        : 'Draw'
      : ACTION[pickedItem.kind]
    : null;

  return (
    <section
      ref={panelRef}
      className="inventory-panel"
      data-game-panel
      tabIndex={-1}
      role="dialog"
      aria-label="Inventory"
    >
      <div className="inventory-header">
        <div className="inventory-heading">
          <small>CARRIED</small>
          <h2>Inventory</h2>
        </div>
        <button type="button" className="inventory-close" onClick={onClose} aria-label="Close inventory">
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="inventory-tools">
        <div className="inventory-gps" role="region" aria-label="GPS reader">
          <Icon name="gps" size={14} />
          <div className="inventory-gps-text">
            {area ? <span className="inventory-gps-area">{area}</span> : null}
            <span className="inventory-gps-coords">{formatGps(lngLat)}</span>
          </div>
        </div>

        <div className="inventory-tool-actions">
          <button
            type="button"
            className="inventory-tool-btn"
            aria-label={phoneUnread ? `Pull out phone, ${phoneUnread} unread` : 'Pull out phone'}
            onClick={onPhone}
          >
            <Icon name="phone" size={14} />
            <span>Phone</span>
            {phoneUnread > 0 ? <span className="hud-badge" aria-hidden="true">{phoneUnread}</span> : null}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={inspectorEnabled}
            className="inventory-tool-btn"
            aria-label="Building info"
            onClick={onToggleInspector}
          >
            <Icon name="building" size={14} />
            <span>Building info</span>
            <span className="inventory-tool-state" aria-hidden="true">{inspectorEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      <div className="inventory-grid">
        {inventory.map((stack, index) => {
          const item = stack ? ITEMS[stack.item] : null;
          const inHand = !!item?.weapon && item.weapon === drawn;
          const ammoId = item?.weapon ? AMMO_ITEM[item.weapon] : undefined;
          const ammoCount = ammoId ? countOf(inventory, ammoId) : null;
          const name = !stack || !item
            ? `Slot ${index + 1}: empty`
            : item.kind === 'weapon'
              ? `Slot ${index + 1}: ${item.label}${ammoCount !== null ? `, ${ammoCount}` : ''}${inHand ? ', in hand' : ''}`
              : `Slot ${index + 1}: ${item.label}${stack.count > 1 || item.kind === 'ammo' ? `, ${stack.count}` : ''}`;

          return (
            <button
              type="button"
              key={index}
              className={[
                'inventory-slot',
                item ? `is-${item.kind}` : 'is-empty',
                selected === index ? 'is-selected' : '',
                inHand ? 'is-in-hand' : '',
              ].filter(Boolean).join(' ')}
              aria-label={name}
              aria-pressed={selected === index}
              onClick={() => {
                setSelected(index);
                if (item?.kind === 'weapon' && !inHand) onUse(index);
              }}
            >
              <span className="inventory-icon" aria-hidden="true" />
              {item ? <span className="inventory-label" aria-hidden="true">{item.label}</span> : null}
              {ammoCount !== null ? (
                <span className="inventory-count is-ammo" aria-hidden="true">{ammoCount}</span>
              ) : stack && stack.count > 1 ? (
                <span className="inventory-count" aria-hidden="true">{stack.count}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <section className="inventory-details" aria-label="Selected item">
        {picked && pickedItem && selected !== null ? (
          <div className="inventory-details-row">
            <div className="inventory-details-copy">
              <h3>{pickedItem.label}{pickedAmmo !== null ? ` · ${pickedAmmo}` : ''}</h3>
              <p>{pickedItem.description}</p>
            </div>
            <div className="inventory-actions">
              {action ? <button type="button" onClick={() => onUse(selected)}>{action}</button> : null}
              <button type="button" onClick={() => onDrop(selected)}>Drop</button>
            </div>
          </div>
        ) : (
          <p className="inventory-details-empty">Pick a slot to inspect, or tap a weapon to draw it.</p>
        )}
      </section>
    </section>
  );
}
