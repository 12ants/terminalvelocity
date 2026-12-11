/// <reference lib="webworker" />

import type { SurfacePlanMessage, SurfacePlanResponse, SurfaceWorkRequest } from './surfacePlanProtocol';

const scope = self as DedicatedWorkerGlobalScope;

// Imported after the handler is in place rather than statically: the planner's Clipper is
// WebAssembly instantiated by a top-level await, a module worker takes messages from the
// moment that await starts, and one that arrives before a handler exists is dropped.
const planner = import('./surfacePlanProtocol');

/** Batches waiting, worked one a task so a cancel posted after them is read before the
 * rest are planned: a plan's batches all arrive at once, and planning them in the
 * message handlers they came in would answer a dropped plan in full. */
const queue: SurfaceWorkRequest[] = [];
const tick = new MessageChannel();
/** A batch is being planned, or a tick to plan the next is on its way. */
let busy = false;

const next = () => {
  if (busy || queue.length === 0) return;
  busy = true;
  tick.port2.postMessage(null);
};

const answered = (response: SurfacePlanResponse, transfer: Transferable[] = []) => {
  scope.postMessage(response, transfer);
  busy = false;
  next();
};

tick.port1.onmessage = () => {
  const batch = queue.shift();
  if (!batch) {
    busy = false;
    return;
  }
  void planner.then(
    ({ answerSurfacePlan, responseTransfers }) => {
      const response = answerSurfacePlan(batch);
      answered(response, responseTransfers(response));
    },
    (error: unknown) => answered({ id: batch.id, ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
};

scope.onmessage = ({ data }: MessageEvent<SurfacePlanMessage>) => {
  if (data.kind === 'cancel') {
    for (let at = queue.length - 1; at >= 0; at -= 1) if (queue[at].plan === data.plan) queue.splice(at, 1);
    return;
  }
  queue.push(data);
  next();
};
