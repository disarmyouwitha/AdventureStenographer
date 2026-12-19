import {register} from "node:module";
import {mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
register("../tests/three-loader.mjs",import.meta.url);
const T=await import("three");
const {buildRelief}=await import("../dist/atlas/engine/terrain.js");
const {encodeTerrainBake}=await import("../dist/atlas/engine/terrain-bake.js");
const {reliefs}=await import("../dist/atlas/world/relief-data.js");
const directory=new URL("../dist/atlas/bakes/",import.meta.url);await mkdir(directory,{recursive:true});
const versions = {};
const highResVersions = {};
for(const highRes of [false,true]) for(const id of ["tanarius","anuta-archipelago"]){
 const filename = (highRes ? "highres-" : "") + id + ".bin.gz";
 const root=new T.Group(),surface=new T.Group(),roofs=new T.Group(),tiles=[];root.add(surface,roofs);
 buildRelief({root,levelGroups:new Map([["surface",surface]]),roofs,camera:new T.PerspectiveCamera(),fogColor:"#142426",addTick:()=>{},highRes},reliefs[id],{recordBake:t=>tiles.push(t),bakeOnly:true});
 const raw=encodeTerrainBake(tiles);
 // The original deployed data is verified by its uncompressed content hash.
 // Reuse that URL only for an exact match; new data receives its own URL.
 const hash=createHash("sha256").update(raw).digest("hex");
 const baselineHashes={
   tanarius:"09fec1912641f02a56cdecc51b9798e8ad815b28ada36528f6f3e2c20401b292",
   "anuta-archipelago":"c99c8f537bc1774feecab7bdf42c4e575114660f3bf7be99b6aab3708ef78ec6",
 };
 const version=!highRes&&hash===baselineHashes[id]?"atlas-terrain-cache":"atlas-"+hash.slice(0,16);
 const data=gzipSync(raw,{level:6});
 await writeFile(new URL(filename,directory),data);
 (highRes ? highResVersions : versions)[id] = version;
 const stable = new URL("../dist/"+version+"/bakes/",import.meta.url);
 await mkdir(stable,{recursive:true});await writeFile(new URL(filename,stable),data);
 console.log("Baked "+filename+": "+tiles.length+" tiles, "+Math.round(data.length/1024)+" KiB");
}

await writeFile(new URL("../dist/atlas/terrain-versions.js",import.meta.url), "export const terrainVersions = " + JSON.stringify(versions) + ";\nexport const highResTerrainVersions = " + JSON.stringify(highResVersions) + ";\n");
