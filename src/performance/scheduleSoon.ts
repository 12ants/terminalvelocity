/**
 * A zero-delay "run this on a later turn of the event loop" that is not `setTimeout(fn, 0)`.
 * Browsers clamp a timer nested five deep to 4ms, so the self-rescheduling loops that
 * build the first world and compile its shaders spent a quarter of the curtain's time
 * asleep between slices. A message-channel turn yields just as much (input and paint get
 * their go between turns) with no floor.
 *
 * Ids are positive and never reused; 0 means "nothing scheduled", as with a timer id.
 */
type Task = () => void;

const pending = new Map<number, Task>();
let nextId = 1;
let channel: MessageChannel | null = null;
const queue: number[] = [];

function drainOne(): void {
  const id = queue.shift();
  if (id === undefined) return;
  const task = pending.get(id);
  if (!task) return;
  pending.delete(id);
  task();
}

export function scheduleSoon(task: Task): number {
  const id = nextId++;
  if (typeof MessageChannel === 'undefined') {
    // No channel (a very old runtime): fall back to a timer, which still yields.
    pending.set(id, task);
    setTimeout(() => {
      const found = pending.get(id);
      if (!found) return;
      pending.delete(id);
      found();
    }, 0);
    return id;
  }
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = drainOne;
  }
  pending.set(id, task);
  queue.push(id);
  channel.port2.postMessage(null);
  return id;
}

export function cancelSoon(id: number): void {
  pending.delete(id);
}
