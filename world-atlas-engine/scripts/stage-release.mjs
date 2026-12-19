// Publish build files locally, retaining previous immutable release URLs.
// This deliberately never deletes a destination file or contacts a server.
import { cp, mkdir, readFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const target = resolve(process.argv[2] ?? "../world-atlas");
const html = await readFile("dist/index.html", "utf8");
const entry = html.match(/src="(atlas-[a-f0-9]{16})\/app\.js"/)?.[1];
if (!entry) throw Error("Build the atlas before staging.");
const { terrainVersions } = await import("../dist/atlas/terrain-versions.js");
await mkdir(target, { recursive: true });
for (const asset of ["maps", "vendor", "reference.webp"]) {
  await cp(join("dist", asset), join(target, asset), { recursive: true, force: true });
}
for (const dir of new Set([entry, ...Object.values(terrainVersions)])) {
  await cp(join("dist", dir), join(target, dir), { recursive: true, force: true });
}
// Switch the entry document only after all of its dependencies are installed.
const pending = join(target, ".index-" + randomUUID() + ".html");
await cp("dist/index.html", pending);
await rename(pending, join(target, "index.html"));
console.log("Staged", entry, "in", target);
