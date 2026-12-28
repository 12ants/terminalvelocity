#!/usr/bin/env bash
# Regenerates the four README screenshots: docs/sc1.jpg .. docs/sc4.jpg, 800x600.
#
# Each shot resumes the game somewhere else (a saved "resume" in localStorage, the same
# mechanism a load uses), with its own vehicle, time of day and camera:
#
#   sc1  Gamla Stan      on foot        noon      chase
#   sc2  Sergels Torg    90s car        dusk      chase
#   sc3  Djurgården      helicopter     morning   cinematic (C once)
#   sc4  Sickla          winnebago      night     freecam (C twice)
#
# Software WebGL (swiftshader) so no GPU is needed; slow, a few minutes per shot.
# A dev server is started if none answers at $TERMINALVELOCITY_URL and stopped on exit.
#
# Usage: scripts/screenshots.sh [1 2 3 4]     # no arguments: all four
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

export TERMINALVELOCITY_URL="${TERMINALVELOCITY_URL:-http://127.0.0.1:3000}"
export OUT_DIR="${OUT_DIR:-docs}"
SHOTS="${*:-1 2 3 4}"
mkdir -p "$OUT_DIR"

server_pid=""
cleanup() { [[ -n "$server_pid" ]] && kill "$server_pid" 2>/dev/null || true; }
trap cleanup EXIT

if ! curl -fs -o /dev/null "$TERMINALVELOCITY_URL"; then
  port="${TERMINALVELOCITY_URL##*:}"
  echo "No server at $TERMINALVELOCITY_URL, starting vite on port ${port%%/*}"
  pnpm exec vite --host 127.0.0.1 --port "${port%%/*}" --strictPort >"${TMPDIR:-/tmp}/tv-screenshots-vite.log" 2>&1 &
  server_pid=$!
  for _ in $(seq 1 60); do
    curl -fs -o /dev/null "$TERMINALVELOCITY_URL" && break
    sleep 1
  done
  curl -fs -o /dev/null "$TERMINALVELOCITY_URL" || { echo "dev server did not come up" >&2; exit 1; }
fi

failed=0
for n in $SHOTS; do
  SHOT="$n" node --input-type=module - <<'NODE' || failed=$((failed + 1))
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const SHOTS = {
  1: { file: 'sc1', place: { lng: 18.0717, lat: 59.3257 }, timeOfDay: 12, cameraPresses: 0 },
  2: { file: 'sc2', place: { lng: 18.064672, lat: 59.332438 }, timeOfDay: 18.5, vehicle: 'traffic', cameraPresses: 0 },
  3: { file: 'sc3', place: { lng: 18.1356, lat: 59.3266 }, timeOfDay: 8, vehicle: 'helicopter', cameraPresses: 1 },
  4: { file: 'sc4', place: { lng: 18.1268, lat: 59.3062 }, timeOfDay: 22, vehicle: 'winnebago', cameraPresses: 2 },
};
const shot = SHOTS[process.env.SHOT];
if (!shot) { console.error(`No shot ${process.env.SHOT}; use 1-4`); process.exit(1); }

const url = process.env.TERMINALVELOCITY_URL;
const out = `${process.env.OUT_DIR}/${shot.file}.jpg`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.addInitScript(({ place, timeOfDay, vehicle }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay, ...(vehicle ? { vehicle } : {}) }));
    // The clock runs by itself, and a software-WebGL load takes minutes: unpinned, a noon
    // shot comes out as night.
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ revision: 1, autoTimeOfDay: false, cameraMode: 'chase' }));
  }, shot);
  await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
  // The loading curtain is gone once the world around the resume point is playable.
  await page.waitForSelector('.world-curtain', { state: 'detached', timeout: 600_000 });
  // The curtain lifts before the ground around the player has streamed in (the first
  // frames are the player in empty sky), so give the tiles and the camera time to settle.
  await page.waitForTimeout(12_000);
  // C cycles chase -> cinematic -> freecam; pressed only now, so a freecam does not
  // start from a world that is still empty.
  for (let i = 0; i < shot.cameraPresses; i += 1) await page.keyboard.press('c');
  await page.waitForTimeout(10_000);
  // CDP rather than page.screenshot(), which can hang on web fonts in headless runs.
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(`Saved ${out}`);
} finally {
  await browser.close();
}
NODE
done

exit "$failed"
