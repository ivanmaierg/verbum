#!/usr/bin/env bash
# Installs verbum's git hooks in this clone: `bun run hooks:install`.
#
# - Downloads the pinned gitleaks release for this machine, checks its
#   SHA-256 against the value below, and keeps it inside the git folder
#   (.git/verbum-tools/). Nothing is installed globally.
# - Points git at scripts/hooks (git config core.hooksPath, this clone only;
#   it applies to every worktree of the clone).
#
# Options:
#   --archive <file>  use a gitleaks release archive you already have (no
#                     download); it is checked against the same checksum.
#   --force           replace another hooks setup (core.hooksPath, or hooks
#                     in .git/hooks) instead of stopping.
#
# It never asks a question. On a problem it says what failed and how to fix
# it, and exits 1. Running it again is safe.
set -euo pipefail

GITLEAKS_VERSION="8.30.1"

# From gitleaks_8.30.1_checksums.txt of the GitHub release.
checksum_for() {
  case "$1" in
    darwin_arm64) echo "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5" ;;
    darwin_x64) echo "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709" ;;
    linux_arm64) echo "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080" ;;
    linux_x64) echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb" ;;
    *) return 1 ;;
  esac
}

fail() {
  echo "verbum hooks: install failed: $1" >&2
  echo "Fix: $2" >&2
  exit 1
}

archive=""
force=0
while [ $# -gt 0 ]; do
  case "$1" in
    --archive)
      [ $# -ge 2 ] || fail "--archive needs a file" "pass the path of a gitleaks ${GITLEAKS_VERSION} release archive"
      archive="$2"
      shift 2
      ;;
    --force) force=1; shift ;;
    *) fail "unknown option $1" "use --archive <file> or --force" ;;
  esac
done

command -v git > /dev/null || fail "git is not on the PATH" "install git"
top=$(git rev-parse --show-toplevel 2> /dev/null) || fail "this is not a git clone" "run the command inside the verbum repository"
common=$(git rev-parse --path-format=absolute --git-common-dir)
[ -f "$top/scripts/hooks/check.ts" ] || fail "scripts/hooks/check.ts is missing" "run the command at the root of a verbum checkout"
command -v bun > /dev/null || fail "bun is not on the PATH" "install Bun (https://bun.sh); the hooks run with it"

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "no pinned gitleaks for $(uname -s)" "use macOS or Linux, or run the checks in CI only" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "no pinned gitleaks for $(uname -m)" "use an arm64 or x86_64 machine, or run the checks in CI only" ;;
esac
platform="${os}_${arch}"
expected=$(checksum_for "$platform")

sha256() {
  if command -v shasum > /dev/null; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi
}

dest_dir="$common/verbum-tools/gitleaks-$GITLEAKS_VERSION"
dest="$dest_dir/gitleaks"
if [ -x "$dest" ] && [ "$("$dest" version 2> /dev/null)" = "$GITLEAKS_VERSION" ]; then
  echo "verbum hooks: gitleaks $GITLEAKS_VERSION is already installed"
else
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  name="gitleaks_${GITLEAKS_VERSION}_${platform}.tar.gz"
  if [ -n "$archive" ]; then
    [ -f "$archive" ] || fail "$archive does not exist" "pass the path of a gitleaks release archive"
    cp "$archive" "$work/$name"
  else
    url="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${name}"
    echo "verbum hooks: downloading $url"
    curl --proto '=https' --tlsv1.2 --retry 3 --retry-connrefused -fsSL -o "$work/$name" "$url" \
      || fail "the download of $name failed" "check the network and run the command again, or pass --archive <file>"
  fi
  actual=$(sha256 "$work/$name")
  [ "$actual" = "$expected" ] \
    || fail "checksum mismatch for $name (expected $expected, got $actual); nothing was installed" \
      "the file is not the pinned gitleaks $GITLEAKS_VERSION release for $platform: download it again"
  tar -xzf "$work/$name" -C "$work" gitleaks || fail "the archive has no gitleaks binary" "download the release archive again"
  mkdir -p "$dest_dir"
  mv "$work/gitleaks" "$dest"
  chmod 755 "$dest"
  [ "$("$dest" version)" = "$GITLEAKS_VERSION" ] || fail "the installed gitleaks does not report $GITLEAKS_VERSION" "remove $dest_dir and run the command again"
  echo "verbum hooks: installed gitleaks $GITLEAKS_VERSION (SHA-256 checked) in $dest_dir"
fi

current=$(git config --local --get core.hooksPath || true)
if [ "$force" -ne 1 ]; then
  if [ -n "$current" ] && [ "$current" != "scripts/hooks" ]; then
    fail "core.hooksPath is already set to $current" "run with --force to replace it, or merge the hooks by hand"
  fi
  if [ -z "$current" ] && [ -d "$common/hooks" ]; then
    own=$(find "$common/hooks" -maxdepth 1 -type f ! -name '*.sample' -perm -u+x -print)
    [ -z "$own" ] || fail "hooks in $common/hooks would stop running: $(echo "$own" | tr '\n' ' ')" \
      "move them, or run with --force"
  fi
fi
git config --local core.hooksPath scripts/hooks
echo "verbum hooks: installed pre-commit, commit-msg and pre-push (git config core.hooksPath scripts/hooks)"
echo "verbum hooks: to remove them, run: git config --unset core.hooksPath"
