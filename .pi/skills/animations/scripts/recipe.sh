#!/bin/sh
set -e
poster="$1"
from="${2:-1}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
step() { echo "== $1"; }
saved="$root/vault/Projects/art-poster-decompression/$(basename "$(pwd)")"
person="person-boxes.json jev.json names.json person-ways.json person-order.json shadow-boxes.json"
if [ -d "$saved" ]; then
  for f in $person; do [ -f "$f" ] || [ ! -f "$saved/$f" ] || cp "$saved/$f" .; done
  [ -f masks.npy ] || [ ! -f "$saved/masks.npy.gz" ] || gunzip -c "$saved/masks.npy.gz" > masks.npy
fi
from() { [ "$from" -le "$1" ]; }
paid() {
  echo "== paid: $1, up to $2 calls"
  [ "$PAID" = yes ] || { echo "stopped: rerun with PAID=yes after Scott clears it"; exit 4; }
}

if from 1; then
step "1 read: render the poster"
node "$here/render.js" "$poster" chrome.png > /dev/null
node "$here/render.js" "$poster" chrome-2x.png 2 > /dev/null

fi
if from 2; then
step "2 find objects"
[ -f masks.npy ] || node "$here/find.js" chrome.png masks.npy person-boxes.json

fi
if from 3; then
step "3 name objects"
[ -f names.json ] || node "$here/name.js" chrome.png masks.npy names.json

fi
if from 4; then
step "4 sort and 5 front-of graph"
node "$here/labels.js" chrome.png masks.npy names.json jev.json labels
node "$here/propose.js" "$poster" labels.png labels.json
node "$here/subject-names.js" "$poster" masks.npy names.json labels.json jev.json
[ -f shadow-boxes.json ] || paid "shadow boxes, Gemini 2.5 Pro" 1
[ -f shadow-boxes.json ] || node "$here/shadow-boxes.js" chrome.png labels.json shadow-boxes.json > /dev/null
node "$here/shadows.js" chrome.png masks.npy names.json labels 0.88 shadow-boxes.json
node "$here/labels.js" chrome.png masks.npy names.json jev.json labels
node "$here/order.js" masks.npy labels
node "$here/sort.js" "$poster" labels.png labels.json sorted.svg
node "$here/check-sorted.js" sorted.svg

fi
if from 6; then
step "6 camera"
node "$here/horizon.js" > /dev/null

fi
movers=$(node -e "console.log(Object.keys(JSON.parse(require('fs').readFileSync('person-ways.json', 'utf8'))).join(' '))")
if from 7; then
step "7 and 8 hidden parts"
set -- $movers
paid "hidden parts and empty street, Nano Banana" $(( $# * 12 ))
rm -f street.json
for mover in $movers; do
  rm -f "$mover-whole.json"
  node "$here/hidden.js" "$mover" | grep "^try"
  [ -f "$mover-whole.json" ] || { echo "$mover: no guess kept"; exit 3; }
done
node "$here/street.js" $movers | grep "try"
[ -f street.json ] || { echo "street: no clean street"; exit 3; }

fi
if from 9; then
step "9 rebake"
rm -rf rebake && mkdir rebake
for mover in $movers; do cp "$mover-aligned.png" "rebake/$mover.png"; done
cp street-aligned.png rebake/street.png
work="$(pwd)"
(cd "$root/apps/realness" && CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run poster -- "$work/rebake" | tail -1)

fi
if from 10; then
step "10 motion"
node "$here/motion.js" sorted.svg moving.svg person-ways.json

fi
if from 11; then
step "11 save"
mkdir -p "$saved"
cp "$poster" "$saved/poster.svg"
for f in $person sorted.svg moving.svg; do [ ! -f "$f" ] || cp "$f" "$saved/"; done
gzip -c masks.npy > "$saved/masks.npy.gz"
shasum -a 256 "$poster" | cut -d' ' -f1 > "$saved/poster.sha256"
echo "saved to $saved"

fi
