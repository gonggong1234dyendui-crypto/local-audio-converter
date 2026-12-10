# Privacy

Wavefold reads files you choose or drop onto the page. Audio, filenames, tags, edit settings, previews and conversions stay in your browser. The application sends no audio, metadata, usage events or error reports to any server. It has no accounts, trackers, advertisements or third-party font requests.

## Local processing

The browser gives the application read access to the selected files. A Web Worker mounts each input for FFmpeg to read. Temporary output exists in the worker's memory, then becomes a browser Blob. Downloads create separate files through the browser. Wavefold never opens an original file for writing.

Removing a file releases the app's reference to it and its output. Clearing the queue releases all outputs and the engine. Closing or reloading the page discards the session. Previews are replaced when you switch files or change a trim point. Once you save a download, it remains at the location chosen by your browser.

## Browser storage and hosting

The application stores the light, dark or system theme preference in local storage. The browser can cache static application files and register a service worker for this site's path. Audio files and ZIP archives are held in memory during the session.

The hosted site requests its HTML, JavaScript, artwork and WebAssembly binaries from GitHub Pages. GitHub receives ordinary website requests and documents that Pages logs visitor IP addresses for security. The Wavefold application has no access to those logs. A local build served from localhost can run without visiting GitHub Pages. [GitHub Pages hosting and data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## Metadata in downloaded files

If you choose to preserve metadata, the output may contain names, titles, comments, dates or other tags from the recording. Turn off metadata preservation to omit source tags. Some containers still include technical fields written by their encoder. Inspect a downloaded file before sharing it if its tags are sensitive.
