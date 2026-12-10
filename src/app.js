import { AudioEngine, FORMATS, createZip, prepareIsolation } from './engine.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'file-input', 'dropzone', 'add-files', 'queue', 'queue-count', 'clear-files',
  'editor', 'editor-name', 'file-info', 'preview', 'waveform', 'trim-start',
  'trim-end', 'volume', 'volume-value', 'prepare-preview', 'preview-note',
  'format', 'bitrate', 'sample-rate', 'channels', 'metadata', 'mode',
  'convert', 'cancel', 'download-zip', 'progress', 'status', 'engine-status',
  'engine-progress', 'retry-engine', 'theme'
].map(id => [id, byId(id)]));

const rows = [];
let selected = null;
let active = null;
let formats = FORMATS;
let engineFailed = false;
let previewData = null;
let zipLink = null;
let currentMode = null;

function say(message) { ui.status.textContent = message; }
function size(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
}
function time(seconds, showFraction = false) {
  if (!Number.isFinite(seconds)) return 'Unknown';
  const centiseconds = Math.round(seconds * 100);
  const whole = Math.floor(centiseconds / 100);
  const decimal = showFraction && centiseconds % 100 ? '.' + String(centiseconds % 100).padStart(2, '0') : '';
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0') + decimal;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, action, className) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function options(select, entries, preferred) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
  if (entries.some(([value]) => String(value) === String(preferred))) select.value = preferred;
}
function outputFormat() { return formats.find(format => format.id === ui.format.value); }
function selectFormats(available) {
  const previous = ui.format.value || 'mp3';
  formats = available;
  options(ui.format, formats.map(f => [f.id, f.label]), previous);
  setEncodingControls();
}
function setEncodingControls() {
  const format = outputFormat();
  if (!format) return;
  const rate = ui['sample-rate'];
  options(rate, [['0', 'Automatic'], ...format.rates.map(n => [n, (n / 1000) + ' kHz'])], rate.value);
  const old = Number(ui.bitrate.value);
  options(ui.bitrate, format.bitrate ? format.bitrates.map(n => [n, n + ' kbps']) : [['', 'Lossless']], format.bitrates.includes(old) ? old : format.defaultBitrate);
  ui.bitrate.disabled = !format.bitrate || !!active;
}

