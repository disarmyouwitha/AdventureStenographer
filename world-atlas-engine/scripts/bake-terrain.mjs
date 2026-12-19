import {register} from "node:module";
import {mkdir,writeFile,readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
register("../tests/three-loader.mjs",import.meta.url);
const T=await import("three");
const {buildRelief}=await import("../dist/atlas/engine/terrain.js");
const {encodeTerrainBake}=await import("../dist/atlas/engine/terrain-bake.js");
const {reliefs}=await import("../dist/atlas/world/relief-data.js");
const directory=new URL("../dist/atlas/bakes/",import.meta.url);await mkdir(directory,{recursive:true});
const versions = {};
for(const id of ["tanarius","anuta-archipelago"]){
 const root=new T.Group(),surface=new T.Group(),roofs=new T.Group(),tiles=[];root.add(surface,roofs);
 buildRelief({root,levelGroups:new Map([["surface",surface]]),roofs,camera:new T.PerspectiveCamera(),fogColor:"#142426",addTick:()=>{}},reliefs[id],{recordBake:t=>tiles.push(t)});
 const raw=encodeTerrainBake(tiles);
 // Keep the already-deployed URL if the terrain is byte-for-byte the same.
 const baseline = new URL("../dist/atlas-terrain-cache/bakes/"+id+".bin.gz",import.meta.url);
 let data, version;
 try {
   const existing=await readFile(baseline);
   if(gunzipSync(existing).equals(Buffer.from(raw))) {
     data=existing; version="atlas-terrain-cache";
   }
 } catch(error) { if(error.code!=="ENOENT") throw error; }
 data ??=gzipSync(raw,{level:6});
 version ??="atlas-"+createHash("sha256").update(raw).digest("hex").slice(0,16);
 await writeFile(new URL(id+".bin.gz",directory),data);
 versions[id] = version;
 const stable = new URL("../dist/"+version+"/bakes/",import.meta.url);
 await mkdir(stable,{recursive:true});await writeFile(new URL(id+".bin.gz",stable),data);
 console.log("Baked "+id+": "+tiles.length+" tiles, "+Math.round(data.length/1024)+" KiB");
}

await writeFile(new URL("../dist/atlas/terrain-versions.js",import.meta.url), "export const terrainVersions = " + JSON.stringify(versions) + ";\n");
