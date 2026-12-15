#!/bin/sh
set -e
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
home="$root/artifacts/poster-node"

mkdir -p "$home"
cd "$home"
cp "$here/../package.json" package.json
npm i 2>&1 | tail -1
du -sh node_modules
