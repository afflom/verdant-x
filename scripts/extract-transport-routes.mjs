// Extracts the transport routes VerdantUI's own bootstrap model declares (model/verdant-bootstrap.json
// in VerdantUI), as bundled into the oracle, into model/transport-routes.json. verdant-x holds no
// router address of its own: this file is regenerated with the oracle and never edited.
import { readFileSync, writeFileSync } from 'node:fs';
const oraclePath = new URL('../src/verdant/selfTest/verdantui-oracle.mjs', import.meta.url);
const src = readFileSync(oraclePath, 'utf8');
const banner = src.split('\n')[0];
const start = src.indexOf('transportRoutes: [');
if (start < 0) throw new Error('oracle has no transportRoutes');
let i = src.indexOf('[', start);
let depth = 0;
let end = i;
for (; end < src.length; end += 1) {
  if (src[end] === '[') depth += 1;
  else if (src[end] === ']' && --depth === 0) break;
}
const routes = new Function(`return ${src.slice(i, end + 1)};`)();
const out = {
  schema: 'verdant-x/transport-routes/1',
  generatedFrom: banner.replace(/^\/\/\s*/, '') + ' (model/verdant-bootstrap.json transportRoutes)',
  routes,
};
writeFileSync(new URL('../model/transport-routes.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`transport routes: ${routes.map((r) => r.id).join(', ')}`);
