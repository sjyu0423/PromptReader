"""Resident, local-only Kokoro v1.0 synthesis over a private stdio pipe."""

import base64
import io
import json
import logging
import os
import resource
import sys
import wave
from contextlib import redirect_stdout

os.environ["ORT_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"
logging.disable(logging.CRITICAL)

LANGUAGES = {
    "a": ("en-us", "en-US"), "b": ("en-gb", "en-GB"), "e": ("es", "es"),
    "f": ("fr-fr", "fr-FR"), "h": ("hi", "hi"), "i": ("it", "it"),
    "p": ("pt-br", "pt-BR"),
}
MAX_FRAME_BYTES = 5 * 1024 * 1024


def reply(**frame):
    print(json.dumps(frame, separators=(",", ":")), flush=True)


def peak_mib():
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(rss / (2**20 if sys.platform == "darwin" else 1024), 1)


def main():
    try:
        with redirect_stdout(sys.stderr):
            import onnxruntime as ort
            ort.disable_telemetry_events()
            from kokoro_onnx import Kokoro
    except Exception:
        reply(error="dependencies")
        return

    try:
        with redirect_stdout(sys.stderr):
            options = ort.SessionOptions()
            options.log_severity_level = 3
            options.intra_op_num_threads = 4
            options.inter_op_num_threads = 1
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            session = ort.InferenceSession(sys.argv[1], sess_options=options, providers=["CPUExecutionProvider"])
            model = Kokoro.from_session(session, sys.argv[2])
            voices = {name: LANGUAGES[name[0]] for name in model.voices.files if name[:1] in LANGUAGES}
        if not voices:
            raise RuntimeError("Missing supported voice styles")
    except Exception:
        reply(error="model")
        return
    reply(voices=[{"id": name, "language": language[1]} for name, language in sorted(voices.items())])

    for line in sys.stdin:
        request_id = None
        try:
            request = json.loads(line)
            request_id = request["id"]
            voice = request["voice"]
            with redirect_stdout(sys.stderr):
                audio, sample_rate = model.create(request["text"], voice=voice, lang=voices[voice][0], speed=1.0)
                pcm = (audio.clip(-1, 1) * 32767).astype("<i2")
            if sample_rate != 24000 or not pcm.any() or pcm.nbytes + 44 > MAX_FRAME_BYTES:
                raise ValueError("Invalid waveform")
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                wav.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
                wav.writeframes(pcm.tobytes())
            reply(id=request_id, wav=base64.b64encode(output.getvalue()).decode("ascii"), peakMiB=peak_mib())
        except Exception:
            # Exceptions can contain the text or its pronunciation. Return a fixed diagnostic.
            reply(id=request_id, error="synthesis")


if __name__ == "__main__":
    main()
