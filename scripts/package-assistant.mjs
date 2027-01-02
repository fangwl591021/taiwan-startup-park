import {readFile,writeFile,copyFile} from 'node:fs/promises';
import {crc32} from 'node:zlib';

// A stored ZIP with a fixed file list. Never include local settings or tests.
const vendor=['pdf.min.mjs','pdf.worker.min.mjs','pdf.renderer.min.mjs','PDFJS-LICENSE.txt'];
for(const name of vendor)await copyFile('node_modules/pdfjs-dist/'+(name.endsWith('.txt')?'LICENSE':'build/'+name),'extension/'+name);
const files=[...vendor,'daily.js','daily.css','overview.js','overview.css','signals.js','clients.js','media.js','manifest.json','worker.js','official-profile.js','bridge.js','panel.html','panel.js','lookup.js','reference.json','panel.css','chat-demo.html','chat-demo.js'];
const local=[],directory=[];
let offset=0;
for(const file of files){
 const name=Buffer.from(file),data=await readFile('extension/'+file);
 const h=Buffer.alloc(30);
 h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(33,12);
 h.writeUInt32LE(crc32(data),14);h.writeUInt32LE(data.length,18);
 h.writeUInt32LE(data.length,22);h.writeUInt16LE(name.length,26);
 const d=Buffer.alloc(46);
 d.writeUInt32LE(0x02014b50);d.writeUInt16LE(20,4);h.copy(d,6,4);d.writeUInt32LE(offset,42);
 local.push(h,name,data);directory.push(d,name);offset+=h.length+name.length+data.length;
}
const end=Buffer.alloc(22),central=Buffer.concat(directory);
end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
await writeFile('dist/public/tsp-assistant.zip',Buffer.concat([...local,central,end]));
