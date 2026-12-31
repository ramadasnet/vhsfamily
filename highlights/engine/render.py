"""Renders a cut list to an H.264 film in small, resumable pieces.

Every piece is its own file with an exact frame count. A restarted job skips the pieces that exist, and memory stays
near one piece instead of growing with the number of scenes."""

import os
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable

from .media import TONE_MAP, MediaError, ffmpeg, probe, reading, run
from .select import FPS

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
INK, RED = "0xE8E0CC", "0xE60914"
GRADES = {
    "warm": "colorchannelmixer=rr=1.06:gg=1.01:bb=0.92",
    "upbeat": "eq=contrast=1.06:saturation=1.15",
    "nostalgic": "colorchannelmixer=rr=0.854:rg=0.185:rb=0.045:gr=0.084:gg=0.925:gb=0.040:br=0.065:bg=0.128:bb=0.791",
    "calm": "eq=contrast=0.96:saturation=0.9",
}
# Photos use the full brightness range and old tapes other colours: without this, scenes would jump.
SAME_COLOURS = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
SOUND = ["-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2"]
# Seconds of music that have to be playable: repeating less than this would only be noise.
SHORTEST_MUSIC = 5


def piece(target: Path, *args: str) -> Path:
    """Runs ffmpeg into a temporary name first: a file that exists is always complete."""
    if not target.exists():
        partial = target.with_name(f"partial-{target.name}")
        ffmpeg(*args, str(partial))
        partial.rename(target)
    return target


def text(folder: Path, name: str, value: str, options: str) -> str:
    """A drawtext filter that reads its text from a file, so titles can't change the filter."""
    path = folder / f"{name}.txt"
    path.write_text(value)
    return f"drawtext=textfile={path}:expansion=none:fontcolor={INK}:{options}"


def wrap(value: str, width: int, lines: int) -> str:
    rows, row = [], ""
    for word in value.split():
        if row and len(row) + len(word) + 1 > width:
            rows.append(row)
            row = word
        else:
            row = f"{row} {word}".strip()
    rows.append(row)
    return "\n".join(rows[:lines])


