# Architecture

Wavefold is a static ES-module application. A Node build stages its local assets and the pinned FFmpeg WebAssembly and ZIP packages. Deployment serves static files at a project-relative path. Conversion needs a browser CPU, WebAssembly, worker support and sufficient memory.

## A conversion

1. The main thread holds a queue of browser File objects. A selected row owns its trim points and volume. The output panel owns shared encoding settings.
2. The engine manager selects a single-threaded or multithreaded core. A module worker loads the module and WASM from the site's runtime directory, reporting progress as it reads engine bytes.
3. At startup the worker queries FFmpeg's encoder and muxer lists. It intersects them with the application's format descriptions. FFprobe reads the first audio stream of the mounted input to identify the codec, container, duration, channels, sample rate and tags.
4. A batch dispatches one file at a time. The worker mounts the input read-only with WORKERFS, builds an argument array from typed settings and runs FFmpeg. The input demuxer list is restricted to supported media families and the input protocol is restricted to files. User filenames are display and download names. The virtual input and output paths are fixed.
5. The worker hands the output buffer to the main thread, unmounts the input and removes the temporary output. The interface provides a Blob URL for download. ZIP assembly runs in its own worker.

## Editing and preview

Probe and conversion use the same FFmpeg build. M4A AAC and M4A ALAC select different encoders and the same MPEG-4 container. WAV and AIFF choose PCM encoding according to the source representation where supported. Metadata is explicitly mapped or dropped. The preview path decodes a short mono PCM window and calculates waveform peak bins from the actual samples. The preview is independent of the user's output settings.

## Concurrency and recovery

The engine manager serializes jobs for a worker and tags requests with IDs. Cancel terminates the worker and rejects outstanding requests. A generation counter prevents stale work from reviving a canceled operation. The next job initializes a new worker. The interface retains results from files already completed. Known allocation failures retire the worker, and idle workers are released to return the WASM heap to the browser.

Output and preview URLs are revoked when replaced or removed. The app keeps results available for download throughout the session. Batch size, selected output codec, audio duration and channel count all affect the memory needed.

## Hosting and isolation

Relative module and worker URLs support project paths such as `/local-audio-converter/`. The scoped service worker supports cross-origin isolated navigations on static hosting. The engine checks the actual isolated context and shared WebAssembly memory before selecting a threaded core. A first uncontrolled navigation can use the single-threaded core immediately. Registration does not reload a session that might contain unsaved files. [Browser isolation requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated)

## Source map

| File or directory | Responsibility |
| --- | --- |
| `index.html`, `src/style.css` | Responsive workspace, dialogs, keyboard focus and themes |
| `src/app.js` | Queue, editing, conversion lifecycle, downloads and status |
| `src/formats.js` | Supported encoder and container pairs, rates and bitrates |
| `src/engine.js`, `src/engine-worker.js` | Worker lifecycle, probing, preview and conversion |
| `src/zip-worker.js` | Local ZIP packaging |
| `scripts/` | Static build, local serving and release packaging |
| `tests/` | Synthetic fixtures, browser automation and independent checks |
| `.github/workflows/pages.yml` | Build, test, publish and verify the public deployment |
