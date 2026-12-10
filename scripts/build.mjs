import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareSources } from './sources.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const source = (...names) => path.join(root, ...names);
const output = (...names) => path.join(dist, ...names);
await mkdir(dist, { recursive: true });
await cp(source('public'), dist, { recursive: true });
await cp(source('src'), output('src'), { recursive: true });
for (const file of ['index.html', 'LICENSE', 'README.md', 'ARCHITECTURE.md', 'PRIVACY.md', 'TESTING.md', 'THIRD_PARTY.md']) {
  if (await stat(source(file)).catch(() => false)) await cp(source(file), output(file), { recursive: true });
}
for (const [name, mode] of [['core', 'single'], ['core-mt', 'multi']]) {
  await cp(source('node_modules', '@ffmpeg', name, 'dist/esm'), output('runtime', mode), { recursive: true });
}
await cp(source('node_modules/fflate/esm/browser.js'), output('runtime/fflate.js'));
await mkdir(output('licenses'), { recursive: true });
await cp(source('node_modules/fflate/LICENSE'), output('licenses/fflate-MIT.txt'));
const files = await readdir(dist, { recursive: true, withFileTypes: true });
const shell = files.filter(f => f.isFile())
  .map(f => path.relative(dist, path.join(f.parentPath, f.name)).split(path.sep).join('/'))
  .filter(f => /\.(html|js|css|svg|woff2?|png|ico|webmanifest)$/.test(f) && f !== 'coi-sw.js' &&
    !f.startsWith('licenses/') && !f.startsWith('runtime/single/') && !f.startsWith('runtime/multi/')).sort();
const hash = createHash('sha256').update(await readFile(source('package-lock.json')));
for (const name of shell) hash.update(name).update(await readFile(output(name)));
let sw = await readFile(source('public/coi-sw.js'), 'utf8');
hash.update(sw);
sw = sw.replace('__APP_HASH__', hash.digest('hex').slice(0, 16)).replace('__SHELL_URLS__', JSON.stringify(shell));
await writeFile(output('coi-sw.js'), sw);
await writeFile(output('.nojekyll'), '');
await prepareSources(output('licenses'), process.argv.includes('--release'));
console.log('Built static site in dist/ with both browser-local FFmpeg engines.');
