#!/bin/sh
# Downloads the pinned bat release into mod/bin/bat (git-ignored).
# The review mod highlights code with it; without it, code shows uncoloured.
set -eu

VERSION=0.27.0
TARGET=aarch64-apple-darwin
SHA256=3bd50d70e1a2c52c57b4ffaaee3113595ec970604bf1b4e2e0992e3e1752c23b

if [ "$(uname -s)-$(uname -m)" != "Darwin-arm64" ]; then
  echo "Only macOS on Apple Silicon is set up (Herdr's app runs there)." >&2
  exit 1
fi

root=$(cd "$(dirname "$0")/.." && pwd)
name="bat-v$VERSION-$TARGET"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

curl -fsSL -o "$tmp/bat.tar.gz" "https://github.com/sharkdp/bat/releases/download/v$VERSION/$name.tar.gz"
echo "$SHA256  $tmp/bat.tar.gz" | shasum -a 256 -c - >/dev/null || { echo "Checksum mismatch: not installing." >&2; exit 1; }
tar -xzf "$tmp/bat.tar.gz" -C "$tmp" "$name/bat"

mkdir -p "$root/mod/bin"
mv "$tmp/$name/bat" "$root/mod/bin/bat"
chmod +x "$root/mod/bin/bat"
echo "bat $VERSION → mod/bin/bat"
