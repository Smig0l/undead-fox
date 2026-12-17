#!/bin/sh
# Writes v.mp4 next to this script: 6 s of H.264 main@3.1 + AAC, fragmented
# (one moof per second), the kind of stream YouTube's TV player appends.
cd "$(dirname "$0")" && ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i testsrc=size=640x360:rate=25 -f lavfi -i sine=f=440:sample_rate=44100 -t 6 \
  -c:v libx264 -profile:v main -level 3.1 -pix_fmt yuv420p -g 25 -c:a aac -b:a 64k \
  -movflags frag_keyframe+empty_moov+default_base_moof -f mp4 v.mp4
