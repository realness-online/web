#!/usr/bin/env bash
set -euo pipefail

ROOT="${ROOT:-/opt/fc}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$REPO/lib/output.sh"
. "$REPO/lib/build-tree.sh"
TREE="${TREE:-$ROOT/template-tree}"
IMG="${IMG:-$ROOT/template.ext4}"
SIZE="${SIZE:-4G}"
MIN_FREE_GIB="${MIN_FREE_GIB:-7}"
STAGE="${STAGE:-full}"
HARNESS_TAR="${HARNESS_TAR:-$OUT/realness-harness.tar.gz}"
GUEST_SRC="${GUEST_SRC:-$REPO/server/halo/guest}"
RUNS="${RUNS_DIR:-$OUT}"
RUN="$RUNS/template-$(date -u +%Y%m%dT%H%M%SZ)"

case "$(uname -m)" in
  x86_64) UBUNTU_ARCH=amd64; NODE_ARCH=x64 ;;
  aarch64 | arm64) UBUNTU_ARCH=arm64; NODE_ARCH=arm64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
UBUNTU_BASE="ubuntu-base-24.04.3-base-$UBUNTU_ARCH.tar.gz"
TREE_SITTER=v0.27.1
NODE_VERSION="v24.21.0"
NODE="node-$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
NVIM_VERSION="v0.12.6"
NVIM_ARCH="$([ "$UBUNTU_ARCH" = amd64 ] && echo x86_64 || echo arm64)"
DOOM_COMMIT="59cdaa32ae933469bb6a1fb3cadee8a988c15968"
EDITORS=/opt/editors

