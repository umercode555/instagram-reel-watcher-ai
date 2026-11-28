#!/bin/bash
# Run the Companion server directly on your Mac/Linux computer (same idea as your old transcriber:
# your own home IP, so Instagram does not block it). First run installs what is missing.
set -e
cd "$(dirname "$0")/../backend"
command -v node   >/dev/null || { echo "Install Node first:   brew install node";   exit 1; }
command -v ffmpeg >/dev/null || { echo "Install ffmpeg first: brew install ffmpeg"; exit 1; }
command -v yt-dlp >/dev/null || { echo "Install yt-dlp first: brew install yt-dlp"; exit 1; }
[ -d node_modules ] || npm install
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created backend/.env. Open it, paste your GEMINI_API_KEY and GROQ_API_KEY, set APP_TOKEN, then run this again."
  exit 0
fi
yt-dlp -U >/dev/null 2>&1 || true      # keep the downloader fresh (Instagram changes often)
npm run local
