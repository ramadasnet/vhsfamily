"""ffmpeg, ffprobe and libheif wrappers. Sources are local paths or http:// URLs served by the storage gateway."""

import json
import math
import select
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

# Seconds without any output after which a command counts as stuck.
STALL = 120
HDR_TRANSFERS = {"arib-std-b67", "smpte2084"}
# From HDR to the ordinary range that every screen shows right.
TONE_MAP = "zscale=t=linear:npl=203,format=gbrpf32le,tonemap=hable,zscale=p=bt709:t=bt709:m=bt709:r=tv,format=yuv420p"


def reading(source: str) -> list[str]:
    """ffmpeg options before an uploaded file: it may only open local files and the storage gateway, and never hangs on a dead connection."""
    network = ["-rw_timeout", "30000000", "-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_max_retries", "3"]
    return ["-protocol_whitelist", "file,http,tcp", *(network if source.startswith("http") else [])]


class MediaError(Exception):
    """A file that can't be read or a step that failed; the message has no file names or titles in it."""


def run(command: list[str], timeout: float = 900) -> bytes:
    """Runs a command and returns its stdout, raising MediaError with the end of stderr when it fails."""
    try:
        result = subprocess.run(command, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired as error:
        raise MediaError(f"{command[0]} timed out") from error
    if result.returncode:
        raise MediaError(f"{command[0]} failed: {result.stderr.decode(errors='replace')[-300:]}")
    return result.stdout


def stream(command: list[str], size: int, timeout: float) -> Iterator[bytes]:
    """Yields the stdout of a command in blocks of [size] bytes, raising MediaError when it fails, stalls or takes longer than [timeout]."""
    errors, deadline = b"", time.monotonic() + timeout

    def drain() -> None:  # Keeps reading, so a chatty command never blocks on a full pipe, but remembers only the end.
        nonlocal errors
        while block := process.stderr.read(4096):
            errors = (errors + block)[-300:]

    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0) as process:
        drainer = threading.Thread(target=drain, daemon=True)
        drainer.start()
        try:
            data = b""
            while True:
                left = deadline - time.monotonic()
                if left <= 0 or not select.select([process.stdout], [], [], min(STALL, left))[0]:
                    raise MediaError(f"{command[0]} timed out")
                block = process.stdout.read(size - len(data))
                if not block:
                    break
                data += block
                if len(data) == size:
                    yield data
                    data = b""
            process.wait(STALL)
        except subprocess.TimeoutExpired as error:
            raise MediaError(f"{command[0]} timed out") from error
        finally:
            process.kill()
            drainer.join()
    if process.returncode:
        raise MediaError(f"{command[0]} failed: {errors.decode(errors='replace')}")


def ffmpeg(*args: str, timeout: float = 900) -> bytes:
    return run(["ffmpeg", "-v", "error", "-nostdin", "-y", *args], timeout)


@dataclass
class Info:
    """What rendering and analysis need to know about a video. Width and height are as shown, after rotation."""

    duration: float
    width: int
    height: int
    hdr: bool
    interlaced: bool
    audio: bool
    keyframe_gap: float


def probe(source: str) -> Info:
    data = json.loads(run(["ffprobe", "-v", "error", *reading(source), "-show_streams", "-show_format", "-of", "json", source], 120))
    video = next((s for s in data["streams"] if s["codec_type"] == "video" and not s.get("disposition", {}).get("attached_pic")), None)
    # The sound of some phone videos goes on after the picture ends: only the part with a picture counts.
    lengths = []
    for value in (data["format"].get("duration"), (video or {}).get("duration")):
        try:
            length = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(length):
            lengths.append(length)
    duration = min(lengths, default=0)
    if not video or duration <= 0:
        raise MediaError("not a playable video")
    keys = run(["ffprobe", "-v", "error", *reading(source), "-select_streams", "v:0", "-skip_frame", "nokey", "-read_intervals", "%+12",
                "-show_entries", "frame=pts_time", "-of", "csv=p=0", source], 120).decode().replace(",", " ").split()
    times = [float(k) for k in keys if k != "N/A"]
    gap = (times[-1] - times[0]) / (len(times) - 1) if len(times) > 1 else 12.0
    # Only the display matrix counts: ffmpeg turns the picture by it, and ignores the old "rotate" tag.
    rotation = next((side["rotation"] for side in video.get("side_data_list", []) if "rotation" in side), 0)
    width, height = (video["height"], video["width"]) if abs(round(float(rotation))) % 180 == 90 else (video["width"], video["height"])
    return Info(duration, width, height, video.get("color_transfer") in HDR_TRANSFERS,
                video.get("field_order", "progressive") not in ("progressive", "unknown"),
                any(s["codec_type"] == "audio" for s in data["streams"]), gap)


def photo_to_jpeg(source: Path, target: Path) -> Path:
    """Decodes any photo upright to JPEG. HEIC goes through libheif: ffmpeg would silently return a single tile.

    [target] only appears once it is complete, and never when decoding fails."""
    with source.open("rb") as file:
        head = file.read(12)
    with tempfile.TemporaryDirectory(dir=target.parent) as folder:
        made = Path(folder) / target.name
        if head[4:8] == b"ftyp" and head[8:12] not in (b"avif", b"avis"):
            run(["heif-dec", "-q", "95", str(source), str(made)], 60)
            if not made.exists():  # Files with several images are written as name-1.jpg, name-2.jpg...
                made = made.with_name(f"{made.stem}-1{made.suffix}")
        else:
            ffmpeg("-i", str(source), "-frames:v", "1", "-q:v", "2", str(made), timeout=60)
        if not made.exists():
            raise MediaError("unreadable photo")
        made.rename(target)
    return target
