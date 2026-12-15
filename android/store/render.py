#!/usr/bin/env python3
"""Frames the Roborazzi store captions into Google Play listing assets with headless Chrome.

Run `./gradlew recordRoborazziDebug` in android/ first; output goes to android/store/build/<locale>/.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlencode

STORE = Path(__file__).resolve().parent
CAPTURES = STORE.parent / "app" / "build" / "store"
OUTPUT = STORE / "build"

# Canvas size and frame layout per Play device type; every canvas is 9:16.
DEVICES = {
    "phone": {"size": (1080, 1920), "layout": {}},
    "tablet-7": {"size": (1440, 2560), "layout": {"top": "47vw", "device": "78vw", "radius": "4.2vw", "size": "6.6vw"}},
    "tablet-10": {"size": (1800, 3200), "layout": {"top": "47vw", "device": "78vw", "radius": "4.2vw", "size": "6.6vw"}},
}


def chrome():
    for name in (os.environ.get("CHROME"), "google-chrome", "chromium", "chromium-browser"):
        if name and shutil.which(name):
            return shutil.which(name)
    sys.exit("Chrome not found; set CHROME to the browser binary.")


def shoot(page: Path, query: dict, size: tuple, out: Path, alpha: bool = False):
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as profile:
        try:
            subprocess.run(
                [
                    chrome(), "--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
                    f"--user-data-dir={profile}", "--force-device-scale-factor=1", f"--window-size={size[0]},{size[1]}",
                    "--virtual-time-budget=8000", f"--screenshot={out}", f"{page.as_uri()}?{urlencode(query)}",
                ],
                check=True, capture_output=True, text=True,
            )
        except subprocess.CalledProcessError as e:
            detail = (e.stderr or e.stdout or "").strip()
            sys.exit(f"Chrome failed rendering {out.name} (exit {e.returncode})" + (f":\n{detail}" if detail else "."))
    # Play wants a 32-bit PNG icon but rejects alpha in the feature graphic and screenshots.
    flatten = ["-background", "#09090b", "-alpha", "remove"]
    subprocess.run(["convert", str(out), *flatten, *(["-alpha", "on"] if alpha else ["-alpha", "off"]), f"{'PNG32' if alpha else 'PNG24'}:{out}"], check=True)


def main():
    captions = json.loads((STORE / "captions.json").read_text())
    shoot(STORE / "icon.svg", {}, (512, 512), OUTPUT / "icon.png", alpha=True)
    for locale, text in captions.items():
        target = OUTPUT / locale
        shoot(STORE / "feature.html", {"eyebrow": text["featureEyebrow"], "tagline": text["tagline"], "subtitle": text["featureSubtitle"]}, (1024, 500), target / "feature-graphic.png")
        for device, spec in DEVICES.items():
            for index, screen in enumerate(text["screens"], 1):
                capture = CAPTURES / device / locale / f"{screen['name']}.png"
                if not capture.exists():
                    sys.exit(f"Missing {capture}; run ./gradlew recordRoborazziDebug first.")
                query = {"eyebrow": screen["eyebrow"], "title": screen["title"], "screen": capture.as_uri(), **spec["layout"]}
                shoot(STORE / "frame.html", query, spec["size"], target / device / f"{index:02d}-{screen['name']}.png")
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
