import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, waitFor } from './chromium.mjs';
import { installFixtures } from './fixtures.mjs';
import { serveBuild } from './static-server.mjs';
import { testInterface } from './interface.mjs';

const command = process.env.FFMPEG_BIN || 'ffmpeg';
const options = new Set(process.argv.slice(2));
const remote = process.env.TEST_SITE_URL;
const results = [];
let browser, local, isolated;
let failed = false;
async function check(name, action) {
  const start = Date.now();
  try {
    const details = await action();
    results.push({ name, status: 'pass', ms: Date.now() - start, details });
    console.log('PASS', name, details ?? '');
    return details;
  } catch (err) {
    results.push({ name, status: 'fail', message: err.message });
    console.error('FAIL', name, err.message);
    failed = true;
  }
}

function native(args, data) {
  // Normal local MP4/M4A files can place moov after a large mdat and require a seek.
  const directory = mkdtempSync(join(tmpdir(), 'audio-oracle-'));
  const input = join(directory, 'input');
  try {
    writeFileSync(input, data);
    return execFileSync(command, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args.map(x => x === 'pipe:0' ? input : x)], {
      maxBuffer: 16 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
  } finally { unlinkSync(input); rmdirSync(directory); }
}

const outputs = {
  mp3:  { codec: 'mp3',   ext: 'mp3',  head: b => b.subarray(0, 3).toString() === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224) },
  m4a:  { codec: 'aac',   ext: 'm4a',  head: b => b.subarray(4, 8).toString() === 'ftyp' && b.includes(Buffer.from('mp4a')) },
  aac:  { codec: 'aac',   ext: 'aac',  head: b => b[0] === 255 && (b[1] & 246) === 240 },
  alac: { codec: 'alac',  ext: 'm4a',  head: b => b.subarray(4, 8).toString() === 'ftyp' && b.includes(Buffer.from('alac')) },
  wav:  { codec: 'pcm_s16le', ext: 'wav', head: b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WAVE' },
  flac: { codec: 'flac', ext: 'flac',  head: b => b.subarray(0, 4).toString() === 'fLaC' },
  ogg:  { codec: 'vorbis',ext: 'ogg',  head: b => b.subarray(0, 4).toString() === 'OggS' && b.includes(Buffer.from('vorbis')) },
  opus: { codec: 'opus', ext: 'opus',  head: b => b.subarray(0, 4).toString() === 'OggS' && b.includes(Buffer.from('OpusHead')) },
  aiff: { codec: 'pcm_s16be', ext: 'aiff', head: b => b.subarray(0, 4).toString() === 'FORM' && /^AIF[F|C]$/.test(b.subarray(8, 12).toString()) },
  wma:  { codec: 'wmav2',ext: 'wma',   head: b => b.subarray(0, 16).toString('hex') === '3026b2758e66cf11a6d900aa0062ce6c' }
};

function rmsOfDecoded(data) {
  const raw = native(['-i', 'pipe:0', '-map', '0:a:0', '-af', 'pan=mono|c0=c0', '-ar', '48000', '-f', 'f32le', 'pipe:1'], data);
  assert.ok(raw.length >= 4096, 'decoded real PCM samples');
  let sum = 0;
  for (let i = 0; i < raw.length; i += 4) sum += raw.readFloatLE(i) ** 2;
  return { rms: Math.sqrt(sum / (raw.length / 4)), seconds: raw.length / 4 / 48000 };
}

async function setup(mode) {
  await browser.evaluate(installFixtures);
  return browser.evaluate(async requested => {
    const api = await import(new URL('./src/engine.js', location.href));
    const metrics = { load: 0, progress: 0 };
    const engine = new api.AudioEngine({ onLoad() { metrics.load++; }, onProgress() { metrics.progress++; } });
    Object.assign(audioQA, { api, metrics, engine, original: audioQA.wav() });
    const loaded = await engine.load(requested);
    return { mode: loaded.mode, isolated: crossOriginIsolated, formats: loaded.formats.map(x => typeof x === 'string' ? x : x.id) };
  }, mode);
}

async function roundTrip(id, definition) {
  const result = await browser.evaluate(async (id, extension) => {
    const { engine, original, base64 } = audioQA;
    const blob = await engine.convert(original, { format: id, bitrate: 128, sampleRate: 48000, channels: 2, volume: 1, duration: 1.5 });
    const file = new File([blob], 'encoded.' + extension);
    const info = await engine.probe(file);
    const decoded = await engine.convert(file, { format: 'wav', sampleRate: 48000, channels: 2, volume: 1, duration: 1.5 });
    return { info, output: await base64(blob), decoded: await base64(decoded) };
  }, id, definition.ext);
  const data = Buffer.from(result.output, 'base64');
  assert.ok(definition.head(data), 'container / stream signature for ' + id);
  assert.equal(result.info.codec, definition.codec);
  for (const [label, bytes] of [['encoded file', data], ['WASM decoded WAV', Buffer.from(result.decoded, 'base64')]]) {
    const { rms, seconds } = rmsOfDecoded(bytes);
    assert.ok(rms > 0.12 && rms < 0.21, label + ' RMS was ' + rms);
    assert.ok(seconds >= 1.35 && seconds <= 1.7, label + ' duration was ' + seconds);
  }
  return { bytes: data.length, codec: result.info.codec, container: result.info.container };
}

try {
  console.log(execFileSync(command, ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0]);
  browser = await launchBrowser();
  console.log('Browser', browser.version);
  if (!remote) local = await serveBuild();
  const base = remote ? new URL(remote.endsWith('/') ? remote : remote + '/').href : local.url;
  if (!remote && !options.has('--ui-only')) {
    await browser.navigate(new URL('engine-test.html', base).href);
    const first = await check('Single thread on static host without isolation', async () => {
      const state = await setup('high');
      assert.equal(state.isolated, false);
      assert.equal(state.mode, 'single');
      return state;
    });
    if (!first) throw new Error('Engine setup failed.');
    for (const [id, profile] of Object.entries(outputs)) {
      await check('Round trip through ' + id, async () => {
        assert.ok(first.formats.includes(id), id + ' not offered by this build');
        return roundTrip(id, profile);
      });
    }
    await check('Lossless outputs preserve every bit of 24-bit PCM', async () => {
      const samples = Buffer.alloc(144000);
      let sequence = 1;
      for (let offset = 0; offset < samples.length; offset += 3) {
        sequence = (Math.imul(sequence, 1664525) + 1013904223) >>> 0;
        samples.writeUIntLE(sequence & 0xffffff, offset, 3);
      }
      const header = Buffer.alloc(44);
      header.write('RIFF'); header.writeUInt32LE(36 + samples.length, 4); header.write('WAVEfmt ', 8);
      header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
      header.writeUInt32LE(48000, 24); header.writeUInt32LE(48000 * 6, 28); header.writeUInt16LE(6, 32);
      header.writeUInt16LE(24, 34); header.write('data', 36); header.writeUInt32LE(samples.length, 40);
      const file = Buffer.concat([header, samples]);
      for (const id of ['wav', 'aiff', 'flac', 'alac']) {
        const encoded = await browser.evaluate(async (data, id) => {
          const { engine, fileFromBase64, base64 } = audioQA;
          return base64(await engine.convert(fileFromBase64(data, 'original-24bit.wav'), { format: id }));
        }, file.toString('base64'), id);
        const decoded = native(['-i', 'pipe:0', '-c:a', 'pcm_s24le', '-f', 's24le', 'pipe:1'], Buffer.from(encoded, 'base64'));
        assert.ok(decoded.equals(samples), id + ' changed 24-bit samples');
      }
      return { formats: ['wav', 'aiff', 'flac', 'alac'], pcmBytesPerFile: samples.length };
    });
    if (options.has('--profiles')) {
      for (const id of Object.keys(outputs)) {
        await check('All offered rate, channel and bitrate combinations: ' + id, async () => {
          const matrix = await browser.evaluate(async id => {
            const { engine, wav, api } = audioQA;
            const source = wav('settings.wav', 0.25);
            const format = api.FORMATS.find(x => x.id === id);
            const rates = format.rates;
            const bits = format.bitrate ? format.bitrates : [0];
            const failures = [];
            let count = 0;
            for (const sampleRate of rates) for (const channels of [1, 2]) for (const bitrate of bits) {
              try {
                const output = await engine.convert(source, { format: id, sampleRate, channels, bitrate });
                const info = await engine.probe(new File([output], 'settings.' + format.ext));
                // Opus records the original clock in its header but decodes at 48 kHz.
                if (info.sampleRate !== (id === 'opus' ? 48000 : sampleRate) || channels !== info.channels) throw Error('probe returned ' + info.sampleRate + '/' + info.channels);
              } catch (err) { failures.push({ sampleRate, channels, bitrate, error: err.message }); }
              count++;
            }
            return { count, failures };
          }, id);
          assert.deepEqual(matrix.failures, []);
          return { cases: matrix.count };
        });
      }
    }
    await check('Trim, gain, sample rate, mono, and preview waveform', async () => {
      const result = await browser.evaluate(async () => {
        const { engine, original, base64 } = audioQA;
        const out = await engine.convert(original, { format: 'wav', start: 0.25, end: 0.75, volume: 0.5, sampleRate: 24000, channels: 1, duration: 1.5 });
        const info = await engine.probe(new File([out], 'clip.wav'));
        const preview = await engine.preview(original, { start: 0.25, seconds: 0.5 });
        return { info, value: await base64(out), previewSize: preview.blob.size, peaks: Array.from(preview.peaks), previewDuration: preview.duration };
      });
      assert.equal(result.info.channels, 1);
      assert.equal(result.info.sampleRate, 24000);
      const { rms, seconds } = rmsOfDecoded(Buffer.from(result.value, 'base64'));
      assert.ok(Math.abs(rms - 0.0884) < 0.006, 'half-volume RMS ' + rms);
      assert.ok(Math.abs(seconds - 0.5) < 0.005, 'trim duration ' + seconds);
      assert.ok(result.peaks.length > 0 && result.peaks.some(v => v > 0));
      assert.ok(result.previewSize > 44 && Math.abs(result.previewDuration - 0.5) < 0.06);
      return { rms, seconds, peaks: result.peaks.length };
    });
    await check('Preserve and strip a real title tag', async () => {
      const source = await browser.evaluate(async () => audioQA.base64(audioQA.original));
      const fixture = native(['-i', 'pipe:0', '-metadata', 'title=December test tone', '-c:a', 'flac', '-f', 'flac', 'pipe:1'], Buffer.from(source, 'base64'));
      const result = await browser.evaluate(async source => {
        const { fileFromBase64, engine, base64 } = audioQA;
        const file = fileFromBase64(source, 'tagged.flac');
        const convert = metadata => engine.convert(file, { format: 'flac', volume: 1, duration: 1.5, metadata }).then(base64);
        return [await convert(true), await convert(false)];
      }, fixture.toString('base64'));
      for (let i = 0; i < 2; i++) {
        const tags = native(['-i', 'pipe:0', '-f', 'ffmetadata', 'pipe:1'], Buffer.from(result[i], 'base64')).toString();
        assert.equal(/title=December test tone/i.test(tags), i === 0, tags);
      }
    });
    await check('Reject corrupt input and recover with WAV', async () => {
      const result = await browser.evaluate(async () => {
        const { engine, original } = audioQA;
        const bad = new File([Uint8Array.of(1, 2, 3, 4)], 'broken.m4a');
        let probeFailed = false, encodeFailed = false;
        try { await engine.probe(bad); } catch { probeFailed = true; }
        try { await engine.convert(bad, { format: 'mp3' }); } catch { encodeFailed = true; }
        return { probeFailed, encodeFailed, healthy: (await engine.probe(original)).codec };
      });
      assert.deepEqual(result, { probeFailed: true, encodeFailed: true, healthy: 'pcm_s16le' });
    });
    await check('Large PCM file, interrupt an encode, reload and convert', async () => {
      const result = await browser.evaluate(async () => {
        const { engine, wav, original } = audioQA;
        const large = wav('long recording.wav', 180);
        const info = await engine.probe(large);
        const clip = await engine.convert(large, { format: 'flac', start: 178.5, end: 179.5, duration: 180 });
        const data = await engine.probe(new File([clip], 'clip.flac'));
        const job = engine.convert(large, { format: 'mp3', bitrate: 320, duration: 180 }).then(() => false, () => true);
        const timer = setTimeout(() => engine.cancel(), 40);
        let cancelled;
        try { cancelled = await job; } finally { clearTimeout(timer); }
        const reload = await engine.load('low');
        const repaired = await engine.convert(original, { format: 'm4a', bitrate: 128, duration: 1.5 });
        const { codec } = await engine.probe(new File([repaired], 'recovered.m4a'));
        return { bytes: large.size, seconds: info.duration, clipped: data.duration, cancelled, recovered: codec, mode: reload.mode };
      });
      assert.equal(result.bytes, 34560044);
      assert.ok(Math.abs(result.seconds - 180) < 0.1 && Math.abs(result.clipped - 1) < 0.1);
      assert.equal(result.cancelled, true);
      assert.equal(result.recovered, 'aac');
      assert.equal(result.mode, 'single');
      return result;
    });
    await browser.evaluate(() => { audioQA.engine.dispose(); });
    await check('Retry after interrupted WASM download and report load/encode progress', async () => {
      local.setWasmAvailable(false);
      try {
        const failed = await browser.evaluate(async () => {
          try { await audioQA.engine.load('low'); return false; } catch (e) { return e.name === 'EngineLoadError'; }
        });
        assert.equal(failed, true);
      } finally { local.setWasmAvailable(true); }
      const result = await browser.evaluate(async () => {
        const { engine, original, metrics } = audioQA;
        metrics.load = 0; metrics.progress = 0;
        await engine.load('low');
        const output = await engine.convert(original, { format: 'flac' });
        const codec = (await engine.probe(new File([output], 'retry.flac'))).codec;
        engine.dispose();
        return { codec, loadEvents: metrics.load, progressEvents: metrics.progress };
      });
      assert.equal(result.codec, 'flac');
      assert.ok(result.loadEvents > 1 && result.progressEvents >= 1);
      return result;
    });
    isolated = await serveBuild(true);
    await browser.navigate(isolated.url + 'engine-test.html');
    await check('Prefer multithreaded WASM on an isolated static host', async () => {
      const state = await setup('high');
      assert.equal(state.isolated, true);
      assert.equal(state.mode, 'multi');
      const output = await roundTrip('m4a', outputs.m4a);
      await browser.evaluate(() => { audioQA.engine.dispose(); });
      return { mode: state.mode, ...output };
    });
  }
  if (!options.has('--engine-only')) {
    await testInterface({ browser, base, installFixtures, check, remote, waitFor, native, rmsOfDecoded });
  }
  await check('Audio operations issue only local read requests', () => {
    const origins = [new URL(base).origin, isolated && new URL(isolated.url).origin].filter(Boolean);
    const seen = browser.events.filter(x => x.method === 'Network.requestWillBeSent').map(e => e.params.request);
    const unexpected = seen.filter(x => /^https?:/.test(x.url) && ((!origins.includes(new URL(x.url).origin)) || !['GET', 'HEAD'].includes(x.method)));
    assert.deepEqual(unexpected.map(x => x.method + ' ' + x.url), []);
    return { requests: seen.length };
  });
} catch (err) { console.error(err); failed = true; }
finally {
  await browser?.close();
  await isolated?.close();
  await local?.close();
  if (process.env.QA_REPORT) await writeFile(process.env.QA_REPORT, JSON.stringify({ browser: browser?.version, results, succeeded: !failed }, null, 2));
  if (failed) process.exitCode = 1;
}
