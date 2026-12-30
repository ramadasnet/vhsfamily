"""What the engine knows about a photo or a few seconds of video."""

from dataclasses import dataclass, field


@dataclass
class Moment:
    """A photo, or a window of a video, with the measurements that choose it."""

    source: str
    kind: str
    start: float
    duration: float
    focus: tuple[float, float]
    metrics: dict[str, float]
    hash: int
    recorded_at: int | None = None
    judged: dict[str, float] = field(default_factory=dict)
