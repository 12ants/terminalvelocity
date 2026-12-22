export function decodeWebp(bytes: Uint8Array): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
export function installWebpDecoding(): () => void;
