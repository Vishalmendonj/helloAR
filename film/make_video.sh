#!/usr/bin/env bash
# Builds mile40.mp4 from rendered frames + synthesized soundtrack.
# usage: ./make_video.sh <frames_dir> <out.mp4>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
frames="${1:?frames dir}"
out="${2:-$here/mile40.mp4}"
wav="$(mktemp --suffix=.wav)"
python3 "$here/audio.py" "$wav"
ffmpeg -hide_banner -loglevel error -y \
  -framerate 24 -i "$frames/f_%04d.png" -i "$wav" \
  -c:v libx264 -preset slow -crf 24 -tune grain -pix_fmt yuv420p -movflags +faststart \
  -c:a aac -b:a 192k -shortest "$out"
rm -f "$wav"
echo "wrote $out"
