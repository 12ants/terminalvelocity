import type { ProceduralPreset } from './types';

/**
 * Built-in starting points. Each one changes something the renderer actually draws: the
 * vegetation rules reach the scattered forests through `WorldArea.treeDensity`, and the
 * night study lights the preview for 23:00, without which it rendered exactly like
 * "Balanced city".
 */
export const PROCEDURAL_PRESETS: readonly ProceduralPreset[] = [
  { version: 1, id: 'balanced', name: 'Balanced city', rules: [], renderOptions: { quality: 'balanced' } },
  { version: 1, id: 'sparse', name: 'Low-end sparse', rules: [{ id: 'sparse-trees', name: 'Sparse trees', enabled: true, match: { category: 'trees' }, effects: { density: 0.35 } }], renderOptions: { quality: 'performance', shadowResolution: 'low' } },
  { version: 1, id: 'dense', name: 'Dense cinematic', rules: [{ id: 'dense-trees', name: 'Dense trees', enabled: true, match: { category: 'trees' }, effects: { density: 1.6 } }, { id: 'varied-buildings', name: 'Building variation', enabled: true, match: { category: 'buildings' }, effects: { variation: 0.12 } }], renderOptions: { quality: 'high' } },
  { version: 1, id: 'mono', name: 'Restrained monochrome', rules: [{ id: 'mono-buildings', name: 'Gray facades', enabled: true, match: { category: 'buildings' }, effects: { wallColor: '#8b8b86', roofColor: '#353535' } }], renderOptions: {} },
  { version: 1, id: 'facades', name: 'Facade study', rules: [{ id: 'facade-study', name: 'Facade variation', enabled: true, match: { category: 'buildings' }, effects: { variation: 0.2 } }], renderOptions: { facades: true, facadeDetails: true } },
  { version: 1, id: 'vegetation', name: 'Vegetation study', rules: [{ id: 'vegetation-study', name: 'Vegetation only', enabled: true, match: { category: 'buildings' }, effects: { visible: false } }, { id: 'vegetation-lush', name: 'Lush stands', enabled: true, match: { category: 'trees' }, effects: { density: 1.4 } }], renderOptions: { streetFurniture: false } },
  { version: 1, id: 'night', name: 'Night lighting study', rules: [], renderOptions: { streetLights: true, lampLight: 'high' }, previewHour: 23 },
];
