# World Atlas engine (authoritative TypeScript)

This standalone browser application is the source of truth for the Atlas. **Edit
`src/` and `index.html`, never downloaded or compiled JavaScript.** Its public
static deployment lives in the adjacent `../world-atlas/` directory (Ranna).
The ChatGPT Site uses the same build and can be published independently. There
is no dependency on the Adventure Stenographer server or database.

## Build and test

Use Node.js 22+ and npm. From this directory:

```sh
npm ci
npm test
npm run build
```

The build copies the public map images and vendored Three.js from the adjacent
static directory, compiles strict TypeScript, precomputes terrain, and writes
a fingerprinted release to `dist/`. Serve `dist/` with any static HTTP server
(e.g. `python -m http.server 8080 --directory dist`). The full world is the
default route; all existing location hashes still work.

For a Ranna deployment, after tests succeed run `npm run stage:release` and
review/commit the changed static entry document and new immutable directories
in `../world-atlas/`. This command is local only; it never SSHs, deploys, or
modifies anything outside the Atlas. On Ranna, pull the reviewed revision
using the existing deployment process. Older releases remain available for
clients that already opened them. In a Sites checkout the public asset inputs
are retained under `dist/`; build and publish the resulting static directory.

## Engine layout

- `src/engine/`: rendering, cameras, scene lifecycle, portals, floors,
  geographic transforms, terrain, and asset construction.
- `src/world/`: registered locations, map geometry, political overlays,
  shared regional landmarks, and scene builders.
- `src/app.ts`: navigation, browser controls, URL routes, reference panel.
- `tests/`: geometry, scene composition, map integrity, geographic transforms,
  and cinematic behavior. `scripts/`: deterministic terrain and release build.

The GM's approximate global geography places Anuta southwest of Tanarius.
Visual placements are not surveyed coordinates. Interiors and underground
scenes retain independent local coordinate systems.

The world initially paints a lightweight overview, then swaps in detailed
regional terrain without resetting the camera. Bakes have independent stable
URLs and are cached in browser Cache Storage. The migrated release intentionally
retains the existing `atlas-terrain-cache/bakes/` URLs when the decompressed
terrain is identical; changed terrain gets a content-addressed URL. Viewer-only
changes do not need to invalidate terrain URLs.