[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
mkdir -p "$RUN"
exec > >(tee "$RUN/build.log") 2>&1

log() { printf '\n==> %s\n' "$*"; }

tree_remove
rm -f "$IMG.new"
free_gib=$(df -BG --output=avail "$ROOT" | tail -1 | tr -dc 0-9)
[ "$free_gib" -ge "$MIN_FREE_GIB" ] || {
  echo "only ${free_gib}G free in $ROOT; a build needs ${MIN_FREE_GIB}G" >&2
  exit 1
}

log "stage=$STAGE, tree=$TREE, image=$IMG ($SIZE)"

UBUNTU_BASE_URL="https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release"
NODE_URL="https://nodejs.org/dist/$NODE_VERSION"

fetch() {
  local url="$1" file="$2"
  [ -f "$ROOT/$file" ] && return 0
  log "$file"
  curl -fsSL -o "$ROOT/$file" "$url/$file"
}

fetch "$UBUNTU_BASE_URL" "$UBUNTU_BASE"
(cd "$ROOT" && curl -fsSL "$UBUNTU_BASE_URL/SHA256SUMS" | grep "$UBUNTU_BASE\$" | sha256sum -c -)
fetch "$NODE_URL" "$NODE"
(cd "$ROOT" && curl -fsSL "$NODE_URL/SHASUMS256.txt" | grep "$NODE\$" | sha256sum -c -)

tree_remove
mkdir -p "$TREE"
tar xzf "$ROOT/$UBUNTU_BASE" -C "$TREE"
printf '  %s unpacked: %s\n' "$UBUNTU_BASE" "$(du -sh "$TREE" | cut -f1)"

log "boot config"
echo realness > "$TREE/etc/hostname"
printf '# root: Firecracker passes root=/dev/vda rw on the cmdline\nLABEL=models /models ext4 ro,nosuid,nodev,nofail,x-systemd.device-timeout=1s 0 0\n' > "$TREE/etc/fstab"
mkdir -p "$TREE/models"
: > "$TREE/etc/resolv.conf"

printf '#!/bin/sh\nexit 101\n' > "$TREE/usr/sbin/policy-rc.d"
chmod 0755 "$TREE/usr/sbin/policy-rc.d"

install -m 0755 "$GUEST_SRC/fcnet-setup.sh" "$TREE/usr/local/bin/fcnet-setup.sh"
install -m 0755 "$GUEST_SRC/realness-net-up" "$TREE/usr/local/bin/realness-net-up"
install -m 0755 "$GUEST_SRC/realness-agent.js" "$TREE/usr/local/bin/realness-agent"
install -m 0755 "$GUEST_SRC/realness-pty.js" "$TREE/usr/local/bin/realness-pty"
install -m 0755 "$GUEST_SRC/realness-chat.js" "$TREE/usr/local/bin/realness-chat"
install -m 0644 "$GUEST_SRC/realness-chat.md" "$TREE/usr/local/share/realness-chat.md"
install -m 0644 "$GUEST_SRC/realness-bashrc" "$TREE/usr/local/share/realness-bashrc"
install -m 0755 "$GUEST_SRC/realness-actor-init" "$TREE/usr/local/bin/realness-actor-init"
install -m 0755 "$GUEST_SRC/realness-publish.js" "$TREE/usr/local/bin/realness-publish"
install -m 0755 "$GUEST_SRC/realness-chrome.js" "$TREE/usr/local/bin/realness-chrome"
install -m 0755 "$GUEST_SRC/realness-cookies.js" "$TREE/usr/local/bin/realness-cookies.js"
install -m 0755 "$GUEST_SRC/realness-read.js" "$TREE/usr/local/bin/realness-read"
install -m 0755 "$GUEST_SRC/realness-site.js" "$TREE/usr/local/bin/realness-site"
install -m 0755 "$GUEST_SRC/realness-loop-run.js" "$TREE/usr/local/bin/realness-loop-run"
install -m 0755 "$GUEST_SRC/realness-loop.js" "$TREE/usr/local/bin/realness-loop"
install -m 0755 "$GUEST_SRC/realness-recover" "$TREE/usr/local/bin/realness-recover"
install -m 0755 "$GUEST_SRC/realness-model-pass.js" "$TREE/usr/local/bin/realness-model-pass"
install -m 0755 "$GUEST_SRC/realness-models.js" "$TREE/usr/local/bin/realness-models"
install -m 0755 "$GUEST_SRC/realness-door.js" "$TREE/usr/local/bin/realness-door.js"
install -m 0755 "$GUEST_SRC/realness-scout.js" "$TREE/usr/local/bin/realness-scout.js"
install -m 0644 "$GUEST_SRC/realness-net.service" "$TREE/etc/systemd/system/realness-net.service"
install -m 0644 "$GUEST_SRC/realness-vsock.service" "$TREE/etc/systemd/system/realness-vsock.service"
install -m 0644 "$GUEST_SRC/realness-pty.service" "$TREE/etc/systemd/system/realness-pty.service"
install -m 0644 "$GUEST_SRC/realness-chat.service" "$TREE/etc/systemd/system/realness-chat.service"

cp /etc/resolv.conf "$TREE/etc/resolv.conf"

for dir in proc sys dev dev/pts; do
  mkdir -p "$TREE/$dir"
  mountpoint -q "$TREE/$dir" || mount --bind "/$dir" "$TREE/$dir"
done
finish() {
  tree_remove
  rm -f "$IMG.new"
}
trap finish EXIT

CHROME_PACKAGES=(
  libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2
  libcups2t64 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3
  libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6
  libxfixes3 libxkbcommon0 libxrandr2 fonts-liberation fonts-noto-core
  fonts-noto-color-emoji fonts-noto-cjk
)

BASE_PACKAGES=(
  systemd systemd-sysv
  udev kmod
  iproute2 socat
  ca-certificates curl git ripgrep fd-find jq unzip patch
  less
  neovim emacs-nox
)

log "apt: ${BASE_PACKAGES[*]}"
chroot "$TREE" env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 \
  apt-get update -qq
chroot "$TREE" env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 \
  apt-get install -y -qq --no-install-recommends "${BASE_PACKAGES[@]}"

log "installed packages: $(chroot "$TREE" dpkg-query -f '.\n' -W | wc -l)"

CHROME_REVISION=1194
case "$(uname -m)" in
  x86_64) CHROME_ZIP=chromium-headless-shell-linux.zip CHROME_SUM=d745c7210cc88b73c7991a22c9624819960d84bc3de77ac7336d2de841a8c91f ;;
  aarch64 | arm64) CHROME_ZIP=chromium-headless-shell-linux-arm64.zip CHROME_SUM=6b963b7651119c81fa51312c1176429d3235bbefb56d5c687730cf44a5b1fdd7 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac

