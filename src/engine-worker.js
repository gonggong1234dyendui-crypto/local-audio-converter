import { FORMATS } from './formats.js';

let core;
let available = [];
let onLog = () => {};
const input = '/in/audio';
const inputFlags = ['-protocol_whitelist', 'file', '-format_whitelist',
  'aac,aiff,ape,asf,au,caf,flac,matroska,webm,mov,mp3,ogg,wav,wv,ac3,eac3,amr'];

function run(method, args, { collect, progress } = {}) {
  const errors = [];
  onLog = ({ message, type }) => {
    collect?.(message, type);
    if (type !== 'stderr') return;
    errors.push(message);
    if (errors.length > 4) errors.shift();
  };
  core.setProgress(progress ?? (() => {}));
  try {
    // The upstream 0.12.10 JS ffprobe() wrapper drops the C return value.
    // _ffprobe returns the actual exit status, including malformed-input failures.
    const probeArgs = method === 'ffprobe' ? [...core.DEFAULT_ARGS_FFPROBE, ...args] : null;
    const status = probeArgs ? core._ffprobe(probeArgs.length, core.stringsToPtr(probeArgs)) : core.exec(...args);
    if (status !== 0) throw new Error(errors.join(' ').slice(-400) || 'The audio could not be decoded.');
  } finally {
    core.reset();
    core.setProgress(() => {});
    onLog = () => {};
  }
}

async function load(mode) {
  const directory = new URL('../runtime/' + mode + '/', import.meta.url);
  const js = new URL('ffmpeg-core.js', directory);
  const wasm = new URL('ffmpeg-core.wasm', directory);
  const pthread = new URL('ffmpeg-core.worker.js', directory);
  const report = (progress, phase) => self.postMessage({ event: 'load', value: { progress, phase, mode } });
  report(0, 'Downloading engine');
  const [{ default: factory }, response] = await Promise.all([import(js.href), fetch(wasm)]);
  if (!response.ok) throw new Error('Engine download returned HTTP ' + response.status + '.');
  const size = Number(response.headers.get('content-length')) || 32000000;
  let bytes;
  if (response.body && typeof TransformStream === 'function') {
    let received = 0, last = -1;
    const metered = new TransformStream({ transform(chunk, controller) {
      received += chunk.length;
      const percent = Math.min(89, Math.floor(90 * received / size));
      if (percent !== last) report(percent / 100, 'Downloading engine');
      last = percent;
      controller.enqueue(chunk);
    } });
    bytes = await new Response(response.body.pipeThrough(metered)).arrayBuffer();
  } else bytes = await response.arrayBuffer();
  report(0.9, 'Starting engine');
  core = await factory({
    wasmBinary: new Uint8Array(bytes),
    mainScriptUrlOrBlob: js.href + '#' + btoa(JSON.stringify({ wasmURL: wasm.href, workerURL: pthread.href }))
  });
  core.setLogger(entry => onLog(entry));
  core.FS.mkdir('/in');
  const encoders = new Set(), muxers = new Set();
  run('exec', ['-hide_banner', '-encoders'], { collect(line) {
    const name = /^\s*A\S{5}\s+(\S+)/.exec(line)?.[1];
    if (name) encoders.add(name);
  } });
  run('exec', ['-hide_banner', '-muxers'], { collect(line) {
    const names = /^\s*E\s+(\S+)/.exec(line)?.[1];
    if (names) names.split(',').forEach(name => muxers.add(name));
  } });
  available = FORMATS.filter(f => encoders.has(f.codec) && muxers.has(f.muxer));
  if (!available.length) throw new Error('No supported audio encoders were found in this build.');
  report(1, 'Ready');
  return { mode, formats: available };
}

