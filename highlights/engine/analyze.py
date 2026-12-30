"""Plain-algorithm analysis: sharpness, light, movement, faces, loudness and speech. No data leaves the container."""

import contextlib
import tempfile
from typing import Callable, TypeVar

import cv2
import numpy as np
import onnxruntime

from .media import TONE_MAP, Info, MediaError, probe, reading, stream
from .moment import Moment

T = TypeVar("T")

WIDTH = 640
WINDOW = 5.0
cv2.setNumThreads(1)


def small(width: int, height: int) -> tuple[int, int]:
    """The even size to measure at, with the long edge at WIDTH: upright pictures cost and score like wide ones."""
    scale = WIDTH / max(width, height)
    return max(2, round(width * scale / 2) * 2), max(2, round(height * scale / 2) * 2)


def new_face_detector() -> cv2.FaceDetectorYN:
    """Finds where faces are. It has no notion of who they belong to."""
    return cv2.FaceDetectorYN.create("/models/yunet.onnx", "", (WIDTH, WIDTH), 0.7)


def frame_metrics(image: np.ndarray, faces: cv2.FaceDetectorYN) -> dict:
    """Same quality formula as the Android app (sharpness, exposure, contrast), plus the largest face."""
    grey = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    height, width = grey.shape
    sharpness = min(1.0, float(cv2.Laplacian(grey, cv2.CV_64F).var()) / 500)
    exposure = 1 - abs(float(grey.mean()) / 255 - 0.5) * 2
    contrast = min(1.0, float(grey.std()) / 64)
    faces.setInputSize((width, height))
    found = faces.detect(image)[1]
    face = max(found, key=lambda f: f[2] * f[3]) if found is not None else None
    tiny = cv2.resize(grey, (9, 8), interpolation=cv2.INTER_AREA)
    bits = (tiny[:, :-1] > tiny[:, 1:]).flatten()
    return {
        "quality": 0.4 * sharpness + 0.25 * exposure + 0.2 * contrast,
        "dark": float(grey.mean()) < 18,
        "faces": 0 if found is None else len(found),
        "face_area": 0.0 if face is None else float(face[2] * face[3]) / (width * height),
        "focus": (0.5, 0.5) if face is None else (float(np.clip((face[0] + face[2] / 2) / width, 0, 1)), float(np.clip((face[1] + face[3] / 2) / height, 0, 1))),
        "hash": int(sum(1 << i for i, bit in enumerate(bits) if bit)),
        "thumb": cv2.resize(grey, (64, 36), interpolation=cv2.INTER_AREA).astype(np.int16),
    }


def read_media(source: str, info: Info, measure: Callable[[np.ndarray], T]) -> tuple[list[float], list[T], np.ndarray]:
    """Small frames about once a second, and mono sound, in one pass: reading from storage takes longer than decoding.

    Dense keyframes are used alone, as decoding 4K in full costs ten times more. Each decoded frame is passed straight
    to [measure] and discarded so long tapes never pile raw frames up in memory."""
    width, height = small(info.width, info.height)
    keyframes = info.keyframe_gap <= 2.1
    step = max(1.0, info.keyframe_gap) if keyframes else 1.0
    filters = [f"fps={1 / step:.5f}", *(["bwdif=mode=0"] if info.interlaced else []), f"scale={width}:{height}", *([TONE_MAP] if info.hdr else [])]
    with tempfile.NamedTemporaryFile(suffix=".pcm") as sound:
        command = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-threads", "1", *reading(source), *(["-skip_frame", "nokey"] if keyframes else []), "-i", source,
                   "-map", "0:v:0", "-vf", ",".join(filters), "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
                   *(["-map", "0:a:0", "-t", str(info.duration), "-ac", "1", "-ar", "16000", "-f", "s16le", sound.name] if info.audio else [])]
        # A slow core needs up to ten seconds for one second of 4K, so the limit grows with the video.
        with contextlib.closing(stream(command, width * height * 3, 900 + 10 * info.duration)) as raw:
            frames = [measure(np.frombuffer(data, np.uint8).reshape(height, width, 3)) for data in raw]
        audio = np.fromfile(sound.name, np.int16).astype(np.float32) / 32768
    if not frames:
        raise MediaError("no frame could be decoded")
    return [index * step for index in range(len(frames))], frames, audio


