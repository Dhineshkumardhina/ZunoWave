#!/usr/bin/env python3
"""
ZunoWave Local Whisper STT Worker.
Supports CPU (int8) and optional CUDA GPU (float16) without requiring GPU at startup.
Never downloads large model weights automatically unless --allow-download or WHISPER_ALLOW_DOWNLOAD=true.
"""
import argparse
import json
import os
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--language", default="auto")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--model", default="base")
    args = parser.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print(json.dumps({"error": "faster_whisper Python package is not installed."}))
        sys.exit(0)

    allow_download = os.environ.get("WHISPER_ALLOW_DOWNLOAD") == "true"
    local_only = not (allow_download or os.path.exists(args.model))

    device = args.device
    compute_type = "int8"
    if device == "auto":
        try:
            import torch  # type: ignore
            if torch.cuda.is_available():
                device = "cuda"
                compute_type = "float16"
            else:
                device = "cpu"
        except Exception:
            device = "cpu"

    try:
        model = WhisperModel(
            args.model,
            device=device,
            compute_type=compute_type,
            local_files_only=local_only,
        )
        lang_arg = None if args.language in ("auto", "") else args.language.split("-")[0]
        segments_iter, info = model.transcribe(
            args.audio,
            language=lang_arg,
            word_timestamps=True,
            vad_filter=True,
        )
        out_segments = []
        texts = []
        for seg in segments_iter:
            texts.append(seg.text.strip())
            out_segments.append({
                "start": round(seg.start, 3),
                "end": round(seg.end, 3),
                "text": seg.text.strip(),
                "confidence": round(min(1.0, max(0.0, float(getattr(seg, "avg_logprob", -0.3)) + 1.0)), 3),
                "words": [
                    {
                        "word": w.word.strip(),
                        "start": round(w.start, 3),
                        "end": round(w.end, 3),
                        "probability": round(float(w.probability), 3),
                    }
                    for w in (seg.words or [])
                ],
            })
        print(json.dumps({
            "detected_language": getattr(info, "language", lang_arg or "en"),
            "text": " ".join(texts).strip(),
            "segments": out_segments,
        }))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}))


if __name__ == "__main__":
    main()
