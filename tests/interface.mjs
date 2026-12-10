import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync, crc32 } from 'node:zlib';

function readZip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from('504b0506', 'hex'));
  assert.ok(end >= 0, 'ZIP end of central directory');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50, 'central file header');
    const length = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 46, offset + 46 + length).toString('utf8');
    const storedSize = buffer.readUInt32LE(offset + 20);
    const localOffset = buffer.readUInt32LE(offset + 42);
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, 'local file header');
    const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const compressed = buffer.subarray(start, start + storedSize);
    const method = buffer.readUInt16LE(offset + 10);
    assert.ok(method === 0 || method === 8);
    const file = method === 0 ? compressed : inflateRawSync(compressed);
    assert.equal(crc32(file), buffer.readUInt32LE(offset + 16), name + ' CRC-32');
    entries.push({ name, file });
    offset += 46 + length + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  return entries;
}

export async function testInterface({ browser, base, installFixtures, check, remote, waitFor, rmsOfDecoded }) {
  await browser.navigate(base);
  // The isolation worker may reload the page once after its first install.
  await waitFor(() => browser.evaluate(() => document.querySelector('#file-input') && document.readyState === 'complete'), 'converter');
  await browser.evaluate(async () => {
    if (navigator.serviceWorker && (await navigator.serviceWorker.getRegistrations()).length && !navigator.serviceWorker.controller) {
      await Promise.race([new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })), new Promise(resolve => setTimeout(resolve, 2500))]);
    }
  }).catch(err => { if (!/context|navigation/i.test(err.message)) throw err; });
  await waitFor(() => browser.evaluate(() => document.querySelector('#file-input') && document.readyState === 'complete'), 'controlled page');
  if (await browser.evaluate(() => Boolean(navigator.serviceWorker?.controller) && !crossOriginIsolated)) {
    await browser.send('Page.reload', { ignoreCache: false });
    await waitFor(() => browser.evaluate(() => crossOriginIsolated && document.readyState === 'complete'), 'next isolated navigation');
  }
  await browser.evaluate(installFixtures);
  const change = async (id, value) => browser.evaluate((id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, id, value);
  const click = id => browser.evaluate(id => document.getElementById(id).click(), id);
  const ready = id => waitFor(() => browser.evaluate(id => {
    const el = document.getElementById(id); return !!el && !el.disabled && el.getClientRects().length > 0;
  }, id), 'enabled ' + id, 120000);
  const downloadCount = count => waitFor(() => browser.evaluate(n => document.querySelectorAll('.file-row a[download]').length === n, count), count + ' completed file downloads', 120000);

  await check((remote ? 'Published Pages' : 'Project-path static site') + ' isolated engine and real M4A conversion', async () => {
    const header = await browser.evaluate(async () => {
      const { AudioEngine } = await import(new URL('./src/engine.js', location.href));
      const engine = new AudioEngine();
      try {
        const { mode } = await engine.load('high');
        const source = audioQA.wav();
        const out = await engine.convert(source, { format: 'm4a', bitrate: 128, duration: 1.5 });
        const info = await engine.probe(new File([out], 'published.m4a'));
        return { isolated: crossOriginIsolated, mode, codec: info.codec, control: Boolean(navigator.serviceWorker?.controller), bytes: out.size };
      } finally { engine.dispose(); }
    });
    assert.equal(header.isolated, true, JSON.stringify(header));
    assert.equal(header.mode, 'multi', JSON.stringify(header));
    assert.equal(header.codec, 'aac');
    assert.ok(header.bytes > 1000);
    return header;
  });
  await check('Batch UI converts files with colliding names and downloads a valid ZIP', async () => {
    await browser.evaluate(() => {
      const input = document.querySelector('#file-input');
      const fixture = audioQA.wav('shared recording.wav', 1);
      const unique = audioQA.wav('shared recording.wav', 2);
      const files = new DataTransfer();
      files.items.add(fixture); files.items.add(unique);
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await waitFor(() => browser.evaluate(() => document.querySelectorAll('.file-row').length === 2), 'both files in queue');
    await ready('format');
    await change('format', 'flac');
    await ready('convert');
    await click('convert');
    await downloadCount(2);
    const sources = await browser.evaluate(async () => Promise.all([...document.querySelectorAll('.file-row a[download]')].map(async link => {
      const blob = await (await fetch(link.href)).blob();
      return { name: link.download, bytes: await audioQA.base64(blob) };
    })));
    const times = [];
    for (const source of sources) {
      const data = Buffer.from(source.bytes, 'base64');
      assert.equal(data.subarray(0, 4).toString(), 'fLaC');
      times.push(rmsOfDecoded(data).seconds);
    }
    assert.deepEqual(times.sort((a, b) => a - b), [1, 2]);
    const dir = await mkdtemp(join(tmpdir(), 'audio-zip-test-'));
    try {
      await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
      await ready('download-zip');
      await click('download-zip');
      const archive = await waitFor(async () => (await readdir(dir)).find(name => name.toLowerCase().endsWith('.zip')), 'ZIP archive');
      const entries = readZip(await readFile(join(dir, archive)));
      assert.equal(entries.length, 2);
      assert.equal(new Set(entries.map(x => x.name.toLowerCase())).size, 2);
      assert.deepEqual(entries.map(x => rmsOfDecoded(x.file).seconds).sort((a, b) => a - b), [1, 2]);
      return { entries: entries.map(x => x.name), durations: times };
    } finally { await browser.send('Browser.setDownloadBehavior', { behavior: 'default' }); await rm(dir, { force: true, recursive: true }); }
  });
  await check('Mobile viewport, keyboard focus and long filename after drag-and-drop', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    const name = 'Field recording • Montréal – afternoon session — ' + 'alternate take '.repeat(9) + '01.wav';
    await browser.evaluate(name => {
      const files = new DataTransfer();
      files.items.add(audioQA.wav(name));
      const input = document.querySelector('#file-input');
      const target = document.querySelector('#drop-zone, #dropzone, [data-dropzone], .dropzone, .drop-zone') || input.parentElement;
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: files }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }));
    }, name);
    await waitFor(() => browser.evaluate(name => [...document.querySelectorAll('.file-name')].some(x => x.textContent.includes(name)), name), 'dropped file');
    const widths = [];
    for (const width of [320, 375, 768, 1280]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 812, deviceScaleFactor: 1, mobile: width < 768 });
      const geometry = await browser.evaluate(() => ({ content: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
      assert.ok(geometry.content <= geometry.viewport + 1, JSON.stringify({ width, ...geometry }));
      widths.push(width);
    }
    await browser.evaluate(() => document.activeElement.blur());
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.ok(await browser.evaluate(() => document.activeElement !== document.body));
    await browser.send('Emulation.clearDeviceMetricsOverride');
    return { widths, keyboard: 'Tab', nameLength: name.length };
  });
  await check('Per-file trim, source preview, queue validation and recovery', async () => {
    await ready('prepare-preview');
    await browser.evaluate(() => document.querySelector('.file-select').click());
    await change('trim-start', '0.2');
    await change('trim-end', '0.7');
    await change('volume', '50');
    await click('prepare-preview');
    await waitFor(() => browser.evaluate(() => {
      const player = document.getElementById('preview');
      return !player.hidden && player.readyState >= 2 && !document.getElementById('waveform').hidden;
    }), 'decoded audio preview and waveform');
    const duration = await browser.evaluate(() => document.getElementById('preview').duration);
    assert.ok(Math.abs(duration - 0.5) < 0.01);
    await browser.evaluate(() => document.querySelectorAll('.file-select')[1].click());
    const other = await browser.evaluate(() => ['trim-start', 'trim-end', 'volume'].map(id => document.getElementById(id).value));
    assert.deepEqual(other, ['0', '', '100']);
    await browser.evaluate(() => document.querySelector('.file-select').click());
    await change('trim-end', '8');
    await click('convert');
    await waitFor(() => browser.evaluate(() => document.querySelector('.file-row.has-error')?.textContent.includes('Trim')), 'out-of-range trim error');
    await ready('trim-end');
    await change('trim-end', '0.7');
    await click('convert');
    await downloadCount(3);
    const data = await browser.evaluate(async () => {
      const url = document.querySelector('.file-row a[download]').href;
      return audioQA.base64(await (await fetch(url)).blob());
    });
    const edited = rmsOfDecoded(Buffer.from(data, 'base64'));
    assert.ok(Math.abs(edited.seconds - 0.5) < 0.005 && Math.abs(edited.rms - 0.0884) < 0.006);
    return { previewSeconds: duration, output: edited };
  });
  await check('Queue handles a corrupt source, cancel button and subsequent conversion', async () => {
    await ready('clear-files');
    await click('clear-files');
    await browser.evaluate(() => {
      const files = new DataTransfer();
      files.items.add(new File([Uint8Array.of(1, 2, 3, 4)], 'broken.m4a'));
      files.items.add(audioQA.wav('long session.wav', 180));
      const input = document.querySelector('#file-input');
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ready('convert');
    assert.ok(await browser.evaluate(() => !!document.querySelector('.file-row.has-error')));
    await change('format', 'mp3');
    await click('convert');
    await ready('cancel');
    await click('cancel');
    await waitFor(() => browser.evaluate(() => /Canceled/i.test(document.getElementById('status').textContent)), 'canceled batch');
    await ready('convert');
    await browser.evaluate(() => document.querySelectorAll('.file-select')[1].click());
    await change('trim-end', '0.75');
    await click('convert');
    await downloadCount(1);
    const codec = await browser.evaluate(async () => {
      const data = await (await fetch(document.querySelector('.file-row a[download]').href)).blob();
      return { mime: data.type, size: data.size };
    });
    assert.ok(codec.size > 1000 && codec.mime === 'audio/mpeg');
    return codec;
  });
}