function inspect() {
  const lines = [];
  const entries = 'stream=codec_name,sample_rate,channels,duration,bit_rate,sample_fmt,bits_per_sample,bits_per_raw_sample:stream_tags:format=format_name,duration,bit_rate:format_tags';
  run('ffprobe', ['-v', 'error', ...inputFlags, '-select_streams', 'a:0', '-show_entries', entries, '-of', 'json', input],
    { collect(line, type) { if (type === 'stdout') lines.push(line); } });
  const { streams, format } = JSON.parse(lines.join('\n'));
  const stream = streams?.[0];
  if (!stream?.codec_name || !Number(stream.channels)) throw new Error('No readable audio track was found.');
  return {
    duration: Number(stream.duration) || Number(format?.duration) || 0,
    codec: stream.codec_name, container: format?.format_name ?? '',
    sampleRate: Number(stream.sample_rate) || 0, channels: Number(stream.channels),
    bitrate: Number(stream.bit_rate) || Number(format?.bit_rate) || 0,
    sampleFormat: stream.sample_fmt, bitDepth: Number(stream.bits_per_raw_sample) || Number(stream.bits_per_sample) || 0,
    metadata: { ...stream.tags, ...format?.tags }
  };
}

function outputCodec(format, info) {
  if (format.id !== 'wav' && format.id !== 'aiff') return format.codec;
  const endian = format.id === 'wav' ? 'le' : 'be';
  const sample = info.sampleFormat?.replace('p', '');
  const bits = info.bitDepth;
  if (sample === 'flt' || sample === 'dbl') return 'pcm_' + (sample === 'flt' ? 'f32' : 'f64') + endian;
  if (bits > 16 || sample === 's32') return 'pcm_s' + (bits > 0 && bits <= 24 ? '24' : '32') + endian;
  return format.codec;
}

function valueInRange(value, min, max, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error('Invalid ' + label + '.');
  return n;
}

function convert(options) {
  const info = inspect();
  const format = available.find(f => f.id === options.format);
  if (!format) throw new Error('This output format is unavailable.');
  const start = valueInRange(options.start ?? 0, 0, info.duration || Infinity, 'start time');
  const end = options.end == null || options.end === '' ? info.duration :
    valueInRange(options.end, 0, info.duration ? info.duration + 0.05 : Infinity, 'end time');
  if (end && end <= start) throw new Error('The end time must come after the start time.');
  const volume = valueInRange(options.volume ?? 1, 0, 16, 'volume');
  const channels = Number(options.channels) || 0;
  if (![0, 1, 2].includes(channels)) throw new Error('Choose source, mono or stereo channels.');
  const args = ['-hide_banner', '-v', 'error', '-xerror', ...inputFlags];
  if (start) args.push('-ss', String(start));
  args.push('-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn');
  if (options.end != null && options.end !== '') args.push('-t', String(end - start));
  args.push('-map_chapters', '-1', '-map_metadata', options.metadata ? '0' : '-1');
  if (!options.metadata) args.push('-map_metadata:s:a', '-1');
  else {
    // Vorbis/Opus keep text on the stream. MP4/FLAC commonly expect it on
    // the container. Carry descriptive tags across that boundary explicitly.
    const descriptive = /^(title|artist|album|album_artist|albumartist|composer|comment|description|genre|date|year|track|tracknumber|disc|discnumber|copyright|publisher|isrc|lyrics)$/i;
    for (const [key, value] of Object.entries(info.metadata)) {
      if (descriptive.test(key)) args.push('-metadata', key + '=' + value);
    }
  }
  if (volume !== 1) args.push('-af', 'volume=' + volume);
  args.push('-c:a', outputCodec(format, info), '-threads', format.id === 'opus' ? '1' : '2');
  // High-complexity libopus exceeds the pinned core's small C stack at 48 kHz.
  if (format.id === 'opus') args.push('-compression_level', '0', '-frame_duration', '5');
  if (format.id === 'alac') {
    const highPrecision = info.bitDepth > 16 || /^(s32|flt|dbl)/.test(info.sampleFormat);
    args.push('-sample_fmt', highPrecision ? 's32p' : 's16p');
  }
  // Write the M4A header first for progressive playback and non-seekable decoders.
  if (format.muxer === 'ipod') args.push('-movflags', '+faststart');
  if (format.bitrate) {
    const bitrate = Number(options.bitrate) || format.defaultBitrate;
    if (!format.bitrates.includes(bitrate)) throw new Error('Unsupported bitrate for this encoder.');
    args.push('-b:a', bitrate + 'k');
  }
  let rate = Number(options.sampleRate) || 0;
  if (rate && !format.rates.includes(rate)) throw new Error('Unsupported sample rate for this encoder.');
  if (!rate && !format.lossless && info.sampleRate) {
    rate = format.rates.reduce((a, b) => Math.abs(b - info.sampleRate) < Math.abs(a - info.sampleRate) ? b : a);
  }
  if (rate) args.push('-ar', String(rate));
  if (channels || (info.channels > 2 && ['mp3', 'wma'].includes(format.id))) args.push('-ac', String(channels || 2));
  args.push('-f', format.muxer, '/output');
  const targetSeconds = (end || Number(options.duration)) - start;
  let last = -1;
  run('exec', args, { progress({ time, progress }) {
    const fraction = Math.min(.99, Math.max(0, targetSeconds > 0 ? time / 1000000 / targetSeconds : progress));
    if (Number.isFinite(fraction) && Math.floor(fraction * 100) > last) {
      last = Math.floor(fraction * 100);
      self.postMessage({ event: 'progress', value: fraction });
    }
  } });
  const data = core.FS.readFile('/output');
  if (!data.length) throw new Error('The encoder generated an empty file.');
  return { buffer: data.buffer, mime: format.mime };
}

