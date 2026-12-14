#!/usr/bin/env bash
# Encode a rendered master (see render.js) into the web files the site serves.
#
#   ./encode.sh tour <master.mp4> <out-dir>   # candidate portal tour, with voiceover, 1920x1080
#   ./encode.sh film <master.mp4> <out-dir> <name>   # silent enterprise film, 1600x900
#
# The tour gets <name>.mp4 (H.264, faststart), <name>.webm (VP9) and <name>-poster.jpg.
# A film gets <name>.mp4 and <name>.jpg only: for these flat, silent films VP9 came out
# no smaller than H.264, so a second format would only cost bytes. POSTER_AT sets the poster frame.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
kind="$1"; master="$2"; out="$3"; name="${4:-candidate-portal}"
mkdir -p "$out"
x264=(-c:v libx264 -preset slow -tune animation -profile:v high -pix_fmt yuv420p -movflags +faststart)
vp9=(-c:v libvpx-vp9 -b:v 0 -row-mt 1 -deadline good -cpu-used 2 -pix_fmt yuv420p)

if [ "$kind" = tour ]; then
  dur="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$master")"
  tmp="$(mktemp -d)"
  # The voiceover starts 0.4s in, as the captions file expects.
  ffmpeg -v error -y -i "$here/candidate-portal-vo.mp3" \
    -af "adelay=400|400,loudnorm=I=-16:TP=-1.5:LRA=11,apad" -t "$dur" -ar 48000 "$tmp/vo.wav"
  ffmpeg -v error -y -i "$master" -i "$tmp/vo.wav" -map 0:v -map 1:a "${x264[@]}" -crf 25 \
    -c:a aac -b:a 128k -shortest "$out/$name.mp4"
  ffmpeg -v error -y -i "$master" -i "$tmp/vo.wav" -map 0:v -map 1:a "${vp9[@]}" -crf 42 \
    -c:a libopus -b:a 96k -shortest "$out/$name.webm"
  ffmpeg -v error -y -ss 15 -i "$master" -frames:v 1 -vf scale=1280:-2 -q:v 4 "$out/$name-poster.jpg"
  rm -rf "$tmp"
else
  scale="scale=1600:900:flags=lanczos"
  ffmpeg -v error -y -i "$master" -an -vf "$scale" "${x264[@]}" -crf 26 "$out/$name.mp4"
  ffmpeg -v error -y -ss "${POSTER_AT:-6}" -i "$master" -frames:v 1 -vf "scale=1280:-2" -q:v 4 "$out/$name.jpg"
fi
ls -la "$out" | grep "$name"
