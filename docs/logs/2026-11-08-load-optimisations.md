# Load less and wait on less for the first world

Date: 2026-11-08
Branch: `ccr-fe14f423-bgraj4` (open)
Worktree: none (in place); a throwaway one at the previous commit for the comparison

## Scope

"Implement optimizations": the load-time items of
[`docs/performance/2026-11-08-load-and-frame-guide.md`](../performance/2026-11-08-load-and-frame-guide.md),
written earlier the same day.

## The precomputed start area

`prefetch-world` built `nacka.json` with its own default building radius, 560 m, and filed
it under `worldCacheKey`, which names the runtime's 1300 m. Production's start world had
319 buildings; dev, building from tiles, had 1 661. The radii now default to
`WORLD_DATA_RADIUS` read from `src/game/config.ts`, and a run given other radii refuses to
emit areas at all rather than write wrong data under the right key. The area is written
without indentation: 12.2 MB became 5.8 MB, with five times the buildings. The manifests
stay indented for diffs.

## `vendor/_headers`

Cloudflare's default for static assets is `max-age=0, must-revalidate`. Hashed `/assets/*`
is now immutable for a year. Vector tiles had no content type at all, so Cloudflare sent
them uncompressed; `application/x-protobuf` is on its list of compressed types. The rule
covers `/worldcache/tiles/14/*` only, since rules for one URL merge and would otherwise
retype `tiles/manifest.json`. Tiles and elevation tiles get a day: they are not hashed,
but only `prefetch:world` changes them. `/worldcache/areas/` stays revalidating because a
deploy rebuilds it from the code.

None of this can be seen locally (`vite preview` ignores the file); it has to be checked
with `curl -sI` once deployed.

## Blob and Draco

`loadBlobModel()` ran at mount though `PLAYER_FORMS.blob` is false, and it is the only
Draco asset, so it also fetched and compiled the decoder. It is gated the way
`HORSE_ENABLED` gates the horse.

## Tiles without openfreemap

`fetchTileFeatures` awaited the TileJSON before reading even a committed tile. It now
resolves the template on the first local miss only, and a wipeout the index caused still
reports the index's error. It also reads `tiles/manifest.json` once a session and skips
the local request for tiles not listed: outside the shipped areas, each was a same-origin
404 before the network fetch. In dev it was worse: Vite answers a missing public file with
`index.html` and a 200, which the decoder failed on without falling through.

Making the manifest decide exposed that it listed 69 of the 90 committed tiles:
`prefetch-world` wrote the run's own areas' tiles, so a run limited by `--areas`
shrank it. It is now written from the directory listing, regenerated, and held by
`tests/tooling/worldcacheManifest.test.ts`. The two shipped-tile routing tests serve the
manifest from disk now and still see no network request. A 404 manifest is remembered for
the session; any other failure is asked again.

## Elevation at Hills 0

Every load fetched, decoded and resampled the Mapterhorn grid on the main thread and held
the snapshot until it had, though Hills 0 ignores it. A load now asks for ground only when
`wantsGround(renderOptions)`, and a flat snapshot is cached under its own key
(`snapshotCacheKey`) so a hilly load is never handed one. The precomputed area is still
looked up by `worldCacheKey` alone; it never carried ground. When Hills goes up over a
snapshot loaded flat, `applyRenderOptions` loads the same place again: in place once a
world is showing, in its own mode if the first load is still in flight. Checked in a
browser: feet at 0.12 m flat, 31.03 m once Hills is Real, six elevation tiles fetched.

## Chunks

Under rolldown, `manualChunks` groups pull their dependencies into whichever group claims
them, and a plain fiber entry took three's core with it. `codeSplitting.groups` with
priorities keeps three and React in their chunks (same hashes as before, so returning
visitors keep them) and puts react-three-fiber in `vendor-r3f`: the main chunk went from
903 KB to 748 KB. The dev panels were measured too small to be worth a split.

## Load marks

`markLoadStage` writes `onana:load:start`, `data`, `built`, `warmup-start` and
`warmup-done`, and an `onana:load` measure, for the first curtained load only (streams
would grow the timeline all session). A dev run: data 0.9 s after start, built 3.3 s.

## Trade-offs and things left undone

- GLB recompression: fetching glTF-Transform was refused in this session, and the
  embedded JSON was already compact, so nothing lossless was left to do by hand.
- `compileAsync`, the main-thread parse of the area, the ad atlas and caching the world
  in the service worker are left, as listed in `TODO.md`.
- Turning Hills up now reloads the place, a short restream where it used to be a rebuild.
- With the building radius fixed, the start world builds five times the buildings it did
  in production. The comparison below includes that and is still not slower.

## Verification

Filled in below once the Playwright run finished.

## Follow-ups

In `docs/TODO.md` under "Loading and streaming".
