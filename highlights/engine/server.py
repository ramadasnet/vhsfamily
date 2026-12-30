"""HTTP server of the container. The Worker posts a job and polls it; a job never outlives its container.

POST /jobs/<id> {"op": "analyze" | "stills" | "choose" | "render", ...} starts it (again is harmless), GET /jobs/<id> tells how far it is."""

import json
import os
import resource
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .analyze import analyze_photo, analyze_video
from .media import TONE_MAP, MediaError, ffmpeg, photo_to_jpeg, probe, reading
from .moment import Moment
from .render import check, render
from .select import choose, cut_list, shortlist
from .storage import download, upload, url

WORK = Path(os.environ.get("WORK_DIR", "/tmp/work"))
CORES = os.cpu_count() or 2
fetching: dict[str, threading.Lock] = {}


def local(key: str) -> Path:
    return WORK / sha256(key.encode()).hexdigest()[:24]


def fetch(key: str, kind: str) -> str:
    """Videos are read in ranges straight from storage; photos and music are small enough to copy."""
    if kind == "video":
        return url(key)
    with fetching.setdefault(key, threading.Lock()):  # Several threads and jobs may want the same file: only the first one gets it.
        copy = download(key, local(key))
        if kind == "music":
            return str(copy)
        jpeg = copy.with_suffix(".jpg")
        return str(jpeg if jpeg.exists() else photo_to_jpeg(copy, jpeg))


def analyze(job: dict, progress) -> dict:
    """Measures every file. An unreadable one is skipped and counted: it must not cost the family its film."""
    done, skipped, lock = 0, [], threading.Lock()

    def one(file: dict) -> list:
        nonlocal done
        try:
            if file["kind"] == "photo":
                result = [analyze_photo(fetch(file["key"], "photo"), file["key"], file.get("recordedAt"))]
            else:
                result = analyze_video(url(file["key"]), file["key"], file.get("recordedAt"))
        except (MediaError, OSError) as error:
            skipped.append({"key": file["key"], "error": str(error)[:200]})
            result = []
        with lock:
            done += 1
            progress(done / len(job["files"]))
        return result

    with ThreadPoolExecutor(CORES) as pool:
        moments = [asdict(m) | {"hash": str(m.hash)} for group in pool.map(one, job["files"]) for m in group]
    best = shortlist([to_moment(m) for m in moments], job.get("judgeLimit", 0))
    wanted = {(m.source, m.start) for m in best}
    return {"moments": moments, "skipped": skipped, "shortlist": [i for i, m in enumerate(moments) if (m["source"], m["start"]) in wanted]}


def to_moment(data: dict) -> Moment:
    return Moment(**data | {"hash": int(data["hash"]), "focus": tuple(data["focus"])})


def choice(job: dict, progress) -> dict:
    """The cut list, without words: the Worker adds the title and captions before it asks for the render."""
    moments = choose([to_moment(m) for m in job["moments"]], job["seconds"], job["mood"], job.get("judgeWeight", 0.0))
    return {"cut": cut_list(moments, job["seconds"], job["mood"], job["title"], music=job.get("music"), portrait=job.get("portrait", False))}


def stills(job: dict, progress) -> dict:
    """One small picture per moment: all a model ever gets to see."""
    def one(item: tuple[int, dict]) -> str:
        index, m = item
        target = Path(folder) / f"still-{index:03}.jpg"
        fit = "scale=768:768:force_original_aspect_ratio=decrease"
        if m["kind"] == "photo":
            ffmpeg("-i", fetch(m["source"], "photo"), "-vf", fit, "-q:v", "4", str(target))
        else:
            source = url(m["source"])
            tone = f"{TONE_MAP}," if probe(source).hdr else ""
            # Jumps to the nearest keyframe: decoding up to the exact frame of a 4K video costs far more.
            ffmpeg(*reading(source), "-noaccurate_seek", "-ss", str(m["start"] + m["duration"] / 2), "-i", source, "-map", "0:v:0", "-vf", tone + fit, "-frames:v", "1", "-q:v", "4", str(target))
        key = f"{job['output']}/{target.name}"
        upload(target, key, "image/jpeg")
        return key

    with tempfile.TemporaryDirectory(dir=WORK) as folder, ThreadPoolExecutor(CORES) as pool:
        return {"keys": list(pool.map(one, enumerate(job["moments"])))}


def film(job: dict, progress) -> dict:
    folder = WORK / sha256(json.dumps(job["cut"], sort_keys=True).encode()).hexdigest()[:24]
    folder.mkdir(parents=True, exist_ok=True)
    path = render(job["cut"], folder, fetch, folder / "film.mp4", progress=progress)
    result = check(path, job["cut"])
    upload(path, job["output"], "video/mp4")
    return result


OPERATIONS = {"analyze": analyze, "stills": stills, "choose": choice, "render": film}
jobs: dict[str, dict] = {}
guard = threading.Lock()  # Held for every change or copy of a job: its own threads change it while requests read it.


def update(status: dict, **changes: object) -> None:
    with guard:
        status.update(changes)


def cpu_seconds() -> float:
    return sum(u.ru_utime + u.ru_stime for u in (resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)))


def memory_used() -> int:
    values = {line.split(":")[0]: int(line.split()[1]) for line in Path("/proc/meminfo").read_text().splitlines()}
    return (values["MemTotal"] - values["MemAvailable"]) // 1024


def work(job_id: str, job: dict) -> None:
    status, start, cpu, finished = jobs[job_id], time.monotonic(), cpu_seconds(), threading.Event()

    def watch() -> None:
        while not finished.wait(0.5):
            update(status, memoryMb=max(status["memoryMb"], memory_used()))

    threading.Thread(target=watch, daemon=True).start()
    try:
        outcome = {"state": "done", "result": OPERATIONS[job["op"]](job, lambda part: update(status, progress=round(part, 3)))}
    except Exception as error:  # The Worker decides whether to try again; it needs an answer whatever went wrong.
        outcome = {"state": "failed", "error": f"{type(error).__name__}: {error}"[:500]}
    finished.set()
    update(status, **outcome, seconds=round(time.monotonic() - start, 2), cpuSeconds=round(cpu_seconds() - cpu, 2))


class Handler(BaseHTTPRequestHandler):
    def answer(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path == "/health":
            return self.answer(200, {"cores": CORES, "memoryMb": memory_used()})
        with guard:
            job = dict(jobs.get(self.path.removeprefix("/jobs/"), {}))
        self.answer(200 if job else 404, job or {"error": "unknown job"})

    def do_POST(self) -> None:
        job_id = self.path.removeprefix("/jobs/")
        job = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if job.get("op") not in OPERATIONS:
            return self.answer(400, {"error": "unknown operation"})
        with guard:
            if jobs.get(job_id, {}).get("state") not in ("running", "done"):
                jobs[job_id] = {"state": "running", "progress": 0.0, "memoryMb": 0}
                threading.Thread(target=work, args=(job_id, job), daemon=True).start()
            state = jobs[job_id]["state"]
        self.answer(202, {"state": state})

    def log_message(self, *_: object) -> None:
        """No access log: keys would end up in it."""


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
