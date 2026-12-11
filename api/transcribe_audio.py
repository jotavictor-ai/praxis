#!/usr/bin/env python3
"""STT helper for Praxis voice capture (Gemini API paga, no local model).

Reads an audio path and prints JSON: {"text": "...", "language": "pt"}.
Uses the same Gemini API key and transcription model as the Hermes house
(`gemini-3.5-transcribe`). The key comes from GEMINI_API_KEY or, if absent,
from `/root/.hermes/secrets/gemini-api.env` (or HERMES_ENV_FILE).
The Node API owns upload validation, timeouts and temp-file cleanup.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

GEMINI_SECRET_ENV = Path(os.environ.get("GEMINI_ENV_FILE", "/root/.hermes/secrets/gemini-api.env"))
HERMES_ENV = Path(os.environ.get("HERMES_ENV_FILE", "/root/.hermes/.env"))

MIME_BY_EXT = {
    "webm": "audio/webm",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "oga": "audio/ogg",
    "opus": "audio/ogg",
    "mp3": "audio/mpeg",
    "mp4": "audio/mp4",
    "m4a": "audio/mp4",
    "aac": "audio/aac",
    "flac": "audio/flac",
}


def fail(message: str, code: int) -> int:
    print(json.dumps({"error": message}, ensure_ascii=False), file=sys.stderr)
    return code


def load_api_key() -> str:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        return key
    for env_path in (GEMINI_SECRET_ENV, HERMES_ENV):
        try:
            for line in env_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line.startswith("GEMINI_API_KEY="):
                    val = line.split("=", 1)[1].strip().strip("'\"")
                    if val:
                        return val
        except OSError:
            continue
    return ""


def sniff_extension(path: Path) -> str:
    """multer uploads have no extension; sniff magic bytes for MIME type."""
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


def main() -> int:
    if len(sys.argv) < 2:
        return fail("audio path is required", 2)

    audio_path = Path(sys.argv[1])
    if not audio_path.exists() or not audio_path.is_file():
        return fail("audio file not found", 2)

    api_key = load_api_key()
    if not api_key:
        return fail("GEMINI_API_KEY not available", 3)

    model = os.environ.get("FORJA_STT_MODEL", "gemini-3.5-transcribe").strip() or "gemini-3.5-transcribe"
    timeout = float(os.environ.get("FORJA_STT_HTTP_TIMEOUT_S", "90"))
    ext = sniff_extension(audio_path)
    mime_type = MIME_BY_EXT.get(ext, "audio/webm")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    body = json.dumps({
        "contents": [{
            "parts": [
                {
                    "text": (
                        "Transcreva exatamente o que foi falado neste áudio em português brasileiro. "
                        "Retorne somente o texto literal, sem comentários nem prefixos. "
                        "Se não houver fala audível, retorne vazio."
                    )
                },
                {
                    "inline_data": {
                        "mime_type": mime_type,
                        "data": base64.b64encode(audio_path.read_bytes()).decode("ascii"),
                    }
                },
            ]
        }],
        "generationConfig": {"temperature": 0},
    }).encode("utf-8")

    try:
        request = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:300].replace(api_key, "[REDACTED]")
        return fail(f"transcription failed: HTTP {exc.code} {detail}", 5)
    except Exception as exc:  # pragma: no cover - environment dependent
        return fail(f"transcription failed: {type(exc).__name__}", 5)

    parts = (((payload.get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
    if not text:
        return fail("empty transcription", 4)
    print(json.dumps({"text": text, "language": "pt"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
