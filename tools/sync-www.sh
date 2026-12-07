#!/bin/sh
# Copy the runtime files into www/ (Capacitor webDir). Whitelist of dev dirs excluded, so new runtime dirs/files (strings/, ...) go in automatically.
set -e
cd "$(dirname "$0")/.."
rm -rf www && mkdir www
for f in * .nojekyll; do
  case "$f" in www|android|node_modules|tests|tools|refs|docs|CLAUDE.md|package.json|package-lock.json|capacitor.config.json) continue;; esac
  [ -e "$f" ] && cp -r "$f" www/
done
rm -rf www/assets/raw   # raw art (git-ignored source of assets/gl)
ls www
