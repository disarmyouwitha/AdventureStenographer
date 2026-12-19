// Publish build files locally, retaining previous immutable release URLs.
// This deliberately never deletes a destination file or contacts a server.
import { cp, copyFile, mkdir, readFile, readdir, rename } from "node:fs/promises";
import { constants } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";

const target = resolve(process.argv[2] ?? "../world-atlas");
const html = await readFile("dist/index.html", "utf8");
const entry = html.match(/src="(atlas-[a-f0-9]{16})\/app\.js"/)?.[1];
if (!entry) throw Error("Build the atlas before staging.");
const { terrainVersions, highResTerrainVersions } = await import("../dist/atlas/terrain-versions.js");
await mkdir(target, { recursive: true });
async function stageImmutable(source, destination) {
  await mkdir(destination, { recursive: true });
  for (const item of await readdir(source, { withFileTypes: true })) {
    const from = join(source, item.name), to = join(destination, item.name);
    if (item.isDirectory()) {
      await stageImmutable(from, to);
      continue;
    }
    let existing;
    try { existing = await readFile(to); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!existing) {
      await copyFile(from, to, constants.COPYFILE_EXCL);
      continue;
    }
    const incoming = await readFile(from);
    // Compression may differ across Node releases even when terrain bytes
    // match. Keep the existing immutable URL's original compressed payload.
    if (!existing.equals(incoming) &&
        !(item.name.endsWith(".bin.gz") && gunzipSync(existing).equals(gunzipSync(incoming))))
      throw Error("Immutable release collision: " + to);
  }
}
for (const dir of new Set([entry, ...Object.values(terrainVersions), ...Object.values(highResTerrainVersions)])) {
  await stageImmutable(join("dist", dir), join(target, dir));
}
for (const asset of ["maps", "vendor", "reference.webp"]) {
  await cp(join("dist", asset), join(target, asset), { recursive: true, force: true });
}
// Switch the entry document only after all of its dependencies are installed.
const pending = join(target, ".index-" + randomUUID() + ".html");
await cp("dist/index.html", pending);
await rename(pending, join(target, "index.html"));
console.log("Staged", entry, "in", target);
