#!/bin/sh
# Runs compose-tests.js against a separate test Thunderbird (.dev-profile-ribbon, port
# 2831), restarting it when an experiment schema changed (Thunderbird keeps the old
# schema until restart). Prints the suite's JSON; exits 1 when a test failed.
# Runs on macOS and on Windows (Git Bash).
set -e
cd "$(dirname "$0")/../.."
export MARIONETTE_PORT=2831
PROFILE="$PWD/.dev-profile-ribbon"
STAMP=".dev-schema-$MARIONETTE_PORT"
case "$(uname -s)" in
  Darwin) DEFAULT_THUNDERBIRD=/Applications/Thunderbird.app/Contents/MacOS/thunderbird ;;
  MINGW*|MSYS*|CYGWIN*) DEFAULT_THUNDERBIRD="/c/Program Files/Mozilla Thunderbird/thunderbird.exe" ;;
  *) DEFAULT_THUNDERBIRD=thunderbird ;;
esac
THUNDERBIRD="${THUNDERBIRD:-$DEFAULT_THUNDERBIRD}"
native_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s\n' "$1"; fi
}
sha1() {
  if command -v shasum >/dev/null 2>&1; then shasum; else sha1sum; fi
}

port_open() {
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$MARIONETTE_PORT" 2>/dev/null
  else
    node -e '
      const socket = require("net").connect(Number(process.argv[1]), "127.0.0.1");
      socket.setTimeout(1000, () => process.exit(1));
      socket.on("connect", () => { socket.destroy(); process.exit(0); });
      socket.on("error", () => process.exit(1));
    ' "$MARIONETTE_PORT"
  fi
}

start_thunderbird() {
  # Thunderbird 161 reads only MOZ_REMOTE_ALLOW_SYSTEM_ACCESS for Marionette chrome access;
  # older versions read the flag. Both are passed, on every platform.
  MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 "$THUNDERBIRD" -profile "$(native_path "$PROFILE")" -no-remote -marionette -remote-allow-system-access >/dev/null 2>&1 &
  for i in $(seq 1 60); do port_open && return 0; sleep 1; done
  echo "Thunderbird did not open port $MARIONETTE_PORT" >&2
  exit 1
}

stop_thunderbird() {
  node scripts/dev/marionette.mjs --quit >/dev/null 2>&1 || true
  for i in $(seq 1 30); do port_open || break; sleep 1; done
  sleep 2
}

if [ ! -d "$PROFILE" ]; then
  mkdir -p "$PROFILE"
  grep -v '"marionette.port"' scripts/dev/user.js > "$PROFILE/user.js"
  echo "user_pref(\"marionette.port\", $MARIONETTE_PORT);" >> "$PROFILE/user.js"
fi

scripts/build.sh
port_open || start_thunderbird
node scripts/dev/marionette.mjs scripts/dev/compose-setup.js >/dev/null
node scripts/dev/marionette.mjs --install-xpi "$(native_path "$PWD/dist/officebird.xpi")" >/dev/null

SCHEMA_HASH=$(cat experiments/*/schema.json | sha1 | cut -d' ' -f1)
if [ "$(cat "$STAMP" 2>/dev/null)" != "$SCHEMA_HASH" ]; then
  echo "schema changed: restarting the test Thunderbird"
  stop_thunderbird
  start_thunderbird
  echo "$SCHEMA_HASH" > "$STAMP"
fi

OUTPUT=$(MARIONETTE_SCRIPT_TIMEOUT=600000 node scripts/dev/marionette.mjs scripts/dev/compose-tests.js)
# printf, not echo: sh's echo expands backslashes in error texts and breaks the JSON.
printf '%s\n' "$OUTPUT"
printf '%s\n' "$OUTPUT" | node -e '
  const result = JSON.parse(require("fs").readFileSync(0, "utf8"));
  process.exit(result && Array.isArray(result.failed) && result.failed.length === 0 ? 0 : 1);
'
