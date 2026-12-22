#!/usr/bin/env bash
# Plays every level and checks its answers. With --draw, redraws the animated lessons instead.
# Uses the game's own copy of Node in .farm/bin.
cd "$(dirname "$0")/.." || exit 1
node=$(ls bin/node 2>/dev/null || command -v node || ls -t ~/.vscode-server/cli/servers/*/server/node ~/.vscode-server/bin/*/node 2>/dev/null | head -1)
[ -n "$node" ] || { echo "Can't find Node. It should be in .farm/bin/node."; exit 1; }
if [ "$1" = --draw ]; then shift; exec "$node" tools/build_pictures.js "$@"; fi
exec "$node" tools/test_levels.js "$@"
