import json
import re
import subprocess
import sys


def detect_scenes_and_silences(ffmpeg_path: str, input_path: str, threshold: float = 0.35):
    scene_cmd = [
        ffmpeg_path,
        "-hide_banner",
        "-i",
        input_path,
        "-vf",
        f"select='gt(scene,{threshold})',showinfo",
        "-f",
        "null",
        "-",
    ]
    scene_proc = subprocess.run(
        scene_cmd, capture_output=True, text=True, timeout=30, check=False
    )
    scene_times = []
    for match in re.finditer(r"pts_time:(\d+(?:\.\d+)?)", scene_proc.stderr):
        scene_times.append(round(float(match.group(1)), 3))

    silence_cmd = [
        ffmpeg_path,
        "-hide_banner",
        "-i",
        input_path,
        "-af",
        "silencedetect=noise=-35dB:d=0.4",
        "-f",
        "null",
        "-",
    ]
    silence_proc = subprocess.run(
        silence_cmd, capture_output=True, text=True, timeout=30, check=False
    )
    silences = []
    starts = [float(m.group(1)) for m in re.finditer(r"silence_start:\s*(\d+(?:\.\d+)?)", silence_proc.stderr)]
    ends = [float(m.group(1)) for m in re.finditer(r"silence_end:\s*(\d+(?:\.\d+)?)", silence_proc.stderr)]
    for idx, start in enumerate(starts):
        end = ends[idx] if idx < len(ends) else None
        silences.append({"startSec": round(start, 3), "endSec": round(end, 3) if end is not None else None})

    return {
        "sceneBoundariesSec": scene_times,
        "silentIntervals": silences,
    }


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: scene_detector.py <ffmpeg_path> <input_path>"}))
        sys.exit(1)
    result = detect_scenes_and_silences(sys.argv[1], sys.argv[2])
    print(json.dumps(result))
