"""Runs inside the engine image: python3 -m unittest discover -s tests"""

import json
import tempfile
import threading
import time
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import urlopen

import cv2
import numpy as np

from engine import analyze, media, server, storage
from engine.analyze import analyze_photo, analyze_video, frame_metrics, new_face_detector, read_media
from engine.media import TONE_MAP, Info, MediaError, ffmpeg, photo_to_jpeg, probe, run, stream
from engine.moment import Moment
from engine.render import check, music, render, soundtrack
from engine.select import FPS, MOODS, choose, cut_list, shortlist

BASE = {"quality": 0.5, "face": 0.0, "face_area": 0.0, "motion": 0.0, "loudness": -100.0, "speech": 0.0, "dark": 0.0}


def moment(source="a", start=0.0, hash=0, kind="video", recorded_at=None, judged=None, **metrics):
    return Moment(source, kind, start, 5.0 if kind == "video" else 0.0, (0.5, 0.5), BASE | metrics, hash, recorded_at, judged or {})


class Selection(unittest.TestCase):
    def test_chronological_without_duplicates_or_junk(self):
        same = moment("b", hash=0b111, quality=0.6, recorded_at=2)
        moments = [moment("a", hash=0, quality=0.7, recorded_at=9), same, moment("c", hash=(1 << 40) - 1, recorded_at=1),
                   moment("d", hash=(1 << 63) - 1 << 1, judged={"keep": 1.0, "junk": 0.9})]
        self.assertEqual([m.source for m in choose(moments, 30, "warm", 0.5)], ["c", "a"])

    def test_judge_changes_the_choice_only_when_it_answered(self):
        plain, liked = moment("a", quality=0.8), moment("b", hash=(1 << 40) - 1, quality=0.4, judged={"keep": 1.0})
        self.assertEqual(choose([plain, liked], 4, "warm", 0.0)[0].source, "a")
        self.assertEqual(choose([plain, liked], 4, "warm", 0.8)[0].source, "b")

    def test_shortlist_leaves_room_for_every_source(self):
        tape = [moment("tape", start=i * 5, quality=0.6) for i in range(100)]
        self.assertIn("clip", {m.source for m in shortlist([*tape, moment("clip", quality=0.55)], 10)})

    def test_neighbouring_moments_become_one_scene(self):
        cut = cut_list([moment("a", 5), moment("a", 10), moment("a", 40), moment("b", 45)], 30, "warm", "T")
        self.assertEqual([(s["source"], s["start"]) for s in cut["scenes"]], [("a", 5), ("a", 40), ("b", 45)])
        self.assertGreater(cut["scenes"][0]["frames"], cut["scenes"][1]["frames"])

    def test_neighbouring_moments_are_not_dropped_when_shortened(self):
        chosen = [moment("a", i * 5.0) for i in range(18)]
        cut = cut_list(chosen, 60, "warm", "T")
        self.assertEqual([s["start"] for s in cut["scenes"]], [i * 5.0 for i in range(18)])
        # Four consecutive full-length windows merge in pairs without drifting past later starts.
        full = cut_list([moment("a", i * 5.0) for i in range(4)], 30, "warm", "T")
        self.assertEqual([s["start"] for s in full["scenes"]], [0.0, 10.0])
        for m in [moment("a", i * 5.0) for i in range(4)]:
            self.assertTrue(any(s["start"] <= m.start < s["start"] + s["frames"] / FPS for s in full["scenes"]))

    def test_choose_fills_target_length_for_every_mood(self):
        pool = [moment(f"clip-{i}", hash=(i * 0x9E3779B97F4A7C15) & ((1 << 56) - 1), recorded_at=i) for i in range(40)]
        for mood in MOODS:
            chosen = choose(pool, 60, mood)
            cut = cut_list(chosen, 60, mood, "T")
            duration = (cut["card"] + sum(s["frames"] - cut["fade"] for s in cut["scenes"])) / FPS
            self.assertGreaterEqual(duration, 58.5, mood)
            self.assertLessEqual(duration, 60.0, mood)

    def test_length_is_exact(self):
        for mood in ("warm", "upbeat", "calm"):
            cut = cut_list([moment(str(i)) for i in range(12)], 40, mood, "T")
            self.assertLessEqual(cut["card"] + sum(s["frames"] - cut["fade"] for s in cut["scenes"]), 40 * 30)
            self.assertTrue(all(s["frames"] > 2 * cut["fade"] for s in cut["scenes"]))