log "chrome: headless shell r$CHROME_REVISION, the box renders for itself"
chroot "$TREE" env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 \
  apt-get install -y -qq --no-install-recommends "${CHROME_PACKAGES[@]}"
[ -f "$ROOT/$CHROME_ZIP" ] || curl -fsSL -o "$ROOT/$CHROME_ZIP" \
  "https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium/$CHROME_REVISION/$CHROME_ZIP"
echo "$CHROME_SUM  $ROOT/$CHROME_ZIP" | sha256sum -c -
rm -rf "$TREE/opt/chrome"
cp "$ROOT/$CHROME_ZIP" "$TREE/var/chrome.zip"
chroot "$TREE" unzip -q /var/chrome.zip -d /opt
rm -f "$TREE/var/chrome.zip"
mv "$TREE/opt/chrome-linux" "$TREE/opt/chrome"
chmod -R a+rX,go-w "$TREE/opt/chrome"
missing="$(chroot "$TREE" ldd /opt/chrome/headless_shell | grep 'not found' || true)"
[ -z "$missing" ] || { echo "headless_shell is missing libraries:" >&2; echo "$missing" >&2; exit 1; }
chroot "$TREE" /opt/chrome/headless_shell --version 2> /dev/null || true
rm -f "$TREE/usr/bin/unzip"

log "dbus reads the actor's machine-id through /etc"
mkdir -p "$TREE/var/lib/dbus"
ln -sfn /etc/machine-id "$TREE/var/lib/dbus/machine-id"

chroot "$TREE" dpkg-query -W systemd git socat fd-find neovim emacs-nox > /dev/null \
  || { echo "dpkg does not agree the base packages installed" >&2; exit 1; }

log "n1: no scripting interpreter beyond Node and bash (git's own perl aside)"
for tool in python3 python python2; do
  if chroot "$TREE" /bin/sh -c "command -v $tool" > /dev/null 2>&1; then
    echo "$tool is in the template - Node and bash only (n1)" >&2
    exit 1
  fi
done

log "enabling units"
systemctl --root="$TREE" enable \
  serial-getty@ttyS0.service realness-net.service realness-vsock.service realness-pty.service realness-chat.service

chroot "$TREE" passwd -l root > /dev/null 2>&1 || true
rm -f "$TREE/etc/systemd/system/sockets.target.wants/ssh.socket"
if chroot "$TREE" dpkg-query -W openssh-server > /dev/null 2>&1; then
  echo "openssh-server is installed - a hosted template should not carry it" >&2
  exit 1
fi

if [ "$STAGE" = base ]; then
  log "STAGE=base: stopping before node/pi/harness"
else

log "node $NODE_VERSION"
tar xJf "$ROOT/$NODE" -C "$TREE/usr/local" --strip-components=1
chroot "$TREE" /usr/local/bin/node --version

runtime="$TREE/usr/local/lib/realness"
mkdir -p "$runtime"
node "$REPO/tools/control/scripts/stage.js" runtime "$runtime"