function preview(options) {
  const start = valueInRange(options.start ?? 0, 0, Infinity, 'preview start');
  const seconds = valueInRange(options.seconds ?? 30, 0.01, 60, 'preview length');
  // Decode one short, mono window. A fixed-size PCM buffer serves both painting and playback.
  const rate = 22050;
  run('exec', ['-hide_banner', '-v', 'error', ...inputFlags, '-ss', String(start), '-i', input,
    '-t', String(seconds), '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-c:a', 'pcm_s16le', '-f', 's16le', '/output']);
  const pcm = core.FS.readFile('/output');
  if (!pcm.byteLength) throw new Error('This part of the file has no previewable audio.');
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2);
  const peaks = Array.from({ length: Math.min(256, samples.length) }, (_, i) => {
    const begin = Math.floor(i * samples.length / Math.min(256, samples.length));
    const end = Math.floor((i + 1) * samples.length / Math.min(256, samples.length));
    let peak = 0;
    for (let j = begin; j < end; j++) peak = Math.max(peak, Math.abs(samples[j]));
    return peak / 32768;
  });
  const audio = new Uint8Array(44 + pcm.length), header = new DataView(audio.buffer);
  const tag = (at, s) => audio.set(new TextEncoder().encode(s), at);
  tag(0, 'RIFF'); header.setUint32(4, audio.length - 8, true); tag(8, 'WAVEfmt ');
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, rate, true); header.setUint32(28, 2 * rate, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  tag(36, 'data'); header.setUint32(40, pcm.length, true); audio.set(pcm, 44);
  return { buffer: audio.buffer, mime: 'audio/wav', peaks, duration: samples.length / rate };
}

self.onmessage = async ({ data: { id, action, file, options } }) => {
  try {
    let result;
    if (action === 'load') result = await load(options.mode);
    else {
      core.FS.mount(core.FS.filesystems.WORKERFS, { blobs: [{ name: 'audio', data: file }] }, '/in');
      try {
        if (action === 'probe') result = inspect();
        else if (action === 'convert') result = convert(options);
        else if (action === 'preview') result = preview(options);
        else throw new Error('Unknown engine operation.');
      } finally {
        core.FS.unmount('/in');
        if (core.FS.analyzePath('/output').exists) core.FS.unlink('/output');
      }
    }
    self.postMessage({ id, result }, result.buffer ? [result.buffer] : []);
  } catch (error) {
    self.postMessage({ id, error: error.message || 'The audio engine could not finish this operation.' });
  }
};
