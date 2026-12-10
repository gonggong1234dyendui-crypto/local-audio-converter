export { FORMATS } from './formats.js';

function abortError() {
  return new DOMException('The operation was canceled.', 'AbortError');
}

export async function prepareIsolation() {
  const status = () => ({ isolated: Boolean(globalThis.crossOriginIsolated),
    reloadAvailable: !globalThis.crossOriginIsolated && !!navigator.serviceWorker?.controller });
  if (!globalThis.isSecureContext || !('serviceWorker' in navigator)) return status();
  try {
    await navigator.serviceWorker.register(new URL('../coi-sw.js', import.meta.url));
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => {
        const finish = () => {
          clearTimeout(timer);
          navigator.serviceWorker.removeEventListener('controllerchange', finish);
          resolve();
        };
        const timer = setTimeout(finish, 2400);
        navigator.serviceWorker.addEventListener('controllerchange', finish);
        if (navigator.serviceWorker.controller) finish();
      });
    }
  } catch { /* The single-thread core also runs on hosts that block registration. */ }
  return status();
}

export function supportsThreads() {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer !== 'function') return false;
  try { return new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer instanceof SharedArrayBuffer; }
  catch { return false; }
}

function preferredMode(preference) {
  if (preference === 'low' || !supportsThreads()) return 'single';
  const constrained = navigator.deviceMemory && navigator.deviceMemory <= 4;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return preference === 'auto' && (constrained || mobile) ? 'single' : 'multi';
}

export class AudioEngine {
  constructor({ onLoad, onProgress } = {}) {
    this.onLoad = onLoad;
    this.onProgress = onProgress;
    this.preference = 'auto';
    this.mode = null;
    this.generation = 0;
    this.nextId = 0;
    this.pending = new Map();
    this.tail = Promise.resolve();
  }

  _stop(error) {
    clearTimeout(this.idleTimer);
    this.worker?.terminate();
    this.worker = null;
    this.mode = null;
    this.capabilities = null;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }

  cancel() {
    this.generation++;
    this.loading = null;
    this._stop(abortError());
  }

  dispose() { this.cancel(); }

  _request(action, options, file) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const request = { resolve, reject, timer: null };
      if (action === 'load') {
        // Reset for every downloaded chunk. Also handles a stalled pthread startup.
        request.arm = () => {
          clearTimeout(request.timer);
          request.timer = setTimeout(() => this._stop(new Error('The engine stopped responding while starting.')), 45000);
        };
        request.arm();
      }
      this.pending.set(id, request);
      this.worker.postMessage({ id, action, options, file });
    });
  }

  async _boot(mode) {
    const worker = new Worker(new URL('./engine-worker.js', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.jobsSinceBoot = 0;
    worker.onerror = event => {
      if (worker === this.worker) this._stop(new Error(event.message || 'The engine worker could not start.'));
    };
    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      if (data.event === 'load') {
        for (const request of this.pending.values()) request.arm?.();
        this.onLoad?.(data.value);
      } else if (data.event === 'progress') this.onProgress?.(data.value);
      else {
        const request = this.pending.get(data.id);
        if (!request) return;
        this.pending.delete(data.id);
        clearTimeout(request.timer);
        if (data.error) request.reject(new Error(data.error));
        else request.resolve(data.result);
      }
    };
    return this._request('load', { mode });
  }

  async load(preference = this.preference) {
    if (!['auto', 'low', 'high'].includes(preference)) throw new Error('Unknown engine mode.');
    clearTimeout(this.idleTimer);
    if (preference === this.preference) {
      if (this.capabilities) return this.capabilities;
      if (this.loading) return this.loading;
    } else {
      this.cancel();
      this.preference = preference;
    }
    const generation = this.generation;
    const boot = async () => {
      const choice = preferredMode(preference);
      let capabilities;
      try {
        try { capabilities = await this._boot(choice); }
        catch (error) {
          if (generation !== this.generation || choice === 'single') throw error;
          this._stop(error);
          this.onLoad?.({ mode: 'single', progress: 0, phase: 'Switching to single-thread mode' });
          capabilities = await this._boot('single');
        }
        if (generation !== this.generation) throw abortError();
        this.mode = capabilities.mode;
        this.capabilities = capabilities;
        this._idle();
        return capabilities;
      } catch (error) {
        if (generation !== this.generation) throw abortError();
        this._stop(error);
        throw Object.assign(new Error('Could not load the local audio engine. ' + error.message), { name: 'EngineLoadError' });
      } finally {
        if (generation === this.generation) this.loading = null;
      }
    };
    this.loading = boot();
    return this.loading;
  }

  _idle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.pending.size && !this.loading) this._stop(new Error('Idle engine released.'));
    }, this.preference === 'low' ? 8000 : 45000);
  }

  _job(action, file, options = {}) {
    const generation = this.generation;
    const run = async () => {
      if (generation !== this.generation) throw abortError();
      if (!(file instanceof Blob) || !file.size) throw new Error('Choose a non-empty audio file.');
      await this.load();
      if (generation !== this.generation) throw abortError();
      clearTimeout(this.idleTimer);
      try {
        this.jobsSinceBoot++;
        const result = await this._request(action, options, file);
        if (!result.buffer) return result;
        const { buffer, mime, ...info } = result;
        const blob = new Blob([buffer], { type: mime });
        if (action === 'convert') {
          this.onProgress?.(1);
          return blob;
        }
        return { ...info, blob };
      } catch (error) {
        // Traps and allocation failures can leave the FFmpeg heap unusable.
        if (generation === this.generation && /out of memory|memory access|aborted|unreachable/i.test(error.message)) this._stop(error);
        throw error;
      } finally {
        if (generation === this.generation) {
          // The upstream CLI allocates C argv on every invocation without freeing it.
          // Rotate long-lived workers between jobs and return large expanded heaps promptly.
          if (this.jobsSinceBoot >= 16 || file.size > 64 * 1024 * 1024) this._stop(new Error('Engine memory released.'));
          else this._idle();
        }
      }
    };
    const job = this.tail.then(run);
    this.tail = job.catch(() => {});
    return job;
  }

  probe(file) { return this._job('probe', file); }
  preview(file, options) { return this._job('preview', file, options); }
  convert(file, options) { return this._job('convert', file, options); }
}

export async function createZip(entries) {
  if (!entries.length) throw new Error('There are no completed files to download.');
  const worker = new Worker(new URL('./zip-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.blob);
      worker.onerror = e => reject(new Error(e.message || 'Could not prepare the ZIP archive.'));
      worker.postMessage(entries);
    });
  } finally { worker.terminate(); }
}
