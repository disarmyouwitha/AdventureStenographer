// All browser modules in a release must come from the same immutable URL prefix.
// Keep dist/atlas for unit tests; publish an identical fingerprinted module tree.
import { createHash } from "node:crypto";
import { cp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function files(dir, prefix = "") {
  const entries = await readdir(dir, { withFileTypes: true });
  const result = [];
  for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
    const path = join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await files(join(dir, entry.name), path));
    else result.push(path);
  }
  return result;
}
const hash = createHash("sha256");
for (const path of await files("dist/atlas")) {
  if (path.endsWith(".map") || path.startsWith("bakes/")) continue;
  hash.update(path).update("\0").update(await readFile(join("dist/atlas", path))).update("\0");
}
const {terrainVersions, highResTerrainVersions} = await import("../dist/atlas/terrain-versions.js");
const terrainReleases = new Set([...Object.values(terrainVersions), ...Object.values(highResTerrainVersions)]);
const revision = "atlas-" + hash.digest("hex").slice(0, 16);
for (const entry of await readdir("dist")) {
  if (/^atlas-[a-f0-9]{16}$/.test(entry) && entry !== revision && !terrainReleases.has(entry))
    await rm(join("dist", entry), { recursive: true, force: true });
}
await cp("dist/atlas", join("dist", revision), { recursive: true, force: true, filter: source => !source.endsWith("/bakes") && !source.endsWith(".map") });
for (const path of await files(join("dist", revision))) {
  if (!path.endsWith(".js")) continue;
  const dest = join("dist", revision, path);
  const code = await readFile(dest,"utf8");
  await writeFile(dest, code.replace(/\n?\/\/# sourceMappingURL=.*$/m, ""));
}
const html = await readFile("dist/index.html", "utf8");
const updated = html.replace(/src="atlas(?:-[a-f0-9]{16})?\/app\.js"/, 'src="' + revision + '/app.js"');
if (!updated.includes('src="' + revision + '/app.js"')) throw new Error("Missing atlas module entrypoint");
await writeFile("dist/index.html", updated);
console.log("Browser module revision: " + revision);
