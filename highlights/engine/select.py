"""Chooses moments and writes the cut list: the only input the renderer needs, and what a re-edit changes."""

import math
from collections import Counter

from .moment import Moment

FPS = 30
# Seconds per scene and fade length for each mood, as in the apps.
MOODS = {"warm": (3.5, 0.7), "upbeat": (2.5, 0.4), "nostalgic": (3.5, 0.7), "calm": (5.0, 1.0)}
CARD_SECONDS = 2.5


def plain_score(moment: Moment) -> float:
    """What the plain algorithms alone think of a moment, roughly 0 to 1."""
    m = moment.metrics
    sound = min(1.0, max(0.0, (m["loudness"] + 50) / 40))
    movement = min(1.0, m["motion"] / 0.08)
    return 0.35 * m["quality"] + 0.2 * m["face"] + 0.15 * min(1.0, m["face_area"] * 8) + 0.15 * movement + 0.15 * sound - 0.5 * m["dark"]


def score(moment: Moment, judge_weight: float = 0.0) -> float:
    """Blends the judge's opinion in, when a model is configured and answered."""
    plain = plain_score(moment)
    return plain if "keep" not in moment.judged else (1 - judge_weight) * plain + judge_weight * moment.judged["keep"]


def shortlist(moments: list[Moment], limit: int) -> list[Moment]:
    """The most promising moments to show the judge, spread over the album so one long tape can't take every place."""
    rank: Counter[str] = Counter()
    order = []
    for moment in sorted(moments, key=plain_score, reverse=True):
        order.append((plain_score(moment) - 0.03 * rank[moment.source], moment))
        rank[moment.source] += 1
    return [m for _, m in sorted(order, key=lambda o: o[0], reverse=True)[:limit]]


def similar(a: Moment, b: Moment) -> bool:
    return (a.hash ^ b.hash).bit_count() <= 10 and (a.kind == "photo" or b.kind == "photo" or a.source != b.source or abs(a.start - b.start) < 15)


def choose(moments: list[Moment], seconds: float, mood: str, judge_weight: float = 0.0) -> list[Moment]:
    """Best moments first, no near-duplicates, less from sources already used; returned in the order they happened."""
    pace, fade = MOODS[mood]
    count = max(1, math.ceil((seconds - CARD_SECONDS) / (pace - fade)))
    pool = [m for m in moments if m.metrics["dark"] < 0.8 and m.judged.get("junk", 0) < 0.6]
    chosen: list[Moment] = []
    used: Counter[str] = Counter()
    while pool and len(chosen) < count:
        best = max(pool, key=lambda m: score(m, judge_weight) - 0.12 * used[m.source])
        pool.remove(best)
        if not any(similar(best, other) for other in chosen):
            chosen.append(best)
            used[best.source] += 1
    return sorted(chosen, key=lambda m: (m.recorded_at is None, m.recorded_at or 0, m.source, m.start))


def cut_list(chosen: list[Moment], seconds: float, mood: str, title: str, subtitle: str = "", music: str | None = None, portrait: bool = False) -> dict:
    """Turns the chosen moments into scenes with exact frame counts, so picture and sound always have the same length."""
    if not chosen:
        raise ValueError("no usable moment")
    fade = round(MOODS[mood][1] * FPS)
    card = round(CARD_SECONDS * FPS)
    # Scenes overlap by one fade each, including the one with the title card.
    share = (round(seconds * FPS) - card) / len(chosen) + fade
    scenes: list[dict] = []
    for moment in chosen:
        longest = moment.duration if moment.kind == "video" else MOODS[mood][0] * 1.5
        frames = max(2 * fade + 2, int(min(share, longest * FPS)))
        previous = scenes[-1] if scenes else None
        if previous and previous["source"] == moment.source and previous["kind"] == moment.kind == "video":
            reached = previous["start"] + previous["frames"] / FPS
            if previous["start"] < moment.start <= reached + 1 / FPS:
                # The next seconds of the same video: go on instead of fading into the same picture.
                previous["frames"] += frames - fade
                continue
        scenes.append({"source": moment.source, "kind": moment.kind, "start": round(moment.start, 3), "frames": frames,
                       "focus": [round(f, 3) for f in moment.focus], "caption": ""})
    return {"width": 1080 if portrait else 1920, "height": 1920 if portrait else 1080, "mood": mood, "title": title, "subtitle": subtitle,
            "card": card, "fade": fade, "music": music, "scenes": scenes}
