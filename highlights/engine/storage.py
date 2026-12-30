"""Reads and writes R2 through the gateway the Worker puts in front of the container. No keys or internet access in here."""

import json
import os
import tempfile
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

GATEWAY = os.environ.get("STORAGE_URL", "http://media.r2")
# The gateway takes at most 100 MiB per request, and R2 wants equal parts of at least 5 MiB.
PART = 32 * 1024 * 1024


def url(key: str) -> str:
    return f"{GATEWAY}/{quote(key)}"


def download(key: str, target: Path) -> Path:
    """Copies a file once. It is written in a folder of its own, so a file that exists is always complete."""
    if not target.exists():
        with tempfile.TemporaryDirectory(dir=target.parent) as folder:
            partial = Path(folder) / target.name
            with urlopen(url(key), timeout=120) as response, partial.open("wb") as file:
                while block := response.read(1 << 20):
                    file.write(block)
            partial.rename(target)
    return target


def call(method: str, address: str, body: bytes | None = b"", timeout: float = 300) -> dict:
    headers = {"Content-Type": "application/octet-stream"} if body is not None else {}
    with urlopen(Request(address, body, headers, method=method), timeout=timeout) as response:
        return json.loads(response.read() or b"{}")


def upload(source: Path, key: str, content_type: str) -> None:
    upload_id = call("POST", f"{url(key)}?uploads&type={quote(content_type, '')}")["uploadId"]
    target = f"{url(key)}?uploadId={quote(upload_id, '')}"
    try:
        parts = []
        with source.open("rb") as file:
            while block := file.read(PART):
                parts.append(call("PUT", f"{target}&partNumber={len(parts) + 1}", block))
        call("POST", target, json.dumps(parts).encode())
    except BaseException:
        try:
            call("DELETE", target, None, timeout=30)
        except Exception:
            pass
        raise
