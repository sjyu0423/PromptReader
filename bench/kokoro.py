"""Synthesize the M0 fixture in memory and report timing without playing audio."""

import argparse
import json
import math
import os
import resource
import sys
import time
import wave
from importlib.metadata import version
from pathlib import Path

os.environ["ORT_DISABLE_TELEMETRY"] = "1"

from kokoro_onnx import Kokoro


def quantiles(values):
    ordered = sorted(values)
    return {
        name: round(ordered[math.ceil(len(values) * share) - 1], 4)
        for name, share in (("median", 0.5), ("p95", 0.95))
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("voices")
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--sample-wav", type=Path, help="Optionally save the first sample for manual listening.")
    args = parser.parse_args()
    snippets = json.loads(Path(__file__).with_name("snippets.json").read_text())
    start = time.perf_counter()
    model = Kokoro(args.model, args.voices)
    initialization_ms = (time.perf_counter() - start) * 1000
    times = []
    durations = []
    for sentence in snippets * 3:
        start = time.perf_counter()
        audio, sample_rate = model.create(sentence, voice=args.voice, speed=1.0, lang="en-us")
        times.append((time.perf_counter() - start) * 1000)
        if not len(audio) or not audio.any():
            raise RuntimeError("Kokoro returned empty audio.")
        durations.append(len(audio) / sample_rate)
        if len(times) == 1 and args.sample_wav:
            samples = (audio.clip(-1, 1) * 32767).astype("<i2")
            with wave.open(str(args.sample_wav), "wb") as output:
                output.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
                output.writeframes(samples.tobytes())

    peak_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if sys.platform != "darwin":
        peak_rss *= 1024
    print(json.dumps({
        "kokoroOnnx": version("kokoro-onnx"),
        "onnxruntime": version("onnxruntime"),
        "voice": args.voice,
        "initializationMs": round(initialization_ms),
        "firstMs": round(times[0]),
        "sampleCount": len(times),
        "generationMsAfterFirst": quantiles(times[1:]),
        "sourceAudioSeconds": quantiles(durations),
        "generationOverPlaybackAt2x": quantiles([
            ms / 1000 / (duration / 2) for ms, duration in zip(times[1:], durations[1:])
        ]),
        "peakRssMiB": round(peak_rss / 2**20, 1),
    }, indent=2))


if __name__ == "__main__":
    main()