class Films(unittest.TestCase):
    """Renders awkward formats for real: 4K HDR, rotated, interlaced non-square VHS, silent, HEIC and damaged files."""

    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.folder = folder = Path(cls.temporary.name)
        tone = ["-f", "lavfi", "-i", "sine=f=440:d=6"]
        ffmpeg("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24000/1001:d=6", *tone, "-c:v", "libx264", "-preset", "ultrafast", "-g", "24", "-c:a", "aac", str(folder / "plain.mp4"))
        ffmpeg("-display_rotation", "90", "-i", str(folder / "plain.mp4"), "-c", "copy", str(folder / "rotated.mp4"))
        ffmpeg("-i", str(folder / "plain.mp4"), "-an", "-c", "copy", str(folder / "silent.mp4"))
        ffmpeg("-f", "lavfi", "-i", "testsrc2=s=3840x2160:r=30:d=3", "-vf", "format=yuv420p10le", "-c:v", "libx265", "-preset", "ultrafast",
               "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc", "-tag:v", "hvc1", str(folder / "hdr.mov"))
        ffmpeg("-f", "lavfi", "-i", "testsrc2=s=720x576:r=50:d=6", *tone, "-vf", "interlace,setsar=16/15", "-flags", "+ildct+ilme", "-c:v", "mpeg2video", "-b:v", "5M", "-c:a", "mp2", str(folder / "vhs.mpg"))
        ffmpeg("-f", "lavfi", "-i", "testsrc2=s=4032x3024:d=1", "-frames:v", "1", str(folder / "photo.jpg"))
        ffmpeg("-i", str(folder / "plain.mp4"), "-f", "lavfi", "-i", "sine=d=20", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", str(folder / "long-sound.mp4"))
        (folder / "broken.mp4").write_bytes((folder / "plain.mp4").read_bytes()[:2000])

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def test_every_format_renders_to_an_exact_film_and_resumes(self):
        names = ["plain.mp4", "rotated.mp4", "silent.mp4", "hdr.mov", "vhs.mpg", "photo.jpg"]
        moments = [moment(n, kind="photo" if n.endswith("jpg") else "video", start=0.5) for n in names]
        cut = cut_list(moments, 24, "nostalgic", "Grandma's 80th: 100% \\ 'fun' %{pts}", "Lisbon", music="plain.mp4")
        cut["scenes"][0]["caption"] = "It's [here]; a:b,c"
        work = self.folder / "work"
        work.mkdir()
        fetch = lambda key, _: str(self.folder / key)
        steps: list[float] = []
        film = render(cut, work, fetch, self.folder / "film.mp4", workers=2, progress=steps.append)
        self.assertEqual(steps[-1], 1.0)
        first = check(film, cut)
        colours = run(["ffprobe", "-v", "error", "-select_streams", "v", "-skip_frame", "nokey", "-show_entries", "frame=pix_fmt,color_range,color_space", "-of", "default=nk=1:nw=1", str(film)])
        self.assertEqual(set(colours.decode().split()), {"yuv420p", "tv", "bt709"})
        stamps = {p.name: p.stat().st_mtime_ns for p in work.glob("scene-*.mkv")}
        film.unlink()
        (work / "part-002-b.mp4").unlink()
        self.assertEqual(check(render(cut, work, fetch, film, workers=2), cut)["frames"], first["frames"])
        self.assertEqual(stamps, {p.name: p.stat().st_mtime_ns for p in work.glob("scene-*.mkv")})

    def test_music_fills_the_film_whatever_its_length(self):
        fetch = lambda key, _: str(self.folder / key)
        cut = cut_list([moment("silent.mp4", start=s) for s in (0.0, 2.0)] + [moment("photo.jpg", kind="photo")], 12, "calm", "Quiet")
        length = (cut["card"] + sum(s["frames"] - cut["fade"] for s in cut["scenes"])) / FPS
        for name, codec, seconds in (("short.mp3", "libmp3lame", 6), ("long.m4a", "aac", 40), ("song.flac", "flac", 6), ("song.wav", "pcm_s16le", 6)):
            ffmpeg("-f", "lavfi", "-i", f"sine=f=330:d={seconds}", "-ac", "1", "-ar", "22050", "-c:a", codec, str(self.folder / name))
            with self.subTest(name), tempfile.TemporaryDirectory() as work:
                sound = soundtrack(Path(work), cut, self.quiet_scenes(Path(work), cut), length, music(Path(work), name, length, fetch))
                samples = np.frombuffer(ffmpeg("-i", str(sound), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"), np.int16).astype(float)
                self.assertAlmostEqual(len(samples) / 8000, length, delta=0.05)
                # Heard from the start until it fades out, also after a short one started again.
                for second in range(1, int(length - 2.5)):
                    self.assertGreater(np.sqrt((samples[second * 8000:(second + 1) * 8000] ** 2).mean()), 300, f"silent at {second} s")

    def quiet_scenes(self, folder: Path, cut: dict) -> list[Path]:
        made = []
        for index, frames in enumerate([cut["card"], *(s["frames"] for s in cut["scenes"])]):
            made.append(folder / f"quiet-{index}.wav")
            ffmpeg("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", str(frames / FPS), str(made[-1]))
        return made

    def test_unusable_music_stops_the_film_before_any_scene_is_made(self):
        ffmpeg("-f", "lavfi", "-i", "sine=d=30", "-c:a", "aac", str(self.folder / "whole.m4a"))
        (self.folder / "cut-off.m4a").write_bytes((self.folder / "whole.m4a").read_bytes()[:20000])
        ffmpeg("-f", "lavfi", "-i", "sine=d=1", str(self.folder / "blip.mp3"))
        (self.folder / "noise.mp3").write_bytes(np.random.default_rng(1).integers(0, 255, 50000, np.uint8).tobytes())
        for name in ("cut-off.m4a", "blip.mp3", "noise.mp3", "silent.mp4"):
            cut = cut_list([moment("plain.mp4", start=0.5), moment("photo.jpg", kind="photo")], 10, "warm", "Song", music=name)
            with self.subTest(name), tempfile.TemporaryDirectory() as work:
                with self.assertRaisesRegex(MediaError, "^unusable music$"):
                    render(cut, Path(work), lambda key, _: str(self.folder / key), Path(work) / "film.mp4")
                self.assertEqual(list(Path(work).glob("scene-*")), [])

    def test_analysis_measures_video_and_photo(self):
        windows = analyze_video(str(self.folder / "plain.mp4"), "k")
        self.assertEqual(len(windows), 1)
        self.assertGreater(windows[0].metrics["loudness"], -40)
        self.assertTrue(np.isfinite(list(windows[0].metrics.values())).all())
        self.assertEqual(analyze_photo(str(self.folder / "photo.jpg"), "p").kind, "photo")

    def test_rotated_video_is_measured_upright(self):
        rotated, upright = str(self.folder / "rotated.mp4"), str(self.folder / "upright.mp4")
        ffmpeg("-i", rotated, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-g", "24", "-c:a", "copy", upright)
        self.assertEqual((probe(rotated).width, probe(rotated).height), (720, 1280))
        self.assertEqual(read_media(rotated, probe(rotated), lambda image: image.shape)[1][0], (640, 360, 3))
        turned, plain = analyze_video(rotated, "k")[0], analyze_video(upright, "k")[0]
        self.assertAlmostEqual(turned.metrics["quality"], plain.metrics["quality"], delta=0.01)
        self.assertLessEqual((turned.hash ^ plain.hash).bit_count(), 3)

    def test_read_media_streams_frames_without_buffering(self):
        detector = new_face_detector()
        raw_frames = [np.full((360, 640, 3), 40 + i * 50, np.uint8) for i in range(4)]
        events: list[str] = []

        def fake_stream(command, size, timeout):
            for index, frame in enumerate(raw_frames):
                events.append(f"yield-{index}")
                yield frame.tobytes()

        def measure(image: np.ndarray) -> dict:
            events.append(f"measure-{len(events) // 2}")
            return frame_metrics(image, detector)

        info = Info(4.0, 1280, 720, False, False, False, 1.0)
        with patch.object(analyze, "stream", side_effect=fake_stream):
            seconds, metrics, _ = read_media("unused.mp4", info, measure)
        self.assertEqual(events, ["yield-0", "measure-0", "yield-1", "measure-1", "yield-2", "measure-2", "yield-3", "measure-3"])
        self.assertEqual(seconds, [0.0, 1.0, 2.0, 3.0])
        expected = [frame_metrics(frame, detector) for frame in raw_frames]
        for got, want in zip(metrics, expected):
            self.assertAlmostEqual(got["quality"], want["quality"])
            self.assertEqual((got["dark"], got["hash"]), (want["dark"], want["hash"]))

    def test_hdr_and_interlaced_analysis_applies_tonemap_and_deinterlace(self):
        hdr, vhs = str(self.folder / "hdr.mov"), str(self.folder / "vhs.mpg")
        hdr_info, vhs_info = probe(hdr), probe(vhs)
        self.assertTrue(hdr_info.hdr and not hdr_info.interlaced)
        self.assertTrue(vhs_info.interlaced and not vhs_info.hdr)
        seen: list[list[str]] = []
        original = analyze.stream

        def capture(command, size, timeout):
            seen.append(command)
            return original(command, size, timeout)

        with patch.object(analyze, "stream", side_effect=capture):
            hdr_luma = read_media(hdr, hdr_info, lambda image: float(image.mean()))[1]
            vhs_windows = analyze_video(vhs, "vhs")
        hdr_vf = seen[0][seen[0].index("-vf") + 1]
        vhs_vf = seen[1][seen[1].index("-vf") + 1]
        self.assertIn(TONE_MAP, hdr_vf)
        self.assertLess(hdr_vf.index("scale="), hdr_vf.index("zscale="))
        self.assertIn("bwdif=mode=0", vhs_vf)
        self.assertLess(vhs_vf.index("bwdif=mode=0"), vhs_vf.index("scale="))
        # Tone-mapped HLG is substantially brighter than raw unmapped 10-bit HLG.
        self.assertGreater(float(np.mean(hdr_luma)), 170)
        self.assertTrue(np.isfinite(list(vhs_windows[0].metrics.values())).all())

    def test_old_rotate_tag_is_ignored_like_ffmpeg_does(self):
        tagged = self.folder / "tagged.mkv"
        ffmpeg("-i", str(self.folder / "plain.mp4"), "-c", "copy", "-metadata:s:v", "rotate=90", str(tagged))
        self.assertEqual((probe(str(tagged)).width, probe(str(tagged)).height), (1280, 720))

    def test_tiled_heic_decodes_whole(self):
        heic = self.folder / "tiled.heic"
        try:
            run(["heif-enc", "-q", "50", "--cut-tiles", "512", str(self.folder / "photo.jpg"), "-o", str(heic)])
        except MediaError:
            self.skipTest("no HEVC encoder for libheif in this image")
        info = probe_size(photo_to_jpeg(heic, self.folder / "heic.jpg"))
        self.assertEqual(info, (4032, 3024))

    def test_sound_longer_than_the_picture_is_ignored(self):
        source = str(self.folder / "long-sound.mp4")
        info = probe(source)
        self.assertAlmostEqual(info.duration, 6, delta=0.1)
        _, _, audio = read_media(source, info, lambda _: None)
        self.assertAlmostEqual(len(audio) / 16000, info.duration, delta=0.25)

    def test_damaged_file_is_an_error_not_a_crash(self):
        with self.assertRaises(MediaError):
            probe(str(self.folder / "broken.mp4"))

    def test_non_numeric_ffprobe_duration_raises_media_error(self):
        payload = json.dumps({
            "format": {"duration": "N/A"},
            "streams": [{"codec_type": "video", "width": 1280, "height": 720, "duration": "N/A"}],
        }).encode()
        with patch.object(media, "run", return_value=payload), self.assertRaises(MediaError):
            probe("missing.mp4")


class Streams(unittest.TestCase):
    """Commands whose output is read while they run."""

    def read(self, script: str, timeout: float = 30) -> list[bytes]:
        return list(stream(["sh", "-c", script], 4, timeout))

    def test_blocks_are_whole_and_a_loud_command_does_not_block(self):
        self.assertEqual(self.read("printf 12; head -c 2000000 /dev/zero >&2; printf 345678; printf 9"), [b"1234", b"5678"])

    def test_failing_midway_is_an_error_with_its_reason(self):
        with self.assertRaisesRegex(MediaError, "bad data"):
            self.read("printf 12345678; echo bad data >&2; exit 3")

    def test_stalled_or_endless_command_is_stopped(self):
        started = time.monotonic()
        with patch.object(media, "STALL", 0.3):
            for script in ("printf 1234; exec sleep 30", "printf 1234; exec >&-; exec sleep 30"):
                with self.assertRaisesRegex(MediaError, "timed out"):
                    self.read(script)
        with self.assertRaisesRegex(MediaError, "timed out"):
            self.read("exec yes", 0.3)
        self.assertLess(time.monotonic() - started, 10)

    def test_reader_that_stops_early_is_not_an_error(self):
        blocks = stream(["yes"], 4, 30)
        self.assertEqual(next(blocks), b"y\ny\n")
        blocks.close()


class Storage(BaseHTTPRequestHandler):
    """The storage gateway in miniature: slow enough for parallel reads to overlap."""

    files: dict[str, bytes] = {}
    reads: Counter = Counter()
    aborts: list[str] = []
    fail_on: set[str] = set()

    def reply(self, data: bytes) -> None:
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        for start in range(0, len(data), 1 << 16):
            self.wfile.write(data[start:start + (1 << 16)])
            time.sleep(0.005)

    def do_GET(self) -> None:
        self.reads[self.path] += 1
        self.reply(self.files[self.path])

    def do_PUT(self) -> None:
        data = self.rfile.read(int(self.headers["Content-Length"]))
        if "PUT" in self.fail_on:
            self.send_error(500)
            return
        self.files[urlsplit(self.path).path] = data
        self.reply(b"{}")

    def do_POST(self) -> None:
        self.rfile.read(int(self.headers["Content-Length"]))
        if "COMPLETE" in self.fail_on and "uploadId=" in self.path:
            self.send_error(500)
            return
        self.reply(b'{"uploadId": "u"}')

    def do_DELETE(self) -> None:
        self.aborts.append(self.path)
        if "DELETE" in self.fail_on:
            self.send_error(500)
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, *_: object) -> None:
        pass


class Jobs(unittest.TestCase):
    """Jobs that share one container and its files."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.work = Path(temporary.name)
        gateway = ThreadingHTTPServer(("127.0.0.1", 0), Storage)
        threading.Thread(target=gateway.serve_forever, daemon=True).start()
        self.addCleanup(gateway.server_close)
        self.addCleanup(gateway.shutdown)
        for target, name, value in ((server, "WORK", self.work), (storage, "GATEWAY", f"http://127.0.0.1:{gateway.server_port}")):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        Storage.files, Storage.reads, Storage.aborts, Storage.fail_on = {}, Counter(), [], set()

    def photo(self, value: int) -> bytes:
        noise = np.random.default_rng(value).integers(0, 40, (1500, 2000, 3), np.uint8)
        return cv2.imencode(".jpg", noise + np.uint8(value))[1].tobytes()

    def test_parallel_readers_of_one_photo_share_one_complete_copy(self):
        Storage.files["/p"] = self.photo(100)
        with ThreadPoolExecutor(8) as pool:
            sizes = set(pool.map(lambda _: cv2.imread(server.fetch("p", "photo")).shape, range(8)))
        self.assertEqual((sizes, Storage.reads["/p"]), ({(1500, 2000, 3)}, 1))

    def test_parallel_downloads_never_mix(self):
        Storage.files["/p"] = self.photo(100)
        with ThreadPoolExecutor(4) as pool:
            copies = list(pool.map(lambda _: storage.download("p", self.work / "copy").read_bytes(), range(4)))
        self.assertEqual(set(copies), {Storage.files["/p"]})
        self.assertEqual([p.name for p in self.work.iterdir()], ["copy"])

    def test_failed_photo_is_not_kept(self):
        for start in (b"not a photo at all", b"\0\0\0\x18ftypheic broken"):
            Storage.files["/bad"] = start
            for _ in range(2):
                with self.assertRaises(MediaError):
                    server.fetch("bad", "photo")
            self.assertEqual([p.name for p in self.work.iterdir()], [server.local("bad").name])
            server.local("bad").unlink()

    def test_failed_upload_aborts_multipart_upload(self):
        payload = self.work / "clip.bin"
        payload.write_bytes(b"hello world")
        for failure in ({"PUT"}, {"COMPLETE"}, {"PUT", "DELETE"}):
            Storage.aborts, Storage.fail_on = [], failure
            with self.assertRaises(HTTPError) as raised:
                storage.upload(payload, "out/clip.bin", "application/octet-stream")
            self.assertEqual(raised.exception.code, 500)
            self.assertEqual(Storage.aborts, ["/out/clip.bin?uploadId=u"])

    def test_stills_of_two_jobs_stay_apart(self):
        shades = {"dark": 20, "light": 200}
        for name, value in shades.items():
            Storage.files[f"/{name}"] = self.photo(value)
        def stills(name: str) -> list[str]:
            return server.stills({"output": f"out/{name}", "moments": [{"kind": "photo", "source": name}] * 6}, None)["keys"]
        with ThreadPoolExecutor(2) as pool:
            made = dict(zip(shades, pool.map(stills, shades)))
        for name, value in shades.items():
            self.assertEqual(made[name], [f"out/{name}/still-{i:03}.jpg" for i in range(6)])
            for key in made[name]:
                self.assertAlmostEqual(cv2.imdecode(np.frombuffer(Storage.files[f"/{key}"], np.uint8), 1).mean(), value + 20, delta=5)
        self.assertEqual(len(list(self.work.iterdir())), 4)  # Two photos and their JPEGs: no stills are left.

    def test_a_job_read_while_it_ends_is_always_whole(self):
        def operation(job: dict, progress) -> dict:
            for step in range(20):
                progress(step / 20)
            if job["fail"]:
                raise MediaError("no")
            return {"value": 1}

        engine = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=engine.serve_forever, daemon=True).start()
        self.addCleanup(engine.server_close)
        self.addCleanup(engine.shutdown)
        address = f"http://127.0.0.1:{engine.server_port}/jobs/"

        def follow(index: int) -> dict:
            body = json.dumps({"op": "test", "fail": index % 2}).encode()
            with urlopen(f"{address}{index}", body) as response:
                self.assertEqual(response.status, 202)
            while True:
                with urlopen(f"{address}{index}") as response:
                    status = json.load(response)
                if status["state"] != "running":
                    return status

        with patch.dict(server.OPERATIONS, test=operation), patch.dict(server.jobs), ThreadPoolExecutor(8) as pool:
            for index, status in enumerate(pool.map(follow, range(100))):
                self.assertEqual((status["state"], "error" in status, "result" in status), ("failed", True, False) if index % 2 else ("done", False, True))
                self.assertLessEqual({"seconds", "cpuSeconds", "memoryMb", "progress"}, status.keys())
        with self.assertRaises(HTTPError) as missing:
            urlopen(f"{address}unknown")
        self.assertEqual(missing.exception.code, 404)


def probe_size(path: Path) -> tuple[int, int]:
    return tuple(int(v) for v in run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(path)]).decode().strip().split(","))


if __name__ == "__main__":
    unittest.main()
