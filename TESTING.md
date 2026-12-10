# Audio converter test report

The Windows run on December 9, 2026 used the checked-in application, FFmpeg WASM cores 0.12.10, Edge 158.0.4370.61, Node 24.22.3 and a separate native FFmpeg 7.1 decoder. Fixtures were generated locally. All measurements below come from actual encoded files.

## Format results

The test input is a 1.5-second, 48 kHz, stereo, 16-bit PCM tone. Each row covers WAV → target format → WAV in the browser. Tests inspect an identifying container or stream signature, read the encoded audio stream with ffprobe, then independently decode both outputs with native FFmpeg. The amplitude and duration checks reject silent files, header-only outputs and truncated recordings. Byte counts describe this fixture at the test settings.

| Selected output | Observed container | Audio codec | Output bytes | Round trip |
| --- | --- | --- | ---: | --- |
| MP3 | MPEG audio | mp3 | 25,005 | Pass |
| M4A (AAC) | ISO BMFF, mp4a sample entry | aac | 25,442 | Pass |
| AAC (ADTS) | ADTS | aac | 24,851 | Pass |
| M4A (ALAC) | ISO BMFF, alac sample entry | alac | 54,926 | Pass |
| WAV | RIFF WAVE | pcm_s16le | 288,078 | Pass |
| FLAC | Native FLAC | flac | 31,015 | Pass |
| Ogg Vorbis | Ogg | vorbis | 9,298 | Pass |
| Opus | Ogg with OpusHead | opus | 22,278 | Pass |
| AIFF | AIFF | pcm_s16be | 288,054 | Pass |
| WMA | ASF | wmav2 | 29,344 | Pass |

## Browser and workflow coverage

| Test | Observed result |
| --- | --- |
| High performance requested without cross-origin isolation | Single-thread fallback encoded and decoded all ten formats |
| Offered conversion settings | All 362 format, sample-rate, channel and bitrate combinations produced readable output. The sweep checked every offered bitrate and both mono and stereo. Opus decodes on its standard 48 kHz clock |
| Lossless precision | A separate deterministic 24-bit stereo fixture exercised all 24 bits. Native decoding of the WAV, AIFF, FLAC and M4A/ALAC outputs reproduced all 144,000 original PCM bytes exactly |
| Isolated desktop host | Multithread core encoded M4A AAC, probed it and decoded it back to WAV |
| Static site under a project path, no host isolation headers | First visit registered the service worker. Reload established cross-origin isolation. Browser loaded both WASM and pthread assets and encoded AAC using the multithread core |
| Source information, trim, gain and resampling | A 0.25–0.75 s clip produced 0.500 s of mono 24 kHz WAV. Native decoding measured RMS amplitude 0.08838 after 50% gain |
| Preview and waveform | A half-second selection yielded playable PCM audio and 256 nonempty waveform bins |
| Metadata | Native FFmpeg found the source title tag in the preserved FLAC output. The stripped output contained no source title |
| Large file | A 34,560,044-byte, 180 s PCM file probed correctly. A trim near the end produced one second of FLAC |
| Cancel and recover | Interrupted a lengthy MP3 encode, restarted the worker and encoded M4A AAC. Repeated the cancel/retry flow through the UI with an unreadable file also in the queue |
| Invalid input and bad trim | A four-byte malformed M4A failed probe and conversion. The next valid file converted. An out-of-range UI trim produced a per-file error and succeeded after correction |
| Engine download interruption | Forced an HTTP 503 for the WASM asset, restored it, retried and encoded FLAC. Download and conversion progress events reached the caller |
| Batch and ZIP | Two inputs named `shared recording.wav` yielded distinct FLAC archive entries. Both entry CRCs matched and independent decoding retained the one- and two-second source durations |
| File-specific settings | Changing trim and gain on one file preserved the other file's settings. The UI preview and downloaded clip both measured 0.50 s |
| Responsive UI and keyboard | A dragged 190-character Unicode filename remained accessible at 320, 375, 768 and 1280 CSS pixels. The page had no horizontal overflow and Tab moved focus to an interactive element |
| Browser network | The Chromium page request log contained only same-origin HTTP reads during local operations. The local test server rejects write methods |
| Firefox | Playwright Firefox 159.0 on Windows loaded the mobile-width UI. Single-thread and multithread cores each encoded AAC/M4A, ALAC/M4A, WAV, FLAC and MP3, then decoded all five back to WAV with measurable audio |
| WebKit | Playwright WebKit 27.2 on Windows passed the same five-format round trips, both thread modes and the mobile-width UI smoke test |

