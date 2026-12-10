/// <reference lib="webworker" />

import type { GroundMessage } from './groundProtocol';
import { createGroundWorkerHandler } from './groundWorkerHandler';

const scope = self as DedicatedWorkerGlobalScope;
const handle = createGroundWorkerHandler((response, transfer) => scope.postMessage(response, transfer));

scope.onmessage = ({ data }: MessageEvent<GroundMessage>) => handle(data);
