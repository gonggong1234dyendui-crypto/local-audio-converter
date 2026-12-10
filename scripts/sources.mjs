import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const components = JSON.parse(await readFile(new URL('./source-lock.json', import.meta.url), 'utf8'));
const cache = fileURLToPath(new URL('../.cache/corresponding-source/', import.meta.url));
const sourceURL = (repo, ref) => 'https://codeload.github.com/' + repo + '/tar.gz/' + ref;
const filename = (name, ref) => name.toLowerCase() + '-' + ref.slice(0, 12) + '.tar.gz';

async function download(url) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) { last = error; }
  }
  throw new Error('Could not download ' + url + ': ' + last.message);
}

export async function prepareSources(dir, release) {
  await mkdir(dir, { recursive: true });
  const items = [];
  for (const [name, repo, ref, license] of components) {
    const link = release ? 'source/' + filename(name, ref) : sourceURL(repo, ref);
    items.push('<li><a href="' + link + '">' + name + '</a> — ' + license + '</li>');
  }
  const intro = release ? 'Source archives are available from this site.' :
    'This local build links to the upstream source archives. The release build ships the same archives on this site.';
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Open-source licenses · Audio Converter</title>
<style>body{font:1rem/1.55 system-ui,sans-serif;max-width:48rem;margin:3rem auto;padding:0 1.25rem}h1{line-height:1.12}li{margin:.5rem 0}a{color:inherit}</style>
<main><p><a href="../">Audio Converter</a></p><h1>Open-source licenses</h1>
<p>The original interface and application code use the <a href="../LICENSE">MIT License</a>.
ZIP creation uses <a href="fflate-MIT.txt">fflate under MIT</a>.</p>
<h2>FFmpeg WebAssembly</h2><p>The two unchanged FFmpeg 5.1.4 browser cores are published as
<code>@ffmpeg/core</code> and <code>@ffmpeg/core-mt</code> 0.12.10. They use the
<a href="GPL-2.0.txt">GNU General Public License version 2 or later</a>. The binaries include the codecs
and system libraries listed below. Copyright and permission notices remain in their source archives.</p>
<h2>Corresponding source</h2><p>${intro} The ffmpeg.wasm archive contains the build scripts, bindings and customized FFmpeg command-line tools.
With Docker Buildx and Make, run <code>make prd</code> and <code>make prd-mt</code> inside that source tree.
The pinned source list is included in the project repository.</p>
<ul>${items.join('\n')}</ul>${release ? '<p><a href="source/SHA256SUMS">Archive checksums</a> · <a href="NOTICES.txt">Dependency copyright and license texts</a></p>' : ''}
</main></html>`;
  await writeFile(path.join(dir, 'index.html'), page);
  if (!release) return;
  const target = path.join(dir, 'source');
  await mkdir(cache, { recursive: true });
  await mkdir(target, { recursive: true });
  const locks = JSON.parse(await readFile(new URL('./source-hashes.json', import.meta.url), 'utf8'));
  const checksums = [], notices = [];
  const pending = [...components];
  async function collect() {
    while (pending.length) {
      const [name, repo, ref, , files] = pending.shift();
      const file = filename(name, ref);
      const cached = path.join(cache, file);
      let bytes = await readFile(cached).catch(() => null);
      let digest = bytes && createHash('sha256').update(bytes).digest('hex');
      if (digest !== locks[name]) {
        bytes = await download(sourceURL(repo, ref));
        digest = createHash('sha256').update(bytes).digest('hex');
        if (digest !== locks[name]) throw new Error('Source integrity check failed for ' + name);
        await writeFile(cached, bytes);
      }
      await cp(cached, path.join(target, file));
      checksums.push(digest + '  ' + file);
      const notice = [];
      for (const licenseFile of files) {
        const text = await download('https://raw.githubusercontent.com/' + repo + '/' + ref + '/' + licenseFile);
        notice.push(name + ' / ' + licenseFile + '\n\n' + text.toString('utf8'));
      }
      notices.push(notice.join('\n\n'));
      console.log('Packaged source and notices for ' + name);
    }
  }
  await Promise.all(Array.from({ length: 4 }, collect));
  await writeFile(path.join(target, 'SHA256SUMS'), checksums.sort().join('\n') + '\n');
  await writeFile(path.join(dir, 'NOTICES.txt'), notices.sort().join('\n\n' + '='.repeat(72) + '\n\n'));
}
