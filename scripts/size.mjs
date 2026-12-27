import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const dir = 'dist/assets';
if (!existsSync(dir)) {
  console.error('size: dist/assets not found - run npm run build first.');
  process.exit(1);
}
let total = 0;
let entry = 0;
for (const f of readdirSync(dir).sort()) {
  if (!f.endsWith('.js')) continue;
  const gz = gzipSync(readFileSync(`${dir}/${f}`)).length;
  total += gz;
  if (f.startsWith('index-')) entry += gz;
  console.log(f, `${(gz / 1024).toFixed(2)} KB gz`);
}
console.log(`ENTRY ${(entry / 1024).toFixed(2)} KB gz (soft budget <= 200 KB gz; budgeted)`);
console.log('TOTAL incl. lazy/on-demand chunks', `${(total / 1024).toFixed(2)} KB gz`);
if (entry > 200 * 1024) console.warn('WARNING: entry over 200 KB gz (soft budget)');
else console.log('OK: entry is within the 200 KB gz soft budget (lazy chunks load on demand; the audio chunk is prefetched while boot shows).');
