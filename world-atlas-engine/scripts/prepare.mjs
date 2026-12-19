// Build from source and locked npm dependencies only; no previous deploy needed.
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
const out = "dist";
await mkdir(join(out, "vendor"), { recursive: true });
await cp("public", out, { recursive: true, force: true });
await cp("index.html", join(out, "index.html"));
for (const file of ["three.module.js", "three.core.js"]) {
  await cp(join("node_modules/three/build", file), join(out, "vendor", file));
}
await cp("node_modules/three/examples/jsm/controls/OrbitControls.js", join(out, "vendor", "OrbitControls.js"));
// HighRes uses the optional Three.js post-processing pipeline. Copy its
// locked runtime modules with their original relative import paths.
for (const [directory, modules] of Object.entries({
  postprocessing: ["EffectComposer", "RenderPass", "GTAOPass", "UnrealBloomPass", "OutputPass", "Pass", "ShaderPass", "MaskPass"],
  shaders: ["CopyShader", "GTAOShader", "PoissonDenoiseShader", "LuminosityHighPassShader", "OutputShader"],
  math: ["SimplexNoise"],
})) {
  const target = join(out, "vendor", "addons", directory);
  await mkdir(target, { recursive: true });
  for (const module of modules)
    await cp(join("node_modules/three/examples/jsm", directory, module + ".js"), join(target, module + ".js"));
}
await cp("node_modules/three/LICENSE", join(out, "vendor", "LICENSE"));
