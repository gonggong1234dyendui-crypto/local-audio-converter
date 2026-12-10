# Wavefold

Wavefold converts audio files on your device. Open the converter, add a recording, choose an output and download the result. FFmpeg runs in a browser worker on the CPU. The application has no backend, account system, ads or analytics.

**[Open Wavefold](https://gonggong1234dyendui-crypto.github.io/local-audio-converter/)**

## Convert a file

1. Select **Choose files** or drag audio onto the import area. The first import loads a self-hosted FFmpeg engine. Keep the tab open while it works.
2. Select a file in the queue to inspect its actual audio codec, sample rate, duration, channels and available tags. A filename ending in `.m4a` can contain AAC or Apple Lossless.
3. To edit that file, enter trim points in seconds. Leave the end blank to include the remainder. Set volume to 100% for the source level. Prepare a source preview to hear and see up to 30 seconds beginning at the trim start. The preview plays before the output volume adjustment.
4. Choose an output format. Sample rate, channel count, bitrate (for lossy formats) and metadata settings apply to the queue. Automatic sample rate uses the source rate where the encoder permits. Choose mono or stereo for an explicit channel conversion.
5. Choose **Convert**. Each completed row shows the original and output sizes and a download link. For multiple files, **Download ZIP** includes every completed output. Repeated names receive numeric suffixes.

You can cancel while the engine loads, while files are inspected, during preview preparation or during conversion. A canceled batch keeps completed outputs. Re-run conversion to finish the remaining files. Changing an output setting clears obsolete downloads. Changing a trim or volume setting affects only that file.

## Formats

The engine checks its encoder and muxer lists when it starts. The available output menu follows that result. Input detection reads the audio stream itself. Each output contains the first audio stream of the source file.

| Output choice | File | Audio encoding |
| --- | --- | --- |
| MP3 | .mp3 | MPEG Layer III via LAME |
| M4A (AAC) | .m4a | AAC in an MPEG-4 container |
| AAC (ADTS) | .aac | AAC in an ADTS stream |
| M4A (ALAC) | .m4a | Apple Lossless in an MPEG-4 container |
| WAV | .wav | PCM |
| FLAC | .flac | FLAC lossless compression |
| Ogg Vorbis | .ogg | Vorbis |
| Opus | .opus | Opus in an Ogg container |
| AIFF | .aiff | PCM in AIFF or its extended form |
| WMA | .wma | Windows Media Audio v2 in ASF |

For an archival copy of compatible integer PCM, choose FLAC, ALAC, WAV or AIFF with automatic sample rate and channels, 100% volume and no trim. Lossless encoding preserves the audio presented to the encoder. Channel mixing, resampling, changes in sample precision and volume adjustments can change the samples. A lossless export of a previously lossy recording cannot restore discarded detail.

Metadata preservation copies compatible text tags when selected. The output container determines which fields survive. Embedded artwork, chapters, secondary audio streams and DRM-protected recordings are outside the conversion flow. Preview uses a short mono WAV for consistent playback across browsers, independent of native playback support for the original codec.

## Run locally

You need Node.js 22 or later and npm to build the site. The built site needs only static file hosting. An initial installation downloads the pinned packages.

```sh
npm ci
npm run build
npm start
```

Open the localhost address printed in the terminal. Conversions then work with the internet disconnected while the local server is running. Use a localhost server or an HTTPS origin for browser module, worker and isolation features. Opening the HTML file directly from the filesystem is unsupported. Runtime assets are served from the same origin.

## Performance and browser support

- **Automatic** prefers the multithreaded core when shared WebAssembly memory and cross-origin isolation are available on desktop. It favors one thread on mobile or low-memory devices.
- **Low memory** uses one thread and releases the idle engine sooner. **High performance** prefers the multithreaded core and falls back to one thread when startup or capability checks fail.
- GitHub Pages serves static files. A service worker scoped to this project supplies isolation headers for controlled navigations. The first visit can run single-threaded. Reload the empty workspace after registration to enable isolation where supported. Reloading discards the current queue.
- Files are processed sequentially. Long recordings, uncompressed outputs and large ZIPs can exhaust a tab's memory. Mobile operating systems may suspend a background tab. Keep the page in the foreground and download completed files. On constrained devices, try one smaller file at a time.
- Modern Chromium, Firefox and Safari with WebAssembly and module workers are the intended browsers. Actual tested engines, device coverage and limits are listed in the test report.

See the [test report](TESTING.md), [architecture](ARCHITECTURE.md) and [privacy statement](PRIVACY.md).

## Test and deploy

After building, run `npm test` with a supported Chromium binary and native FFmpeg available. The [test report](TESTING.md) documents setup and individual checks. The suite generates its own audio and validates decoded samples and stream metadata.

For a fork, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Push to `main` to test, build and deploy. The workflow also runs against the deployed project URL to exercise the actual host, scoped worker, audio conversion and download. To distribute a build of your own, use `npm run build:release` to include the third-party source distribution alongside the binaries.

## License

The original application code, interface and graphics are available under the [MIT License](LICENSE). The FFmpeg cores and bundled encoders carry separate licenses. The deployed site's [third-party notices and source downloads](https://gonggong1234dyendui-crypto.github.io/local-audio-converter/licenses/) cover those components.
