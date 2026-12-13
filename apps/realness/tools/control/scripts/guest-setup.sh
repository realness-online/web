#!/usr/bin/env bash
set -euo pipefail

FC_VERSION="v1.18.0"
ARCH="$(uname -m)"
case "$ARCH" in
  aarch64) FC_SHA256="2a6130ff0338901ff9d7fbd73ce046c6b1c6123889dc84a34d678aa53bd0c0c2" ;;
  x86_64) FC_SHA256="1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd" ;;
  *) echo "unsupported architecture $ARCH" >&2; exit 1 ;;
esac
CI_PREFIX="firecracker-ci/v1.15/$ARCH"
KERNEL_VERSION="6.1.194"
CI_KERNEL_VERSION="6.1.188"
KERNEL_PREFIX="firecracker-ci/20261209-90f750c9a2cf-0/$ARCH"
case "$ARCH" in
  aarch64) KERNEL_SHA256="63c89e0ed0caaa3a7cb186c9c9de2584416cf9f35fdf59972b3ff853ff0058fd" ;;
  x86_64) KERNEL_SHA256="280ada5348b39c86fb0c32955003442ea51f96979e6542a41e05398394de8072" ;;
esac
S3="https://s3.amazonaws.com/spec.ccfc.min"
ROOT="/opt/fc"

log() { printf '==> %s\n' "$*"; }

[ -e /dev/kvm ] || { echo "no /dev/kvm: nested virtualization is off" >&2; exit 1; }
log "/dev/kvm present"

sudo mkdir -p "$ROOT"
sudo chown "$(id -u):$(id -g)" "$ROOT"
cd "$ROOT"

bash "$(dirname "$0")/../../../server/halo/scripts/node-install.sh"

if ! ./firecracker --version 2>/dev/null | grep -q "Firecracker $FC_VERSION"; then
  log "firecracker $FC_VERSION"
  curl -fsSL -o fc.tgz \
    "https://github.com/firecracker-microvm/firecracker/releases/download/$FC_VERSION/firecracker-$FC_VERSION-$ARCH.tgz"
  echo "$FC_SHA256  fc.tgz" | sha256sum -c -
  tar xzf fc.tgz "release-$FC_VERSION-$ARCH"
  mv "release-$FC_VERSION-$ARCH/firecracker-$FC_VERSION-$ARCH" firecracker
  mv "release-$FC_VERSION-$ARCH/jailer-$FC_VERSION-$ARCH" jailer
  rm -rf fc.tgz "release-$FC_VERSION-$ARCH"
fi
./firecracker --version

if [ ! -f "vmlinux-$KERNEL_VERSION" ]; then
  log "kernel vmlinux-$KERNEL_VERSION"
  echo "$KERNEL_SHA256  vmlinux-$KERNEL_VERSION" | sha256sum -c - \
    || { echo "kernel vmlinux-$KERNEL_VERSION is missing and Firecracker CI carries only $CI_KERNEL_VERSION; build it with orgs/+realness/Projects/vulnerabilities/build-guest-kernel.sh $KERNEL_VERSION $ARCH and copy it to $ROOT" >&2; exit 1; }
fi

if ! e2fsck -fn rootfs.ext4 > /dev/null 2>&1; then
  log "rootfs: ubuntu-24.04 squashfs -> ext4"
  curl -fsSL -o ubuntu-24.04.squashfs "$S3/$CI_PREFIX/ubuntu-24.04.squashfs"
  sudo rm -rf squashfs-root
  unsquashfs -q -d squashfs-root ubuntu-24.04.squashfs
  sudo chown -R root:root squashfs-root
  rm -f rootfs.ext4.new
  truncate -s 2G rootfs.ext4.new
  sudo mkfs.ext4 -q -F -d squashfs-root rootfs.ext4.new
  mv rootfs.ext4.new rootfs.ext4
  sudo rm -rf squashfs-root ubuntu-24.04.squashfs
fi

e2fsck -fn rootfs.ext4 > /dev/null && log "rootfs.ext4 is a clean ext4 ($(du -h rootfs.ext4 | cut -f1))"
ls -lh "$ROOT"/firecracker "$ROOT/vmlinux-$KERNEL_VERSION" "$ROOT/rootfs.ext4"