const engine = new AudioEngine({
  onLoad(event) {
    if (!active) return;
    const stage = event.phase || 'Loading engine';
    const percent = Math.round(100 * event.progress);
    ui['engine-status'].textContent = Number.isFinite(percent) ? stage + ' · ' + percent + '%' : stage;
    ui['engine-progress'].hidden = false;
    if (Number.isFinite(event.progress)) ui['engine-progress'].value = Math.round(100 * event.progress);
    else ui['engine-progress'].removeAttribute('value');
  },
  onProgress(fraction) {
    if (active?.type !== 'convert' || !active.encoding || active.canceled) return;
    const value = Math.min(0.99, Math.max(0, fraction));
    if (!Number.isFinite(value)) return;
    ui.progress.value = Math.round(100 * (active.index + value) / active.total);
    const row = active.row;
    if (row) row.stateNode.textContent = 'Converting · ' + Math.round(value * 100) + '%';
  }
});
function check(task) {
  if (active !== task || task.canceled) throw new DOMException('Operation canceled.', 'AbortError');
}
async function loadEngine(task) {
  const loaded = await engine.load(ui.mode.value);
  check(task);
  engineFailed = false;
  currentMode = loaded.mode;
  ui['engine-status'].textContent = loaded.mode === 'multi' ? 'Multithreaded engine ready' : 'Single-thread engine ready';
  ui['engine-progress'].hidden = true;
  if (formats.map(f => f.id).join() !== loaded.formats.map(f => f.id).join()) selectFormats(loaded.formats);
  if (!formats.length) throw new Error('No audio encoders are available in this engine.');
}
function begin(type) {
  if (active) return null;
  active = {type, canceled:false, total:1, index:0};
  updateControls();
  return active;
}
function finish(task) {
  if (active !== task) return;
  active = null;
  ui['engine-progress'].hidden = true;
  updateControls();
}
function failure(error, task) {
  if (task.canceled || error?.name === 'AbortError') {
    say('Canceled. Completed downloads are still available.');
  } else if (error?.name === 'EngineLoadError' || !currentMode && !engine.mode) {
    engineFailed = true;
    ui['engine-status'].textContent = 'Engine unavailable';
    say('The local engine could not start. Check the site connection and choose Retry engine. ' + (error?.message || ''));
  } else {
    say(error?.message || 'The operation could not be completed.');
  }
}
function cancel() {
  if (!active || active.canceled || active.type === 'zip') return;
  active.canceled = true;
  engine.cancel();
  currentMode = null;
  ui['engine-status'].textContent = 'Engine on standby';
  ui.cancel.disabled = true;
  say('Canceling…');
}
function setActionLabel(control, label) {
  (control.querySelector('[data-label]') || control).textContent = label;
}
function updateControls() {
  const busy = !!active;
  const done = rows.filter(r => r.result).length;
  const pending = rows.filter(r => !r.result && !r.invalid).length;
  ui['queue-count'].textContent = rows.length + (rows.length === 1 ? ' file' : ' files');
  ui['clear-files'].hidden = !rows.length;
  ui['clear-files'].disabled = busy || !rows.length;
  ui['add-files'].disabled = busy;
  ui['file-input'].disabled = busy;
  ui.convert.disabled = busy || !pending || !formats.length;
  setActionLabel(ui.convert, pending > 1 ? 'Convert ' + pending + ' files' : 'Convert ' + (rows.length ? 'file' : 'files'));
  ui.cancel.hidden = !busy || active.type === 'zip';
  ui.cancel.disabled = !!active?.canceled;
  ui['download-zip'].hidden = !done || !!zipLink;
  ui['download-zip'].disabled = busy;
  ui['retry-engine'].hidden = !engineFailed;
  ui['retry-engine'].disabled = busy;
  ui.progress.hidden = active?.type !== 'convert';
  for (const name of ['format','sample-rate','channels','mode','metadata','trim-start','trim-end','volume']) ui[name].disabled = busy;
  ui.bitrate.disabled = busy || !outputFormat()?.bitrate;
  ui['prepare-preview'].disabled = busy || !selected || !!selected.invalid;
  for (const row of rows) {
    row.removeNode.disabled = busy;
    row.selectNode.disabled = busy && active.type === 'preview';
  }
}
function dropResult(row) {
  if (!row.result) return;
  clearZip();
  URL.revokeObjectURL(row.result.url);
  row.result = null;
}
function clearZip() {
  if (!zipLink) return;
  URL.revokeObjectURL(zipLink.href);
  zipLink.remove();
  zipLink = null;
}
function refreshRow(row) {
  const meta = [size(row.file.size)];
  if (row.info) meta.push(String(row.info.codec || 'Audio').toUpperCase(), time(row.info.duration));
  row.metaNode.textContent = meta.join(' · ');
  row.stateNode.textContent = row.error || row.state;
  row.node.classList.toggle('has-error', !!row.error);
  row.download.remove();
  if (row.result) {
    row.download.href = row.result.url;
    row.download.download = row.result.name;
    row.download.setAttribute('aria-label', 'Download ' + row.result.name);
    row.actions.prepend(row.download);
    const change = row.file.size ? Math.round((row.result.blob.size / row.file.size - 1) * 100) : 0;
    row.stateNode.textContent = size(row.file.size) + ' → ' + size(row.result.blob.size) + ' (' + (change > 0 ? '+' : '') + change + '%)';
  }
}
function resetOutput(row) {
  dropResult(row);
  if (!row.invalid) {
    row.error = '';
    row.state = row.info ? 'Ready' : 'Waiting';
  }
  refreshRow(row);
}
function clearPreview() {
  ui.preview.pause();
  ui.preview.removeAttribute('src');
  ui.preview.load();
  if (previewData) URL.revokeObjectURL(previewData.url);
  previewData = null;
  ui.preview.hidden = true;
  ui.waveform.hidden = true;
}
function drawWave() {
  if (!previewData || !ui.waveform.clientWidth) return;
  const canvas = ui.waveform;
  const scale = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * scale), h = Math.round((canvas.clientHeight || 62) * scale);
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = getComputedStyle(canvas).color;
  const peaks = previewData.peaks;
  const step = Math.max(3, 4 * scale);
  for (let x = 0; x < w; x += step) {
    const a = peaks[Math.min(peaks.length - 1, Math.floor(x / w * peaks.length))] || 0;
    const height = Math.min(h, Math.max(1, a * h * 0.94));
    g.fillRect(x, (h - height) / 2, Math.max(1, step - scale * 1.5), height);
  }
}
function renderInfo(row) {
  const info = row.info;
  const details = [['File size', size(row.file.size)]];
  if (info) {
    details.push(['Container', info.container || 'Unknown'], ['Audio codec', String(info.codec || 'Unknown').toUpperCase()], ['Duration', info.duration > 0 ? time(info.duration, true) : 'Unknown']);
    if (info.sampleRate) details.push(['Sample rate', info.sampleRate.toLocaleString('en-US') + ' Hz']);
    if (info.channels) details.push(['Channels', String(info.channels)]);
    if (info.bitrate) details.push(['Source bitrate', Math.round(info.bitrate / 1000) + ' kbps']);
    for (const [key, val] of Object.entries(info.metadata || {}).slice(0, 16)) {
      if (typeof val === 'string' && val.trim()) details.push([key, val]);
    }
  }
  ui['file-info'].replaceChildren(...details.map(([k,v]) => {
    const item = element('div', 'info-item');
    item.append(element('dt', '', k), element('dd', '', v));
    return item;
  }));
}
function selectRow(row) {
  if (selected && selected !== row) selected.selectNode.removeAttribute('aria-current');
  const changed = selected !== row;
  selected = row;
  ui.editor.hidden = !row;
  if (changed) clearPreview();
  if (!row) return;
  row.selectNode.setAttribute('aria-current','true');
  ui['editor-name'].textContent = row.file.name;
  ui['trim-start'].value = row.start;
  ui['trim-end'].value = row.end;
  ui.volume.value = row.volume;
  ui['volume-value'].textContent = row.volume + '%';
  ui['preview-note'].textContent = previewData?.note || 'Preview up to 30 seconds from the trim start.';
  renderInfo(row);
  updateControls();
}
function removeRow(row) {
  if (active) return;
  const index = rows.indexOf(row);
  if (index < 0) return;
  dropResult(row);
  rows.splice(index, 1);
  row.node.remove();
  if (selected === row) selectRow(rows[Math.min(index, rows.length - 1)] || null);
  updateControls();
  (selected?.selectNode || ui['add-files']).focus();
}
function makeRow(file) {
  const row = {file, info:null, start:'0', end:'', volume:100, error:'', state:'Waiting', invalid:false, result:null};
  row.node = element(ui.queue.matches('ol, ul') ? 'li' : 'div', 'file-row');
  row.selectNode = button('', () => selectRow(row), 'file-select');
  row.metaNode = element('span','file-meta');
  const extension = file.name.includes('.') ? file.name.split('.').pop().slice(0,6).toUpperCase() : 'AUDIO';
  const tile = element('span','file-extension',extension);
  tile.setAttribute('aria-hidden','true');
  const text = element('span','file-copy');
  text.append(element('span','file-name',file.name), row.metaNode);
  row.selectNode.append(tile,text);
  row.stateNode = element('span','file-state');
  row.actions = element('div','row-actions');
  row.removeNode = button('×', () => removeRow(row),'remove-file');
  row.removeNode.setAttribute('aria-label','Remove ' + file.name);
  row.download = element('a','download-file','Download');
  row.actions.append(row.removeNode);
  row.node.append(row.selectNode, row.stateNode, row.actions);
  ui.queue.append(row.node);
  if (!file.size || file.size >= 2 ** 31) {
    row.invalid = true;
    row.error = file.size ? 'File exceeds the engine’s 2 GiB input limit.' : 'This file is empty.';
  }
  refreshRow(row);
  return row;
}

