#!/usr/bin/env python3
"""
Deterministic frame blur (Laplacian variance) & exposure analyzer using numpy.
Reads grayscale PGM frames from a directory extracted by FFmpeg.
"""
import argparse
import glob
import json
import os
import numpy as np


def read_pgm(path):
    with open(path, "rb") as f:
        magic = f.readline().strip()
        if magic != b"P5":
            raise ValueError("Expected binary P5 PGM")
        line = f.readline()
        while line.startswith(b"#"):
            line = f.readline()
        w, h = map(int, line.split())
        maxval = int(f.readline().strip())
        data = np.frombuffer(f.read(w * h), dtype=np.uint8).reshape((h, w)).astype(np.float32)
        if maxval > 0 and maxval != 255:
            data = data * (255.0 / maxval)
        return data


def laplacian_variance(img):
    # 3x3 discrete Laplacian kernel: [[0,1,0],[1,-4,1],[0,1,0]]
    center = img[1:-1, 1:-1]
    lap = (
        img[:-2, 1:-1]
        + img[2:, 1:-1]
        + img[1:-1, :-2]
        + img[1:-1, 2:]
        - 4.0 * center
    )
    return float(np.var(lap))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames-dir", required=True)
    args = parser.parse_args()

    paths = sorted(glob.glob(os.path.join(args.frames_dir, "*.pgm")))
    if not paths:
        print(json.dumps({"frameCount": 0, "avgBlurScore": None, "avgLuma": None}))
        return

    blurs = []
    lumas = []
    for p in paths[:24]:
        img = read_pgm(p)
        blurs.append(laplacian_variance(img))
        lumas.append(float(np.mean(img)))

    print(json.dumps({
        "frameCount": len(blurs),
        "avgBlurScore": round(float(np.mean(blurs)), 2),
        "minBlurScore": round(float(np.min(blurs)), 2),
        "avgLuma": round(float(np.mean(lumas)), 2),
        "minLuma": round(float(np.min(lumas)), 2),
        "maxLuma": round(float(np.max(lumas)), 2),
    }))


if __name__ == "__main__":
    main()