[ -f "$HARNESS_TAR" ] || { echo "run tools/control/scripts/harness-stage.sh <env> on the Mac first" >&2; exit 1; }
PI_VERSION="$(tar xOzf "$HARNESS_TAR" ./.pi-version)"
[[ "$PI_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$ ]] || {
  echo "invalid pi version in $HARNESS_TAR: $PI_VERSION" >&2
  exit 1
}
log "pi $PI_VERSION (our fork, from .pi/runtime)"
mkdir -p "$TREE/usr/local/lib/realness-pi"
tar xzf "$HARNESS_TAR" -C "$TREE/usr/local/lib/realness-pi" --strip-components=3 ./.pi/runtime
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin \
  npm ci --ignore-scripts --no-fund --no-audit --prefix /usr/local/lib/realness-pi
for command in pi pi-session-read; do
  ln -sf "/usr/local/lib/realness-pi/node_modules/.bin/$command" "$TREE/usr/local/bin/$command"
done
installed_pi="$(chroot "$TREE" /usr/local/bin/node -p \
  "require('/usr/local/lib/realness-pi/node_modules/@earendil-works/pi-coding-agent/package.json').version")"
[ "$installed_pi" = "$PI_VERSION" ] || {
  echo "the image installs pi $installed_pi but .pi-version says $PI_VERSION" >&2
  exit 1
}

APPS_TAR="${APPS_TAR:-$OUT/realness-apps.tar.gz}"
[ -f "$APPS_TAR" ] || { echo "run tools/control/scripts/harness-stage.sh <env> on the Mac first" >&2; exit 1; }
log "apps: source for reference at /apps, read-only to the actor"
rm -rf "$TREE/apps"
mkdir -p "$TREE/apps"
tar xzf "$APPS_TAR" -C "$TREE/apps"
chown -R 0:0 "$TREE/apps"
chmod -R a-w,a+rX "$TREE/apps"

AGENT_BROWSER_VERSION="${AGENT_BROWSER_VERSION:-0.31.1}"
log "agent-browser $AGENT_BROWSER_VERSION (leases Chrome)"
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin npm install -g \
  --ignore-scripts "agent-browser@$AGENT_BROWSER_VERSION" --no-fund --no-audit
chmod 0755 "$TREE"/usr/local/lib/node_modules/agent-browser/bin/agent-browser-linux-*
rm -f "$TREE/usr/local/bin/agent-browser"
cat > "$TREE/usr/local/bin/agent-browser" <<'WRAPPER'
#!/bin/sh
REAL=/usr/local/lib/node_modules/agent-browser/bin/agent-browser.js
case "${1:-}" in ""|--version|-V|--help|-h|help|install|skills) exec /usr/local/bin/node "$REAL" "$@" ;; esac
LEASE="/realness/artifacts/tmp/realness-chrome-$(id -u)"
mkdir -p /realness/artifacts/tmp 2> /dev/null || true
url="$(cat "$LEASE" 2> /dev/null)"
if [ -z "$url" ] || ! curl -fs -m 3 -o /dev/null "$url/json/version"; then
  url="$(/usr/local/bin/realness-chrome)" || exit 1
  printf '%s\n' "$url" > "$LEASE"
fi
exec /usr/local/bin/node "$REAL" --cdp "$url" "$@"
WRAPPER
chmod 0755 "$TREE/usr/local/bin/agent-browser"

log "stock harness -> /realness"
[ -f "$HARNESS_TAR" ] || { echo "run tools/control/scripts/harness-stage.sh <env> on the Mac first" >&2; exit 1; }
mkdir -p "$TREE/realness"
tar xzf "$HARNESS_TAR" -C "$TREE/realness"
mkdir -p "$TREE/usr/local/share/realness-starter"
tar xzf "$HARNESS_TAR" -C "$TREE/usr/local/share/realness-starter"
chmod -R a+rX "$TREE/usr/local/share/realness-starter"

log "code stamp"
[ -f "$TREE/realness/.code-stamp" ] || { echo "the harness carries no .code-stamp" >&2; exit 1; }
install -m 0644 "$TREE/realness/.code-stamp" "$TREE/etc/realness-code"
printf '  %s\n' "$(cat "$TREE/etc/realness-code")"

log "harness pi-packages"
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin \
  npm install --ignore-scripts --no-fund --no-audit --prefix /realness/.pi/agent/npm