async function inspect(row,task) {
  if (row.info) return true;
  row.state = 'Reading audio…'; refreshRow(row);
  try {
    row.info = await engine.probe(row.file);
    check(task);
    row.state = 'Ready';
    row.error = '';
    if (selected === row) renderInfo(row);
    return true;
  } catch (error) {
    check(task);
    row.invalid = error?.name !== 'EngineLoadError' && !/memory|worker|runtime|abort/i.test(error?.message || '');
    row.error = 'Could not read file. ' + (error?.message || 'Check the format and try again.');
    return false;
  } finally { if (task.canceled) row.state = 'Waiting'; refreshRow(row); }
}
function smallDevice() {
  return window.matchMedia('(pointer:coarse)').matches || navigator.deviceMemory && navigator.deviceMemory <= 4;
}
async function importFiles(files) {
  if (active || !files.length) return;
  const items = Array.from(files, makeRow);
  rows.push(...items);
  if (!selected) selectRow(items[0]);
  const inspectable = items.filter(row => !row.invalid);
  if (!inspectable.length) {
    say('Check the file errors in the queue.'); updateControls(); return;
  }
  const warn = smallDevice() && items.some(r => r.file.size >= 64 * 1024 ** 2);
  const warning = warn ? ' Large files can exhaust mobile memory. Use Low memory mode and process one at a time.' : '';
  const task = begin('inspect');
  say('Reading ' + inspectable.length + (inspectable.length === 1 ? ' file.' : ' files.') + warning);
  try {
    await loadEngine(task);
    for (const row of inspectable) {
      check(task);
      await inspect(row,task);
    }
    const failed = items.filter(r => r.error).length;
    say(failed ? failed + (failed === 1 ? ' file needs' : ' files need') + ' attention. See the queue.' + warning : 'Files ready.' + warning);
  } catch (error) { failure(error,task); }
  finally { finish(task); }
}
function readTrim(row) {
  const start = Number(row.start || 0);
  const end = row.end === '' ? null : Number(row.end);
  if (!Number.isFinite(start) || start < 0 || (end !== null && (!Number.isFinite(end) || end <= start))) {
    throw new Error('Set a nonnegative start and an end after the start.');
  }
  if (row.info?.duration > 0 && (start >= row.info.duration || end !== null && end > row.info.duration + 0.015)) {
    throw new Error('Trim points must fall inside the source duration (' + row.info.duration.toFixed(2) + ' s).');
  }
  return {start,end};
}
async function preparePreview() {
  const row = selected;
  if (!row || active) return;
  const task = begin('preview');
  try {
    await loadEngine(task);
    if (!await inspect(row,task)) throw new Error(row.error);
    const {start,end} = readTrim(row);
    clearPreview();
    ui['preview-note'].textContent = 'Preparing the source preview…';
    const result = await engine.preview(row.file, {start,seconds:Math.min(30,(end ?? Infinity) - start)});
    check(task);
    const note = 'Source preview · ' + time(start, true) + ' – ' + time(start + result.duration, true) + ' · before volume adjustment';
    previewData = {url:URL.createObjectURL(result.blob),peaks:result.peaks,note};
    ui.preview.src = previewData.url;
    ui.preview.hidden = false; ui.waveform.hidden = false;
    ui['preview-note'].textContent = note;
    drawWave();
    say('Source preview ready.');
  } catch (error) { ui['preview-note'].textContent = 'Preview unavailable. Adjust the trim or try again.'; failure(error,task); }
  finally { finish(task); }
}
function nameFor(row,format,used) {
  const stem = row.file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim() || 'audio';
  let name = stem + '.' + format.ext;
  let i = 2;
  while (used.has(name.toLowerCase())) name = stem + ' (' + i++ + ').' + format.ext;
  used.add(name.toLowerCase());
  return name;
}
async function convert() {
  const work = rows.filter(r => !r.invalid && !r.result);
  if (!work.length || active) return;
  const task = begin('convert');
  task.total = work.length;
  ui.progress.value = 0;
  let completed = 0;
  const used = new Set(rows.filter(r => r.result).map(r => r.result.name.toLowerCase()));
  try {
    const requested = ui.format.value;
    await loadEngine(task);
    const format = outputFormat();
    if (requested !== format.id) throw new Error('This engine offers different formats. Choose an available output and try again.');
    for (const [index,row] of work.entries()) {
      check(task);
      task.row = row; task.index = index;
      if (!await inspect(row,task)) continue;
      check(task);
      say('Converting ' + (index + 1) + ' of ' + work.length + ' · ' + row.file.name);
      row.error = ''; row.state = 'Converting…'; refreshRow(row);
      try {
        const trim = readTrim(row);
        task.encoding = true;
        const blob = await engine.convert(row.file, {
          ...trim,format:format.id,bitrate:Number(ui.bitrate.value),sampleRate:Number(ui['sample-rate'].value),
          channels:Number(ui.channels.value),metadata:ui.metadata.checked,volume:row.volume / 100,duration:row.info.duration
        });
        check(task);
        const name = nameFor(row,format,used);
        clearZip();
        row.result = {name,blob,url:URL.createObjectURL(blob)};
        row.state = 'Completed'; completed++;
      } catch (error) {
        if (task.canceled) row.state = 'Canceled';
        check(task);
        row.error = error?.message || 'Conversion failed. Try a different setting.';
      } finally { task.encoding = false; refreshRow(row); }
      ui.progress.value = Math.round(100 * (index + 1) / work.length);
    }
    say(completed + ' of ' + work.length + (work.length === 1 ? ' file converted.' : ' files converted.') + (completed !== work.length ? ' See the queue for details.' : ' Your downloads are ready.'));
  } catch (error) { failure(error,task); }
  finally { finish(task); }
}
async function downloadZip() {
  const results = rows.filter(r => r.result).map(r => ({name:r.result.name,blob:r.result.blob}));
  if (active || !results.length) return;
  const task = begin('zip');
  say('Preparing ZIP…');
  try {
    const zip = await createZip(results);
    zipLink = element('a', 'secondary zip', 'Save prepared ZIP');
    zipLink.href = URL.createObjectURL(zip);
    zipLink.download = 'wavefold-audio.zip';
    ui['download-zip'].after(zipLink);
    zipLink.click();
    say('ZIP ready. If the download did not open, use Save prepared ZIP.');
  } catch (error) { say('Could not prepare the ZIP. Download each file from the queue. ' + error.message); }
  finally { finish(task); }
}
function setTheme(value) {
  ui.theme.value = value;
  if (value === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
  drawWave();
}
let theme = 'system';
try { const saved = localStorage.getItem('wavefold-theme'); if (['light','dark'].includes(saved)) theme = saved; } catch {}
setTheme(theme);
ui.theme.addEventListener('change', () => {
  setTheme(ui.theme.value);
  try { localStorage.setItem('wavefold-theme',ui.theme.value); } catch {}
});
for (const button of document.querySelectorAll('[data-dialog]')) button.addEventListener('click', () => byId(button.dataset.dialog).showModal());
for (const button of document.querySelectorAll('[data-close-dialog]')) button.addEventListener('click', () => button.closest('dialog').close());
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', e => { if (e.target === dialog && !e.target.closest('button')) { const r=dialog.getBoundingClientRect(); if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close(); } });

ui['add-files'].addEventListener('click', () => ui['file-input'].click());
ui['file-input'].addEventListener('change', () => { const files = Array.from(ui['file-input'].files); ui['file-input'].value = ''; void importFiles(files); });
for (const event of ['dragenter','dragover']) ui.dropzone.addEventListener(event,e => { e.preventDefault(); if (!active) ui.dropzone.classList.add('drag-over'); });
ui.dropzone.addEventListener('dragleave',e => { if (!ui.dropzone.contains(e.relatedTarget)) ui.dropzone.classList.remove('drag-over'); });
ui.dropzone.addEventListener('drop', e => { e.preventDefault(); ui.dropzone.classList.remove('drag-over'); void importFiles(e.dataTransfer.files); });
for (const event of ['dragover','drop']) window.addEventListener(event,e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
ui['clear-files'].addEventListener('click', () => {
  if (active) return;
  for (const row of rows) dropResult(row);
  rows.length = 0; ui.queue.replaceChildren(); selectRow(null); updateControls();
  engine.dispose(); currentMode = null; ui['engine-status'].textContent = 'Engine on standby';
  say('Queue cleared.'); ui['add-files'].focus();
});
for (const id of ['format','bitrate','sample-rate','channels','metadata']) ui[id].addEventListener('change', () => {
  if (id === 'format') setEncodingControls();
  for (const row of rows) resetOutput(row);
  updateControls();
  if (rows.length) say('Output settings updated for the queue.');
});
for (const [id,property] of [['trim-start','start'],['trim-end','end'],['volume','volume']]) ui[id].addEventListener('input', () => {
  if (!selected || active) return;
  selected[property] = id === 'volume' ? Number(ui[id].value) : ui[id].value;
  if (id === 'volume') ui['volume-value'].textContent = selected.volume + '%';
  else if (previewData) {
    clearPreview();
    ui['preview-note'].textContent = 'Trim changed. Prepare a new source preview.';
  }
  resetOutput(selected); updateControls();
});
ui.convert.addEventListener('click',convert);
ui.cancel.addEventListener('click',cancel);
ui['prepare-preview'].addEventListener('click',preparePreview);
ui['download-zip'].addEventListener('click',downloadZip);
async function retry() {
  if (active) return;
  const task = begin('load');
  try { await loadEngine(task); say('Engine ready.'); }
  catch (error) { failure(error,task); }
  finally { finish(task); }
}
ui['retry-engine'].addEventListener('click',retry);
ui.mode.addEventListener('change',retry);
window.addEventListener('resize',drawWave);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',drawWave);
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  engine.dispose(); clearPreview();
  for (const row of rows) dropResult(row);
});
selectFormats(FORMATS);
updateControls();
prepareIsolation().then(status => {
  const note = byId('mode-note');
  if (note && status?.reloadAvailable) note.textContent = 'This visit can use one thread. Reload before adding files to enable multiple threads on supported devices.';
}).catch(() => {});
