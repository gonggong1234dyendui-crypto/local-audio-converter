"""Optional Gecko/WebKit compatibility check. See TESTING.md for setup."""

import argparse
import functools
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright


class IsolatedFiles(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def log_message(self, *_):
        pass


ENCODE = """async (preference) => {
  const { AudioEngine } = await import('./src/engine.js');
  const engine = new AudioEngine();
  try {
    const { mode } = await engine.load(preference);
    const source = audioQA.wav();
    const samples = {};
    for (const [format, extension] of [['m4a','m4a'], ['alac','m4a'], ['wav','wav'], ['flac','flac'], ['mp3','mp3']]) {
      const blob = await engine.convert(source, {format, bitrate:128});
      const file = new File([blob], 'test.' + extension);
      const info = await engine.probe(file);
      const back = await engine.convert(file, {format:'wav'});
      const preview = await engine.preview(new File([back], 'decoded.wav'), {seconds:0.1});
      samples[format] = {codec:info.codec, duration:info.duration, peak:Math.max(...preview.peaks)};
    }
    return {mode, isolated:crossOriginIsolated, samples};
  } finally { engine.dispose(); }
}"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("engines", nargs="*", default=["firefox", "webkit"])
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    handler = functools.partial(IsolatedFiles, directory=str(root / "dist"))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    fixtures = (root / "tests" / "fixtures.mjs").read_text(encoding="utf-8").replace("export function", "function")
    expected = {"m4a": "aac", "alac": "alac", "wav": "pcm_s16le", "flac": "flac", "mp3": "mp3"}
    failures = []
    try:
        with sync_playwright() as playwright:
            for name in args.engines:
                browser = getattr(playwright, name).launch(headless=True)
                try:
                    for mode in ["low", "high"]:
                        page = browser.new_page(viewport={"width": 390, "height": 844})
                        try:
                            # Open a same-origin inert resource so this measures the engine
                            # independently from the shell's service-worker registration.
                            page.goto(f"http://127.0.0.1:{server.server_port}/src/formats.js")
                            page.evaluate(fixtures + "\ninstallFixtures();")
                            result = page.evaluate(ENCODE.replace("./src/engine.js", "./engine.js"), mode)
                            for key, value in result["samples"].items():
                                assert value["codec"] == expected[key], value
                                assert 1.3 < value["duration"] < 1.8, value
                                assert 0.05 < value["peak"] < 0.6, value
                            assert mode != "low" or result["mode"] == "single"
                            print(json.dumps({"browser": name, "version": browser.version, "preference": mode, **result}), flush=True)
                        except Exception as err:
                            failures.append(f"{name} {browser.version} {mode}: {err}")
                        finally:
                            page.close()
                    shell = browser.new_page(viewport={"width": 390, "height": 844})
                    try:
                        shell.goto(f"http://127.0.0.1:{server.server_port}/")
                        shell.locator("#format option[value=m4a]").wait_for(state="attached")
                        assert shell.locator("#add-files").is_enabled()
                        assert shell.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
                    finally:
                        shell.close()
                finally:
                    browser.close()
    finally:
        server.shutdown()
        server.server_close()
    if failures:
        raise SystemExit("\n".join(failures))


if __name__ == "__main__":
    main()