log "harness dependencies"
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin \
  npm ci --ignore-scripts --no-fund --no-audit --prefix /realness/.pi

cat > "$TREE/usr/local/bin/realness" <<'WRAPPER'
#!/bin/sh
if [ "${1:-}" = publish ]; then shift; exec /usr/local/bin/realness-publish "$@"; fi
if [ "${1:-}" = chrome ]; then shift; exec /usr/local/bin/realness-chrome "$@"; fi
case "${1:-}" in sync|return|turn-start|turn-end|fetch|git-credential|files|store|login|logout|whoami|ls|cat|cp|rm|example|vault)
  exec /usr/local/bin/node /usr/local/lib/realness/tools/cli/bin/actor.js "$@" ;;
esac
if [ "${1:-}" = loop ]; then shift; exec /usr/local/bin/realness-loop "$@"; fi
case "${1:-}" in -h|--help)
  echo "realness publish [dir]  serve a built site from this actor; prints its link"
  echo "realness chrome [return]  lease a fresh Chrome; prints its DevTools address"
  echo "realness loop \"<goal>\"  start a loop in its own actor; prints its id"
  echo "realness loop report <id>  a loop's status, runs, and log tail"
  echo "realness fetch <path>  pull a file this light actor left in storage"
  echo ;;
esac
export PI_OFFLINE=1
export TMPDIR=/var/tmp
export PI_SESSION_FORMAT=html.gz
export PI_SESSION_READER=/usr/local/bin/pi-session-read
export PI_HARDWARE_CURSOR=1
/realness/.pi/bin/pi --approve "$@" 2> /var/tmp/realness-pi-stderr
status=$?
if [ -s /var/tmp/realness-pi-stderr ]; then
  tail -n 3 /var/tmp/realness-pi-stderr > /var/tmp/realness-pi-exit
  cat /var/tmp/realness-pi-stderr >&2
else
  echo "Pi exited with status $status" > /var/tmp/realness-pi-exit
fi
rm -f /var/tmp/realness-pi-stderr
exit "$status"
WRAPPER
chmod 0755 "$TREE/usr/local/bin/realness"

log "editors: Neovim $NVIM_VERSION with LazyVim, Doom Emacs, the owner's configs"
curl -fsSL "https://github.com/neovim/neovim/releases/download/$NVIM_VERSION/nvim-linux-$NVIM_ARCH.tar.gz" \
  | tar xz -C "$TREE/opt"
rm -rf "$TREE/opt/nvim" && mv "$TREE/opt/nvim-linux-$NVIM_ARCH" "$TREE/opt/nvim"
mkdir -p "$TREE$EDITORS"
rm -rf "$TREE$EDITORS/emacs"
git clone -q https://github.com/doomemacs/doomemacs "$TREE$EDITORS/emacs"
git -C "$TREE$EDITORS/emacs" checkout -q "$DOOM_COMMIT"
git -C "$TREE$EDITORS/emacs" submodule update -q --init
cat > "$TREE/usr/local/bin/nvim" <<WRAPPER
#!/bin/sh
# The shipped LazyVim unless the person keeps their own ~/.config/nvim.
if [ ! -e "\$HOME/.config/nvim/init.lua" ] && [ ! -e "\$HOME/.config/nvim/init.vim" ]; then
  export XDG_CONFIG_HOME=/realness/.pi/editors
  [ -e /realness/.pi/editors/nvim/init.lua ] || XDG_CONFIG_HOME=/usr/local/share/realness-starter/.pi/editors
  export XDG_DATA_HOME=$EDITORS/share XDG_STATE_HOME=/realness/artifacts/editors/state XDG_CACHE_HOME=/realness/artifacts/editors/cache
