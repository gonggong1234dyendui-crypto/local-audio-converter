import { Zip, ZipPassThrough } from '../runtime/fflate.js';

self.onmessage = async ({ data: entries }) => {
  try {
    if (entries.length > 65535 || entries.reduce((n, e) => n + e.blob.size + 1024, 0) >= 0xffffffff) {
      throw new Error('This ZIP would exceed the ZIP32 limit. Download these files individually.');
    }
    const parts = [], used = new Set();
    const zip = new Zip((error, chunk) => {
      if (error) throw error;
      // Incremental immutable chunks keep the completed archive outside the JS heap.
      parts.push(new Blob([chunk]));
    });
    for (const entry of entries) {
      const base = String(entry.name).split(/[\\/]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').replace(/^\.+/, '').trim() || 'audio';
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base, ext = dot > 0 ? base.slice(dot) : '';
      let name = base, i = 2;
      while (used.has(name.toLowerCase())) name = stem + ' (' + i++ + ')' + ext;
      used.add(name.toLowerCase());
      const file = new ZipPassThrough(name);
      zip.add(file);
      for (let offset = 0; offset < entry.blob.size; offset += 1024 * 1024) {
        file.push(new Uint8Array(await entry.blob.slice(offset, offset + 1024 * 1024).arrayBuffer()), false);
      }
      file.push(new Uint8Array(), true);
    }
    zip.end();
    self.postMessage({ blob: new Blob(parts, { type: 'application/zip' }) });
  } catch (error) { self.postMessage({ error: error.message || 'Could not build the ZIP archive.' }); }
};
