import { cp, mkdir, access } from "node:fs/promises";
import { join } from "node:path";
const out = "dist";
await mkdir(out, { recursive: true });
await cp("index.html", join(out, "index.html"));
for (const asset of ["maps", "vendor", "reference.webp", "atlas-terrain-cache/bakes"]) {
  try { await access(join("../world-atlas", asset)); }
  catch {
    // The Sites checkout retains the public assets in dist.
    if (asset === "atlas-terrain-cache/bakes") continue;
    await access(join(out, asset));
    continue;
  }
  await cp(join("../world-atlas", asset), join(out, asset), { recursive: true, force: true });
}
