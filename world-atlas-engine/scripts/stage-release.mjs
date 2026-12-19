// Stage only the generated release. Do not delete previous immutable assets.
import { cp, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
const html = await readFile("dist/index.html", "utf8");
const entry = html.match(/src="(atlas-[a-f0-9]{16})\/app\.js"/)?.[1];
if (!entry) throw Error("Build the atlas before staging.");
const {terrainVersions} = await import("../dist/atlas/terrain-versions.js");
for (const dir of new Set([entry,...Object.values(terrainVersions)])) {
  const source=join("dist",dir), target=join("../world-atlas",dir);
  // The legacy directory includes JS files used by old clients; preserve them.
  if(dir==="atlas-terrain-cache") await cp(join(source,"bakes"),join(target,"bakes"),{recursive:true,force:true});
  else await cp(source,target,{recursive:true,force:true});
}
await cp("dist/index.html","../world-atlas/index.html");
console.log("Staged",entry,"in ../world-atlas/; review before committing.");
