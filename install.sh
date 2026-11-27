#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

help() {
  printf '%s\n' 'Usage: ./install.sh [--start] [--login] [--kokoro] [--enable-elevenlabs]'
  printf '%s\n' 'Default: configure the local service without starting it or adding a login item.'
}

start=false
kokoro=false
args=()
for option in "$@"; do
  case "$option" in
    --help|-h) help; exit 0 ;;
    --start) start=true ;;
    --kokoro) kokoro=true ;;
    --login|--enable-elevenlabs) args+=("$option") ;;
    *) help >&2; exit 2 ;;
  esac
done

if [[ "$(uname -s)" != Darwin || "$(id -u)" == 0 ]]; then
  printf '%s\n' 'Run this installer on macOS from your regular user account.' >&2
  exit 1
fi
for path in /usr/bin/say /bin/launchctl; do
  if [[ ! -x "$path" ]]; then printf 'Missing macOS tool: %s\n' "$path" >&2; exit 1; fi
done
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"

install_package() {
  local formula=$1 instructions=$2 response
  if command -v brew >/dev/null && [[ -t 0 ]]; then
    read -r -p "Install $formula using Homebrew? [y/N] " response || response=
    if [[ "$response" == [yY] || "$response" == [yY][eE][sS] ]]; then
      brew install "$formula"
      return
    fi
  fi
  printf '%s\n' "$instructions" >&2
  exit 1
}

node_ready() { command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; }
if ! node_ready; then
  if command -v brew >/dev/null && [[ -x "$(brew --prefix)/opt/node@22/bin/node" ]]; then
    export PATH="$(brew --prefix)/opt/node@22/bin:$PATH"
  fi
fi
if ! node_ready; then
  install_package node@22 'Install Node.js 22 or later from https://nodejs.org/ and rerun this installer.'
  export PATH="$(brew --prefix node@22)/bin:$PATH"
fi
if ! node_ready; then printf '%s\n' 'Node.js 22 or later is required.' >&2; exit 1; fi

if $kokoro; then
  if [[ "$(uname -m)" != arm64 ]]; then
    printf '%s\n' 'The Kokoro installer is verified on Apple Silicon. Omit --kokoro to use macOS speech.' >&2
    exit 1
  fi
  if ! command -v uv >/dev/null; then
    install_package uv 'Install uv from https://docs.astral.sh/uv/getting-started/installation/ and rerun with --kokoro.'
  fi
  node scripts/setup-kokoro.mjs --download
fi

if (( ${#args[@]} )); then node scripts/service.mjs install "${args[@]}"; else node scripts/service.mjs install; fi
if $start; then node scripts/service.mjs start; fi
printf '\n%s\n' 'Open chrome://extensions, enable Developer mode, and click Load unpacked.' \
  "Select this directory: $PWD" \
  'Run npm run service -- start if you did not pass --start.'
