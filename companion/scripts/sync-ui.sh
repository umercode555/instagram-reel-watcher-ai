#!/bin/bash
# Copies the shared web UI into the Chrome extension. Run after you change anything in /web.
set -e
cd "$(dirname "$0")/.."
rm -rf extension/ui && mkdir -p extension/ui
cp -r web/index.html web/mic.html web/css web/js web/fonts extension/ui/
echo "Extension UI updated."
