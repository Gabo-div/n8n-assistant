import base64
import subprocess
import tempfile
from pathlib import Path

MAX_DIMENSION = 1024
MAX_BYTES = 25 * 1024 * 1024
TIMEOUT_SECONDS = 300


class MediaError(ValueError):
    pass


def parse_media_query(params) -> tuple[int, int]:
    try:
        return int(params["chat_id"]), int(params["message_id"])
    except (KeyError, ValueError):
        raise MediaError("chat_id and message_id must be integers") from None


def action_for(kind: str | None) -> str | None:
    if kind in ("photo", "image"):
        return "image"
    if kind in ("voice", "audio"):
        return "transcript"
    return None


def whisper_text(output: str) -> str:
    return " ".join(output.split())


def _run(command: list[str]) -> str:
    try:
        result = subprocess.run(command, capture_output=True, check=False, stdin=subprocess.DEVNULL, timeout=TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        raise MediaError(f"{command[0]} took longer than {TIMEOUT_SECONDS} seconds") from None
    if result.returncode != 0:
        raise MediaError(f"{command[0]} failed: {result.stderr.decode(errors='replace').strip()[:200]}")
    return result.stdout.decode(errors="replace")


def render_image(data: bytes) -> dict:
    with tempfile.TemporaryDirectory() as work:
        source, target = Path(work, "source"), Path(work, "preview.jpg")
        source.write_bytes(data)
        scale = f"scale='min({MAX_DIMENSION},iw)':'min({MAX_DIMENSION},ih)':force_original_aspect_ratio=decrease"
        _run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-frames:v", "1", "-vf", scale, "-q:v", "4", str(target)])
        return {"kind": "image", "mime": "image/jpeg", "data": base64.b64encode(target.read_bytes()).decode()}


def transcribe(data: bytes, model: str, language: str) -> dict:
    with tempfile.TemporaryDirectory() as work:
        source, wav = Path(work, "source"), Path(work, "audio.wav")
        source.write_bytes(data)
        _run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(wav)])
        text = whisper_text(_run(["whisper-cli", "-m", model, "-l", language, "-nt", "-np", "-f", str(wav)]))
        if not text:
            raise MediaError("The voice note has no recognizable speech")
        return {"kind": "transcript", "text": text}
