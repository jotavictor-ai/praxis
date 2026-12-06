#!/usr/bin/env python3
"""STT helper for Praxis voice capture (OpenAI API, no local model).

Reads an audio path and prints JSON: {"text": "...", "language": "pt"}.
Uses the same OpenAI key and STT model as the Hermes house (stt.provider:
openai). The key comes from OPENAI_API_KEY or, if absent, from the Hermes
.env file. The Node API owns upload validation, timeouts and temp-file cleanup.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

API_URL = "https://api.openai.com/v1/audio/transcriptions"
HERMES_ENV = Path(os.environ.get("HERMES_ENV_FILE", "/root/.hermes/.env"))


def fail(message: str, code: int) -> int:
    print(json.dumps({"error": message}, ensure_ascii=False), file=sys.stderr)
    return code


def load_api_key() -> str:
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if key:
        return key
    try:
        for line in HERMES_ENV.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("OPENAI_API_KEY="):
                return line.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return ""


def sniff_extension(path: Path) -> str:
    """multer uploads have no extension; OpenAI infers the format from it."""
    with path.open("rb") as fh:
        head = fh.read(16)
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "webm"
    if head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        return "wav"
    if head.startswith(b"OggS"):
        return "ogg"
    if head.startswith(b"ID3") or head[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "mp3"
    if head[4:8] == b"ftyp":
        return "mp4"
    return path.suffix.lstrip(".").lower() or "webm"


def build_multipart(fields: dict[str, str], filename: str, data: bytes) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        )
    parts.append(
        (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode()
        + data
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def main() -> int:
    if len(sys.argv) < 2:
        return fail("audio path is required", 2)

    audio_path = Path(sys.argv[1])
    if not audio_path.exists() or not audio_path.is_file():
        return fail("audio file not found", 2)

    api_key = load_api_key()
    if not api_key:
        return fail("OPENAI_API_KEY not available", 3)

    model = os.environ.get("FORJA_STT_MODEL", "gpt-4o-transcribe")
    timeout = float(os.environ.get("FORJA_STT_HTTP_TIMEOUT_S", "90"))

    try:
        body, content_type = build_multipart(
            {"model": model, "language": "pt", "response_format": "json"},
            f"audio.{sniff_extension(audio_path)}",
            audio_path.read_bytes(),
        )
        request = urllib.request.Request(
            API_URL,
            data=body,
            method="POST",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": content_type},
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:300]
        return fail(f"transcription failed: HTTP {exc.code} {detail}", 5)
    except Exception as exc:  # pragma: no cover - environment dependent
        return fail(f"transcription failed: {exc}", 5)

    text = str(payload.get("text") or "").strip()
    if not text:
        return fail("empty transcription", 4)
    print(json.dumps({"text": text, "language": "pt"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