def draft(folder: Path, cut: dict, index: int, source: str) -> Path:
    """One scene at final size, uncompressed enough to be cut again: fitted, toned down from HDR, graded and captioned."""
    scene, width, height, target = cut["scenes"][index], cut["width"], cut["height"], folder / f"scene-{index:03}.mkv"
    if target.exists():
        return target
    frames, seconds = scene["frames"], scene["frames"] / FPS
    x, y = scene["focus"]
    fit = f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=bicubic,crop={width}:{height}:(iw-ow)*{x}:(ih-oh)*{y}"
    tail = f"{GRADES[cut['mood']]},setsar=1"
    if scene["caption"]:
        fade, end = cut["fade"] / FPS, (frames - cut["fade"]) / FPS
        when = f"enable='between(t,{fade:.3f},{end:.3f})'"
        tail += (f",drawbox=x=55:y=ih-250:w=iw-110:h=170:color=black@0.48:t=fill:{when},drawbox=x=65:y=ih-225:w=5:h=125:color={RED}:t=fill:{when},"
                 + text(folder, f"caption-{index}", wrap(scene["caption"], (width - 165) // 21, 2), f"fontfile={FONT}:fontsize=38:line_spacing=10:x=100:y=h-215:{when}"))
    if scene["kind"] == "photo":
        move = f"zoompan=z='1+0.12*on/{frames}':x='(iw-iw/zoom)*{x}':y='(ih-ih/zoom)*{y}':d={frames}:s={width}x{height}:fps={FPS}"
        big = f"scale={width * 2}:{height * 2}:force_original_aspect_ratio=increase,crop={width * 2}:{height * 2}:(iw-ow)*{x}:(ih-oh)*{y}"
        silent = True
        inputs, video, sound = ["-i", source], f"{big},{move},{tail}", "anull"
    else:
        info = probe(source)
        inputs = [*reading(source), "-ss", str(scene["start"]), "-t", str(seconds + 0.5), "-i", source]
        silent = not info.audio
        square = "scale=iw*sar:ih,setsar=1"
        video = ",".join([*(["bwdif"] if info.interlaced else []), square, fit, *([TONE_MAP] if info.hdr else []), f"fps={FPS}", tail])
        sound = f"aresample=48000,apad,atrim=0:{seconds:.6f}"
    # The last frame repeats when a clip is a little short, so the count is always exact.
    video += f",{SAME_COLOURS},tpad=stop_mode=clone:stop={frames},trim=end_frame={frames},setpts=PTS-STARTPTS"
    if silent:
        inputs += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    return piece(target, *inputs, "-filter_complex", f"[0:v:0]{video}[v];[{int(silent)}:a:0]{sound}[a]", "-map", "[v]", "-map", "[a]",
                 "-frames:v", str(frames), "-t", f"{seconds:.6f}", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-g", "15", "-pix_fmt", "yuv420p", *SOUND)


def title_card(folder: Path, cut: dict) -> Path:
    width, height, seconds = cut["width"], cut["height"], cut["card"] / FPS
    draw = ",".join([
        f"drawbox=x=65:y=ih*0.36-8:w=100:h=8:color={RED}:t=fill",
        text(folder, "title", wrap(cut["title"], (width - 165) // 48, 3), f"fontfile={SERIF}:fontsize=78:line_spacing=14:x=65:y=h*0.4"),
        text(folder, "subtitle", wrap(cut["subtitle"], (width - 130) // 18, 2), f"fontfile={FONT}:fontsize=30:x=65:y=h*0.77-60"),
    ])
    return piece(folder / "card.mkv", "-f", "lavfi", "-i", f"color=0x0B090A:s={width}x{height}:r={FPS}", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-vf", draw,
                 "-frames:v", str(cut["card"]), "-t", f"{seconds:.6f}", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-g", "15", "-pix_fmt", "yuv420p", *SOUND)


def render(cut: dict, folder: Path, fetch: Callable[[str, str], str], output: Path, workers: int | None = None, progress: Callable[[float], None] = lambda _: None) -> Path:
    """Renders [cut]. [fetch] turns a source key and kind into something ffmpeg can open."""
    workers = workers or max(1, (os.cpu_count() or 2) // 2)
    fade, count = cut["fade"], len(cut["scenes"]) + 1
    encode = ["-an", "-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "60", "-pix_fmt", "yuv420p", "-threads", "2",
              "-video_track_timescale", "30000", "-color_range", "tv", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    done, lock = 0, threading.Lock()
    steps = max(1, 3 * count - 2)

    def advance(result: Path) -> Path:
        nonlocal done
        with lock:
            done += 1
            current = done
        progress(current / steps)
        return result

    # First, because a film whose music can't be played isn't worth rendering.
    total = (cut["card"] + sum(s["frames"] - fade for s in cut["scenes"])) / FPS
    song = music(folder, cut["music"], total, fetch) if cut["music"] else None

    with ThreadPoolExecutor(workers) as pool:
        scenes = [title_card(folder, cut), *pool.map(lambda i: advance(draft(folder, cut, i, fetch(cut["scenes"][i]["source"], cut["scenes"][i]["kind"]))), range(count - 1))]
        lengths = [cut["card"], *(s["frames"] for s in cut["scenes"])]

        def body(i: int) -> Path:
            first, last = 0 if i == 0 else fade, lengths[i] - (0 if i == count - 1 else fade)
            return advance(piece(folder / f"part-{i:03}-a.mp4", "-i", str(scenes[i]), "-vf", f"trim=start_frame={first}:end_frame={last},setpts=PTS-STARTPTS", *encode))

        def join(i: int) -> Path:
            tail = f"[0:v]trim=start_frame={lengths[i] - fade},setpts=PTS-STARTPTS,settb=AVTB,fps={FPS}[a];[1:v]trim=end_frame={fade},setpts=PTS-STARTPTS,settb=AVTB,fps={FPS}[b];"
            mix = f"[a][b]xfade=duration={fade / FPS:.6f}:offset=0,trim=end_frame={fade}[v]"
            return advance(piece(folder / f"part-{i:03}-b.mp4", "-i", str(scenes[i]), "-i", str(scenes[i + 1]), "-filter_complex", tail + mix, "-map", "[v]", *encode))

        bodies, joins = pool.map(body, range(count)), pool.map(join, range(count - 1))
        parts = sorted([*bodies, *joins])
    (folder / "parts.txt").write_text("".join(f"file '{p.name}'\n" for p in parts))
    sound = soundtrack(folder, cut, scenes, total, song)
    return piece(output, "-f", "concat", "-i", str(folder / "parts.txt"), "-i", str(sound), "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", "-map_metadata", "-1")


def music(folder: Path, key: str, total: float, fetch: Callable[[str, str], str]) -> Path:
    """The part of the music the film needs, decoded. A damaged file can end early without an error, so what came out is measured."""
    source, target = fetch(key, "music"), folder / "music.wav"
    try:
        piece(target, *reading(source), "-i", source, "-map", "0:a:0", "-t", f"{total:.6f}", *SOUND)
        seconds = float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(target)]))
    except (MediaError, ValueError) as error:
        raise MediaError("unusable music") from error
    if seconds < min(SHORTEST_MUSIC, total - 0.1):
        raise MediaError("unusable music")
    return target


def soundtrack(folder: Path, cut: dict, scenes: list[Path], total: float, song: Path | None) -> Path:
    """Original sound of every scene, crossfaded; music sits under it and ducks when people speak."""
    fade = cut["fade"] / FPS
    inputs = [arg for scene in scenes for arg in ("-i", str(scene))]
    graph, last = "", "0:a"
    for i in range(1, len(scenes)):
        graph += f"[{last}][{i}:a]acrossfade=d={fade:.6f}[s{i}];"
        last = f"s{i}"
    if song:
        # Starts again when it is shorter than the film.
        inputs += ["-stream_loop", "-1", "-i", str(song)]
        graph += (f"[{last}]asplit[voice][key];[{len(scenes)}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:{total:.6f},loudnorm=I=-20,aresample=48000,"
                  f"afade=t=in:d=0.5,afade=t=out:st={max(0, total - 2.5):.3f}:d=2.5[song];[song][key]sidechaincompress=threshold=0.03:ratio=8:attack=60:release=700[low];"
                  "[voice][low]amix=inputs=2:normalize=0[mix];")
        last = "mix"
    graph += f"[{last}]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad,atrim=0:{total:.6f}[out]"
    return piece(folder / "sound.m4a", *inputs, "-filter_complex", graph, "-map", "[out]", "-vn", "-c:a", "aac", "-b:a", "192k")


def check(film: Path, cut: dict) -> dict:
    """Confirms the finished film: exact frame count, and sound as long as the picture."""
    expected = cut["card"] + sum(s["frames"] - cut["fade"] for s in cut["scenes"])
    rows = run(["ffprobe", "-v", "error", "-count_packets", "-show_entries", "stream=codec_name,nb_read_packets,duration", "-of", "csv=p=0", str(film)]).decode().split()
    video, audio = (row.split(",") for row in rows[:2])
    result = {"frames": int(video[2]), "expected": expected, "video": float(video[1]), "audio": float(audio[1]), "bytes": film.stat().st_size}
    if result["frames"] != expected or abs(result["video"] - result["audio"]) > 0.05:
        raise ValueError(f"film does not match its cut list: {result}")
    return result
