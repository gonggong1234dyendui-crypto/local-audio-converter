# Third-party software

The MIT license in this repository covers the original application. The build copies two unmodified FFmpeg WebAssembly cores and an unmodified fflate browser module from the npm packages pinned in `package-lock.json`.

| Package | Version | Role | License |
| --- | --- | --- | --- |
| @ffmpeg/core | 0.12.10 | Single-thread FFmpeg and ffprobe | GPL-2.0-or-later |
| @ffmpeg/core-mt | 0.12.10 | Multithread FFmpeg, ffprobe and pthread worker | GPL-2.0-or-later |
| fflate | 0.8.2 | ZIP container writer | MIT |

Both cores derive from FFmpeg 5.1.4 built with `--enable-gpl`. The upstream build includes LAME, Vorbis and Opus along with other libraries. Their copyrights and license terms are included in the corresponding-source archives.

## Distributing a build

Run `npm ci` and `npm run build:release` to produce the deployable distribution. The release build checks the SHA-256 hashes of the upstream source archives and packages them under `dist/licenses/source/`. It also includes the applicable license notices, archive checksums and a readable index at `./licenses/`. Distribute this directory alongside the cores. Each step runs on the builder. The browser downloads only application code and the selected engine when converting audio.

The development build, `npm run build`, uses installed npm packages and links to immutable upstream sources. The release build mirrors those archives for download from the same origin as the binaries.

The exact source repositories, revisions and license file paths are recorded in [the source manifest](scripts/source-lock.json). The ffmpeg.wasm archive includes its Dockerfile, Makefile, binding sources and patched fftools. Upstream's production targets are `make prd` and `make prd-mt` with Docker Buildx. [Build source](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/71aa99d37c02a7b4c435275ca9ef50e612f6efa1)
