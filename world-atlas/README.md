# World Atlas

Generated static build of the interactive [World Atlas](https://hotochito-drydocks.spicycrumb4096.chatgpt.site/).

Ranna serves this directory at https://ranna.ink/world-atlas/. The files include the published JavaScript modules, bundled Three.js, and map references. The default is a continuous world scene. The GM places Anuta far southwest of Tanarius (Hawaii relative to California); placement and scale are illustrative. The Browse world atlas dialog provides the searchable location directory.

The authoritative TypeScript project is [world-atlas-engine](../world-atlas-engine/README.md). Do not edit generated JavaScript. Run its tests and build, then use its stage:release command to stage reviewed static output here. Preserve the relative paths and hashed module directory. Verify the World view, deep links, and reference maps.

Publish changed assets in a new `atlas-<release>` directory or with a new filename inside the existing directory. Keep unchanged terrain URLs when only the viewer code changes, so existing browser caches can still be used. Ranna serves versioned directories with `Cache-Control: public, max-age=31536000, immutable` and the entry document with `Cache-Control: no-cache`. Terrain downloads additionally use the browser Cache Storage API, with versioned URLs and replacement of obsolete region files. Browsers may remove stored data under storage pressure or when the user clears site data.

In the Ranna Nginx `/world-atlas/` location, configure the cache policy as follows, preserving existing security headers:

```nginx
set $atlas_cache_control "no-cache";
if ($uri ~ "^/world-atlas/atlas-[a-zA-Z0-9-]+/") {
    set $atlas_cache_control "public, max-age=31536000, immutable";
}
add_header Cache-Control $atlas_cache_control;
```
