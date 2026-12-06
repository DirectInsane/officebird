#!/bin/sh
set -e
cd "$(dirname "$0")/.."
mkdir -p dist
rm -f dist/officebird.xpi
FILES="manifest.json LICENSE images/icon.svg background experiments options"
WINTAR=""
if [ -n "$SYSTEMROOT" ] && command -v cygpath >/dev/null 2>&1; then
  WINTAR="$(cygpath -u "$SYSTEMROOT")/System32/tar.exe"
fi
if command -v zip >/dev/null 2>&1; then
  zip -r -q dist/officebird.xpi $FILES -x '*.DS_Store'
elif [ -n "$WINTAR" ] && [ -x "$WINTAR" ]; then
  # Windows without zip: its own bsdtar writes zip archives (Git Bash's GNU tar does not).
  "$WINTAR" --format zip --exclude '*.DS_Store' -cf dist/officebird.xpi $FILES
else
  echo "build.sh needs zip (or tar.exe on Windows)" >&2
  exit 1
fi
echo "built dist/officebird.xpi"
