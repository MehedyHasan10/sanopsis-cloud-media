// Marks dist/esm as an ES module package so Node resolves the `import` condition correctly,
// and dist/cjs as CommonJS (explicit, in case a parent package.json ever sets "type").
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
for (const [dir, type] of [['esm', 'module'], ['cjs', 'commonjs']]) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ type }, null, 2) + '\n');
}
console.log('mark-esm: wrote dist/esm/package.json ({"type":"module"}) and dist/cjs/package.json ({"type":"commonjs"})');
