# World Atlas engine (authoritative TypeScript)

This standalone browser application is the source of truth for the Atlas.
**Edit `src/`, `index.html`, and `public/`, not generated JavaScript.**
Both Ranna and ChatGPT Sites build this project from the same GitHub revision.
The application does not need Adventure Stenographer's server or database.

## Build and test

Use Node.js 22+ and npm. From this directory:

```sh
npm ci
npm test
```

`npm test` builds strict TypeScript, copies map assets and the locked Three.js
runtime from npm, computes content-addressed terrain, generates a versioned
viewer, and runs the regression suite. To build alone, use `npm run build`.
The entire generated application is in `dist/` (ignored by Git); no previous
deployment is required. Serve it with any static HTTP server, e.g.
`python -m http.server 8080 --directory dist`.

## Deploy on Ranna

Ranna's existing public URL is <https://ranna.ink/world-atlas/>.
Build in a separate checkout or release directory, then publish its static
files with:

```sh
npm ci
npm test
npm run stage:release -- /absolute/path/to/ranna/world-atlas
```

Use the actual Nginx document directory in the last command. Without a path,
it defaults to the adjacent ignored `../world-atlas/` directory. It retains
previous immutable assets and replaces the entry document only after the new
assets are copied. This is a local filesystem operation, not SSH or an
automatic server deploy.

**One-time migration:** the previously tracked `world-atlas/` directory was
removed from Git. If Nginx currently serves that tracked checkout, back up the
current static directory and build from a separate checkout before pulling or
switching it, so visitors do not see a missing atlas during the transition.
Leave the Nginx URL and security headers unchanged. Preserve previous release
directories for existing tabs. Verify World, direct location links, references,
and terrain downloads after deployment.

Keep HTML and unversioned assets revalidatable; set year-long immutable caching
only for versioned assets. The existing Nginx caching rule can remain:

```nginx
set $atlas_cache_control "no-cache";
if ($uri ~ "^/world-atlas/atlas-[a-zA-Z0-9-]+/") {
    set $atlas_cache_control "public, max-age=31536000, immutable";
}
add_header Cache-Control $atlas_cache_control;
```

## Layout

- `src/engine/`: rendering, cameras, scene lifecycle, portals, floors,
  geographic transforms, terrain and assets.
- `src/world/`: registered locations, map geometry, political overlays,
  shared regional landmarks and scene builders.
- `src/app.ts`: navigation, controls, URL routes and reference panel.
- `public/`: original public map assets.
- `scripts/`, `tests/`: reproducible build, static staging and regressions.

The GM's approximate geography places Anuta southwest of Tanarius.
Visual placements are not surveyed coordinates; interiors and underground
scenes have independent local coordinate systems. The world paints a
lightweight overview before detailed terrain arrives. Terrain URLs are
independent of the viewer revision; browser Cache Storage retains bakes.
The original baseline URL is reused only when the raw terrain hash matches;
all changed data gets a content-addressed URL.

The detailed world and prepared interior geometry stay resident for repeat visits.
Kiltera and Anuta prewarm their linked interiors in the background; direct
interior links prewarm the world. Portal travel uses an approach animation and
brief cross-dissolve into the destination's local camera frame. The interior
models retain their own coordinate systems because their scale and depth have
not been surveyed. Existing links, floor selection and the return breadcrumbs
work across these transitions.

HighRes graphics is an opt-in mode. It builds alternate geometry with finer
terrain, higher-poly vegetation and furnishings, richer procedural architectural
and interior textures, and denser curved building primitives. It adjusts
render resolution within a pixel budget based on sustained frame rate,
increases shadow resolution, and uses the locked Three.js ambient-occlusion
and bloom effects when supported.
Its separate, content-addressed terrain bakes download and cache only when
HighRes is requested. The standard scene remains resident for instant restoration,
and disabling HighRes releases upgraded scene geometry and decoded terrain arrays.
Standard mode is the default and retains its existing terrain and assets.

Staging compares existing immutable files before publishing. Identical terrain
with different gzip compression keeps the existing file, and an unexpected
immutable collision stops publication before the entry document changes.