fi
export REALNESS_EDITORS=1
exec /opt/nvim/bin/nvim "\$@"
WRAPPER
cat > "$TREE/usr/local/bin/emacs" <<WRAPPER
#!/bin/sh
# The shipped Doom unless the person keeps their own Emacs config.
if [ -e "\$HOME/.config/emacs/init.el" ] || [ -e "\$HOME/.emacs.d/init.el" ] || [ -e "\$HOME/.emacs" ]; then
  exec /usr/bin/emacs "\$@"
fi
shipped=/realness/.pi/editors/doom
[ -e "\$shipped/init.el" ] || shipped=/usr/local/share/realness-starter/.pi/editors/doom
mkdir -p /realness/artifacts/editors/cache/doom /realness/artifacts/editors/state/doom
export DOOMDIR="\${DOOMDIR:-\$shipped}" DOOMLOCALDIR=$EDITORS/doom-local
exec /usr/bin/emacs --init-directory $EDITORS/emacs "\$@"
WRAPPER
chmod 0755 "$TREE/usr/local/bin/nvim" "$TREE/usr/local/bin/emacs"
mkdir -p "$TREE/var/tmp/editor-home"
editor_env="HOME=/var/tmp/editor-home PATH=/usr/bin:/bin:/usr/local/bin TERM=xterm-256color"
log "editors: Doom packages"
chroot "$TREE" env $editor_env DOOMDIR=/realness/.pi/editors/doom DOOMLOCALDIR=$EDITORS/doom-local \
  EMACSDIR=$EDITORS/emacs $EDITORS/emacs/bin/doom install --force --no-config --no-env < /dev/null \
  > "$RUN/doom-install.log" 2>&1 || { tail -40 "$RUN/doom-install.log"; exit 1; }
log "editors: LazyVim plugins, and Treesitter parsers built with a compiler that leaves after"
chroot "$TREE" env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends gcc libc6-dev > "$RUN/gcc.log" 2>&1
curl -fsSL "https://github.com/tree-sitter/tree-sitter/releases/download/$TREE_SITTER/tree-sitter-linux-$NODE_ARCH.gz" \
  | gunzip > "$TREE/usr/local/bin/tree-sitter" && chmod 0755 "$TREE/usr/local/bin/tree-sitter" \
  || echo "tree-sitter $TREE_SITTER not fetched; parsers that need it are skipped" >&2
chroot "$TREE" env $editor_env XDG_CONFIG_HOME=/realness/.pi/editors XDG_DATA_HOME=$EDITORS/share \
  XDG_STATE_HOME=$EDITORS/state XDG_CACHE_HOME=$EDITORS/cache \
  /opt/nvim/bin/nvim --headless "+Lazy! restore" +qa < /dev/null \
  > "$RUN/lazy-restore.log" 2>&1 || { tail -40 "$RUN/lazy-restore.log"; exit 1; }
chroot "$TREE" env $editor_env XDG_CONFIG_HOME=/realness/.pi/editors XDG_DATA_HOME=$EDITORS/share \
  XDG_STATE_HOME=$EDITORS/state XDG_CACHE_HOME=$EDITORS/cache REALNESS_EDITORS=1 \
  /opt/nvim/bin/nvim --headless \
  '+lua local o = require("lazy.core.plugin").values(require("lazy.core.config").plugins["nvim-treesitter"], "opts", false); require("nvim-treesitter").install(o.ensure_installed or {}):wait(900000)' \
  +qa < /dev/null > "$RUN/treesitter.log" 2>&1 || tail -40 "$RUN/treesitter.log"
parsers="$(ls "$TREE$EDITORS/share/nvim/site/parser" 2> /dev/null | wc -l)"
{ grep -i "error" "$RUN/treesitter.log" || true; } | tail -5 >&2
log "editors: $parsers Treesitter parsers; the compiler leaves"
rm -f "$TREE/usr/local/bin/tree-sitter"
chroot "$TREE" env DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq --autoremove gcc libc6-dev > /dev/null 2>&1
chroot "$TREE" /usr/local/bin/nvim --version | head -1
rm -rf "$TREE/var/tmp/editor-home" "$TREE$EDITORS/cache" "$TREE$EDITORS/state"
for dir in cache state; do
  rm -rf "$TREE$EDITORS/doom-local/$dir"
  ln -s "/realness/artifacts/editors/$dir/doom" "$TREE$EDITORS/doom-local/$dir"
