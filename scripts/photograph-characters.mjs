#!/usr/bin/env node
/**
 * Takes the pictures the character chooser shows (src/assets/images/characters/<id>.webp):
 * every body in characterCatalog.ts, standing in its idle, on nothing. Pictures rather than
 * live models, because a second WebGL canvas over a loading world is more than a phone has.
 *
 *   pnpm dev                                      # in another terminal
 *   node scripts/photograph-characters.mjs [url]  # default http://127.0.0.1:3000
 *
 * Run it after adding or rebaking a character.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/assets/images/characters');
const url = process.argv[2] ?? 'http://127.0.0.1:3000';

const browser = await chromium.launch({
  executablePath: process.env.TERMINALVELOCITY_E2E_CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
// The dev server only has to serve the modules: the game itself is never started.
await page.route('**/photograph-characters', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto(`${url}/photograph-characters`);
const pictures = await page.evaluate(async () => {
  const load = (path) => import(/* @vite-ignore */ path);
  // Vite rewrites a bare import only inside a module it serves, so three comes from one.
  const entry = await (await fetch('/src/game/player/boxmanModel.ts')).text();
  const THREE = await load(entry.match(/from\s+"([^"]*three[^"]*)"/)[1]);
  const { loadBoxmanModel } = await load('/src/game/player/boxmanModel.ts');
  const { CHARACTER_IDS, CHARACTERS } = await load('/src/game/player/characterCatalog.ts');
  const [width, height] = [240, 440];
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width * 2, height * 2);
  const taken = {};
  for (const id of CHARACTER_IDS) {
    const scene = new THREE.Scene();
    const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
    key.position.set(2.5, 3, 3);
    const rim = new THREE.DirectionalLight(0x9fc0ff, 1.6);
    rim.position.set(-3, 2, -2.5);
    scene.add(new THREE.HemisphereLight(0xdfe8f2, 0x6d6458, 1.5), key, rim);
    const model = await loadBoxmanModel(CHARACTERS[id].url);
    model.update(0.6);
    model.group.rotation.y = 0.42;
    scene.add(model.group);
    const camera = new THREE.PerspectiveCamera(20.5, width / height, 0.1, 20);
    camera.position.set(0, 1.15, 5.2);
    camera.lookAt(0, 0.87, 0);
    renderer.render(scene, camera);
    // Textures decode after the model resolves: the first frame can be without them.
    await new Promise((done) => setTimeout(done, 400));
    renderer.render(scene, camera);
    const small = document.createElement('canvas');
    small.width = width;
    small.height = height;
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(renderer.domElement, 0, 0, width, height);
    taken[id] = small.toDataURL('image/webp', 0.82).split(',')[1];
    model.dispose();
  }
  return taken;
});
await browser.close();
mkdirSync(OUT, { recursive: true });
for (const [id, data] of Object.entries(pictures)) {
  const bytes = Buffer.from(data, 'base64');
  writeFileSync(join(OUT, `${id}.webp`), bytes);
  console.log(`${id}.webp ${(bytes.length / 1024).toFixed(1)} KB`);
}