## Public GitHub Pages verification

The public project URL served a working converter on December 9, 2026. In the signed-out test browser, the project-scoped service worker took control and a reload set `crossOriginIsolated` to `true`. The multithread core then converted the 1.5-second stereo fixture to a 25,442-byte M4A. FFprobe identified AAC. [Open the tested site](https://gonggong1234dyendui-crypto.github.io/local-audio-converter/)

The public site also passed the duplicate-name FLAC batch, ZIP CRC and native decoding checks, dragged Unicode filename, four viewport widths, keyboard focus, playable 0.50-second preview, per-file edits, malformed input and cancel/recovery tests. The Chromium page trace contained 33 request events and reported no cross-origin HTTP requests or HTTP writes. The same public deployment was separately exercised in the visible Codex browser. A fresh first visit used single-threaded WASM to turn a two-second, 375 KiB PCM recording into 48.4 KiB of M4A/AAC. After a reload, multithreaded WASM produced 71.5 KiB of M4A/ALAC. [Initial deployment workflow](https://github.com/gonggong1234dyendui-crypto/local-audio-converter/actions/runs/48450916266)

## Reproduce

Install Node 22 or newer, a current desktop Chrome, Chromium or Edge, and native FFmpeg on the test machine. The production application uses only its self-hosted WebAssembly assets. The native executable provides an independent test oracle.

```sh
npm ci
npm run build
npm test
node tests/browser.mjs --profiles
```

The test harness launches a temporary headless browser profile and loopback servers on available ports, then closes them. The default suite exercises both the engine and user interface. The optional `--profiles` pass additionally checks every offered sample rate and bitrate with mono and stereo output. Use `--engine-only` or `--ui-only` to narrow the suite.

Set `CHROME_BIN` or `FFMPEG_BIN` to the full executable path if auto-discovery is unavailable. Set `QA_REPORT` to a writable JSON filename to retain machine-readable results. Set `TEST_SITE_URL` to a deployed site's base URL to run the browser and download checks against its actual origin.

The additional Gecko and WebKit checks use Playwright only on the test machine. Run these commands in a Python virtual environment after building the project.

```sh
python -m pip install playwright==1.65.3
python -m playwright install firefox webkit
python tests/other-browsers.py
```

The Pages workflow builds the release with its third-party source archives, exercises Chromium, Gecko and WebKit, and uploads the passing build. Its final job opens the public deployment in Chromium, exercises isolated WASM, verifies M4A audio and downloads a real batch ZIP. The workflow preserves the before-deployment and public-origin JSON reports as Actions artifacts. [Deployment runs and reports](https://github.com/gonggong1234dyendui-crypto/local-audio-converter/actions/workflows/pages.yml)

## Coverage limits

The recorded browsers ran on Windows. Mobile viewport emulation covers responsive layout. Physical iPhones, iPads, Android devices and macOS Safari require separate device tests, particularly for browser memory limits, audio playback permissions and file saving. The 34.6 MB fixture provides a reproducible large-file check. Maximum practical file size depends on the device, codec, expanded PCM size and number of retained output files. DRM-protected audio, arbitrary codec/container combinations and damaged recordings have no general conversion guarantee.
