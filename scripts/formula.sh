#!/usr/bin/env bash
# Writes the formula for a package: scripts/formula.sh <package> [<address>]. Without an address
# it is the one of this version's release.
set -euo pipefail
cd "$(dirname "$0")/.."

version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)"
address="${2:-https://github.com/mkofler96/homebrew-kofem/releases/download/v$version/kofem-runner-$version.tar.gz}"
sha256="$(shasum -a 256 "$1" | cut -d' ' -f1)"
formula="$(sed -e "1,/^  sha256/s|^  url .*|  url \"$address\"|" -e "1,/^  sha256/s|^  sha256 .*|  sha256 \"$sha256\"|" Formula/kofem-runner.rb)"
printf '%s\n' "$formula" > Formula/kofem-runner.rb