done
du -sh "$TREE/opt/nvim" "$TREE$EDITORS" | sed 's/^/  /'

chroot "$TREE" git config --system credential.https://github.com.helper '!/usr/local/bin/realness git-credential'
chroot "$TREE" git config --system credential.https://github.com.useHttpPath true

fi

log "template hygiene"
: > "$TREE/etc/machine-id"
systemctl --root="$TREE" mask systemd-firstboot.service
systemctl --root="$TREE" disable systemd-networkd.service systemd-networkd-wait-online.service
rm -rf "$TREE/var/lib/systemd/random-seed"
rm -rf "$TREE/root/.npm" "$TREE/root/.cache"
find "$TREE" \( -name '._*' -o -name '.DS_Store' \) -delete 2> /dev/null || true
: > "$TREE/etc/resolv.conf"
find "$TREE/var/log" -type f -delete 2> /dev/null || true
find "$TREE/tmp" -mindepth 1 -delete 2> /dev/null || true
chroot "$TREE" apt-get clean

chroot "$TREE" /usr/bin/fdfind --version

log "realness starts, and resolves pi without the network"
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin HOME=/realness \
  /usr/local/bin/realness --version
test ! -e "$TREE/realness/node_modules"

log "warm the extension caches"
scratch=/realness/artifacts/pi
rm -rf "$TREE$scratch/jiti" "$TREE$scratch/node-compile-cache"
chroot "$TREE" env PATH=/usr/local/bin:/usr/bin:/bin HOME=/realness \
  sh -c 'cd /realness && /usr/local/bin/realness --help > /dev/null'
jiti_files="$(find "$TREE$scratch/jiti" -type f 2> /dev/null | wc -l)"
[ "$jiti_files" -gt 0 ] || { echo "warm-up left $scratch/jiti empty" >&2; exit 1; }
log "jiti cache: $jiti_files files"

log "realness user owns /realness and the caches"
chroot "$TREE" id -u realness > /dev/null 2>&1 \
  || chroot "$TREE" useradd -M -U -d /realness -s /bin/bash realness
chroot "$TREE" chown -R realness:realness /realness
[ -d "$TREE$EDITORS" ] && chroot "$TREE" chown -R realness:realness "$EDITORS"
cat > "$TREE/etc/tmpfiles.d/realness-run.conf" <<'TMPFILES'
d /run/realness 0755 realness realness
TMPFILES

if [ "$STAGE" != base ]; then
  log "skill checks"
  chroot "$TREE" runuser -u realness -- env PATH=/usr/local/bin:/usr/bin:/bin HOME=/realness \
    sh -c 'cd /realness && node .pi/bin/checks/check-skills.js --run --no-browser' \
    || { echo "a shipped skill's check failed" >&2; exit 1; }
fi

log "building $IMG"
tree_unmount
rm -f "$IMG.new"
truncate -s "$SIZE" "$IMG.new"
mkfs.ext4 -q -F -d "$TREE" "$IMG.new"
e2fsck -fn "$IMG.new" > /dev/null && mv "$IMG.new" "$IMG"
cp "$TREE/etc/realness-code" "$ROOT/template-code"

log "done"
tree_remove
ls -lh "$IMG" | awk '{print "  image: " $5 " " $9}'
dumpe2fs -h "$IMG" 2> /dev/null \
  | awk '/^Block count:/{b=$3} /^Block size:/{s=$3} /^Free blocks:/{f=$3} END{
      printf "  filesystem: %.2f GiB, %.2f GiB free\n", b*s/1073741824, f*s/1073741824 }'
echo "  sha256 $(sha256sum "$IMG" | cut -d' ' -f1)"
echo "  log $RUN/build.log"