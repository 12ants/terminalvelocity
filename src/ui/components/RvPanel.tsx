import { useRef } from 'react';
import type { Inventory } from '@/game/inventory/inventory';
import { ITEMS } from '@/game/inventory/items';
import { atHand, canMake, RECIPES, type RecipeId } from '@/game/inventory/recipes';
import type { CabinStation } from '@/game/vehicles/rvCabin';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import './inventory-panel.css';
import './rv-panel.css';

const TITLES: Record<CabinStation, string> = { storage: 'Locker', cook: 'Stove', craft: 'Workbench' };

/** One side of the locker: a press on a stack moves it to the other. */
function Stacks({ title, slots, verb, onMove }: { title: string; slots: Inventory; verb: string; onMove: (slot: number) => void }) {
  return (
    <section aria-label={title}>
      <h3 className="rv-side">{title}<span>{slots.filter(Boolean).length} / {slots.length}</span></h3>
      <div className="inventory-grid">
        {slots.map((stack, index) => (stack ? (
          <button
            type="button" key={index} className={`inventory-slot is-${ITEMS[stack.item].kind}`}
            aria-label={`${verb} ${ITEMS[stack.item].label}, ${stack.count}`} onClick={() => onMove(index)}
          >
            <span className="inventory-icon" aria-hidden="true" />
            <span className="inventory-label" aria-hidden="true">{ITEMS[stack.item].label}</span>
            {stack.count > 1 ? <span className="inventory-count" aria-hidden="true">{stack.count}</span> : null}
          </button>
        ) : <span key={index} className="inventory-slot is-empty" aria-hidden="true"><span className="inventory-icon" /></span>))}
      </div>
    </section>
  );
}

/** What is open in the RV: its locker, with the pockets under it, or what can be made at the
 * stove or the workbench out of either. */
export function RvPanel({ station, pockets, store, onStore, onTake, onMake, onClose }: {
  station: CabinStation;
  pockets: Inventory;
  store: Inventory;
  onStore: (slot: number) => void;
  onTake: (slot: number) => void;
  onMake: (id: RecipeId) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  return (
    <section ref={panelRef} className="inventory-panel" data-game-panel tabIndex={-1} role="dialog" aria-label={TITLES[station]}>
      <div className="inventory-header">
        <div className="inventory-heading"><small>RV</small><h2>{TITLES[station]}</h2></div>
        <button type="button" className="inventory-close" onClick={onClose} aria-label={`Close ${TITLES[station].toLowerCase()}`}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {station === 'storage' ? (
        <>
          <Stacks title="In the locker" slots={store} verb="Take" onMove={onTake} />
          <Stacks title="Carried" slots={pockets} verb="Store" onMove={onStore} />
        </>
      ) : (
        <ul className="rv-recipes">
          {RECIPES.filter((recipe) => recipe.station === station).map((recipe) => {
            const { label, description } = ITEMS[recipe.makes.item];
            return (
              <li key={recipe.id}>
                <div>
                  <h3>{label}{recipe.makes.count > 1 ? ` × ${recipe.makes.count}` : ''}</h3>
                  <p>{description}</p>
                  <p className="rv-needs">
                    {recipe.needs.map(({ item, count }) => {
                      const have = atHand(pockets, store, item);
                      return <span key={item} className={have < count ? 'is-short' : ''}>{ITEMS[item].label} {have}/{count}</span>;
                    })}
                  </p>
                </div>
                <button type="button" disabled={!canMake(recipe, pockets, store)} aria-label={`${station === 'cook' ? 'Cook' : 'Make'} ${label}`} onClick={() => onMake(recipe.id)}>
                  {station === 'cook' ? 'Cook' : 'Make'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
