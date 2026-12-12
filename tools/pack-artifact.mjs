// After `vite build --mode artifact`: claude.ai artifacts can't serve .glb or
// .hdr, so re-encode them as base64 .txt files (decoded by src/assets.js).
import fs from 'fs';
import path from 'path';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
let n = 0;
for (const f of walk('dist')) {
  if (!/\.(glb|hdr)$/i.test(f)) continue;
  fs.writeFileSync(f + '.txt', fs.readFileSync(f).toString('base64'));
  fs.unlinkSync(f);
  n++;
}
console.log(`packed ${n} binary assets as base64 .txt`);
