#!/usr/bin/env bash
# Renders resources/logo.svg to the 256x256 marketplace icon (needs ImageMagick).
set -euo pipefail
cd "$(dirname "$0")/.."
convert -background none -density 384 resources/logo.svg -resize 256x256 -depth 8 resources/icon.png
