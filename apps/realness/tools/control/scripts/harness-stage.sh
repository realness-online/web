#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/../../.." && pwd)"
env="${1:?usage: harness-stage.sh local|development|production}"
node "$project/tools/control/scripts/ship-stage.js" --env "$env"
. "$project/lib/output.sh"
out="$OUT"
tar czf "$out/realness-harness.tar.gz" --owner=0 --group=0 --numeric-owner \
  --no-mac-metadata --no-xattrs -C "$out/ship" .
shasum -a 256 "$out/realness-harness.tar.gz" > "$out/realness-harness.manifest"
echo "staged $out/realness-harness.tar.gz"
[ "${HARNESS_ONLY:-}" = 1 ] && exit 0
apps="$(cd "$project/.." && pwd)"
app_files() {
  for dir in */; do
    dir="${dir%/}"
    [ "$dir" = artifacts ] && continue
    if [ -n "$(git -C "$dir" ls-files --cached --others --exclude-standard | head -1)" ]; then
      git -C "$dir" ls-files -z --cached --others --exclude-standard |
        while IFS= read -r -d '' file; do
          if [ -f "$dir/$file" ]; then printf '%s\0' "./$dir/$file"; fi
        done
    else
      find "./$dir" -type f -not -name .DS_Store -print0
    fi
  done | grep -zvE '(^|/)(\.env[^/]*|[^/]*\.pem)$'
}
(cd "$apps" && app_files) |
  tar czf "$out/realness-apps.tar.gz" --owner=0 --group=0 --numeric-owner --no-mac-metadata --no-xattrs \
    -C "$apps" --null -T -
echo "staged $out/realness-apps.tar.gz (read-only reference at /apps)"
