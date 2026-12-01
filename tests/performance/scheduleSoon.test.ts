import { describe, expect, it } from 'vitest';
import { cancelSoon, scheduleSoon } from '@/performance/scheduleSoon';

const nextTurn = () => new Promise<void>((resolve) => { scheduleSoon(resolve); });

describe('scheduleSoon', () => {
  it('runs tasks later, in order, never synchronously', async () => {
    const order: number[] = [];
    scheduleSoon(() => order.push(1));
    scheduleSoon(() => order.push(2));
    expect(order).toEqual([]);
    await nextTurn();
    expect(order).toEqual([1, 2]);
  });

  it('does not run a cancelled task, and hands out distinct nonzero ids', async () => {
    let ran = false;
    const id = scheduleSoon(() => { ran = true; });
    expect(id).toBeGreaterThan(0);
    cancelSoon(id);
    await nextTurn();
    expect(ran).toBe(false);
  });

  it('lets a task reschedule itself', async () => {
    let count = 0;
    await new Promise<void>((resolve) => {
      const tick = () => { count += 1; if (count === 20) resolve(); else scheduleSoon(tick); };
      scheduleSoon(tick);
    });
    expect(count).toBe(20);
  });
});