def speech_probability(audio: np.ndarray) -> np.ndarray:
    """Silero VAD: how likely someone is speaking, for every 32 ms."""
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = onnxruntime.InferenceSession("/models/silero_vad.onnx", options, providers=["CPUExecutionProvider"])
    state, context, result = np.zeros((2, 1, 128), np.float32), np.zeros(64, np.float32), []
    for start in range(0, len(audio) - 511, 512):
        chunk = audio[start:start + 512]
        output, state = session.run(None, {"input": np.concatenate([context, chunk])[None], "state": state, "sr": np.array(16000, np.int64)})
        context = chunk[-64:]
        result.append(float(output[0][0]))
    return np.array(result, np.float32)


def quiet_start(speech: np.ndarray, start: float, latest: float) -> float:
    """Moves a cut up to a second so it doesn't begin in the middle of a word."""
    if not len(speech):
        return start
    options = [start + offset / 10 for offset in range(-10, 11) if 0 <= start + offset / 10 <= latest]
    return min(options or [start], key=lambda t: (speech[min(len(speech) - 1, int(t / 0.032))] > 0.5, abs(t - start)))


def analyze_video(source: str, key: str, recorded_at: int | None = None) -> list[Moment]:
    """Splits a video into five-second windows and measures each one."""
    info, detector = probe(source), new_face_detector()
    seconds, frames, audio = read_media(source, info, lambda image: frame_metrics(image, detector))
    speech = speech_probability(audio)
    window, moments = min(WINDOW, info.duration), []
    for index in range(max(1, int(info.duration // window))):
        start = index * window
        inside = [i for i, s in enumerate(seconds) if start <= s < start + window] or [min(range(len(seconds)), key=lambda i: abs(seconds[i] - start))]
        group = [frames[i] for i in inside]
        sound = audio[int(start * 16000):int((start + window) * 16000)]
        talk = speech[int(start / 0.032):int((start + window) / 0.032)]
        moves = [float(np.abs(a["thumb"] - b["thumb"]).mean()) / 255 for a, b in zip(group, group[1:])]
        best = max(group, key=lambda f: (f["face_area"], f["quality"]))
        moments.append(Moment(key, "video", quiet_start(speech, start, info.duration - window), window, best["focus"], {
            "quality": float(np.mean([f["quality"] for f in group])),
            "face": float(np.mean([f["faces"] > 0 for f in group])),
            "face_area": float(np.mean([f["face_area"] for f in group])),
            "motion": float(np.mean(moves)) if moves else 0.0,
            "loudness": float(20 * np.log10(np.sqrt(np.mean(sound**2)) + 1e-5)) if len(sound) else -100.0,
            "speech": float(np.mean(talk > 0.5)) if len(talk) else 0.0,
            "dark": float(np.mean([f["dark"] for f in group])),
        }, best["hash"], recorded_at))
    return moments


def analyze_photo(path: str, key: str, recorded_at: int | None = None) -> Moment:
    image = cv2.imread(path, cv2.IMREAD_REDUCED_COLOR_4)
    if image is None:
        raise MediaError("unreadable photo")
    image = cv2.resize(image, small(image.shape[1], image.shape[0]), interpolation=cv2.INTER_AREA)
    frame = frame_metrics(image, new_face_detector())
    return Moment(key, "photo", 0.0, 0.0, frame["focus"], {
        "quality": frame["quality"], "face": float(frame["faces"] > 0), "face_area": frame["face_area"],
        "motion": 0.0, "loudness": -100.0, "speech": 0.0, "dark": float(frame["dark"]),
    }, frame["hash"], recorded_at)
