import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { terrainVersions } from "../dist/atlas/terrain-versions.js";

test("source-only build stages a complete Ranna release and preserves old assets", async () => {
  const target = await mkdtemp(join(tmpdir(), "world-atlas-release-"));
  try {
    const old = join(target, "atlas-old-release");
    await mkdir(old);
    await writeFile(join(old, "app.js"), "previous release");
    await writeFile(join(target, "index.html"), "previous entry");
    execFileSync(process.execPath, ["scripts/stage-release.mjs", target]);
    const html = await readFile(join(target, "index.html"), "utf8");
    const entry = html.match(/src="(atlas-[a-f0-9]{16})\/app\.js"/)?.[1];
    assert.ok(entry);
    assert.ok((await stat(join(target, entry, "app.js"))).size > 0);
    for (const [id, version] of Object.entries(terrainVersions)) {
      assert.ok((await stat(join(target, version, "bakes", id + ".bin.gz"))).size > 0);
    }
    for (const name of ["three.module.js", "three.core.js", "OrbitControls.js", "LICENSE"]) {
      assert.ok((await stat(join(target, "vendor", name))).size > 0);
    }
    assert.ok((await stat(join(target, "maps", "tanarius.jpg"))).size > 0);
    assert.ok((await stat(join(target, "reference.webp"))).size > 0);
    assert.equal(await readFile(join(old, "app.js"), "utf8"), "previous release");
  } finally {
    await rm(target, { recursive: true, force: true });
  }
});
