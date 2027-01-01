#!/usr/bin/env bash
# Builds dist/kofem-runner-<version>.tar.gz: this program, KoFEM from its public source at the
# commit in KOFEM, and what builds parts from KCL. Needs Bun, Rust (rustup) and curl.
set -euo pipefail
cd "$(dirname "$0")/.."

version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)"
commit="$(cat KOFEM)"
source="${KOFEM_SOURCE:-dist/source}"

if [ ! -d "$source" ]; then
  git init -q "$source"
  git -C "$source" remote add origin https://github.com/mkofler96/KoFEM.git
fi
if [ "$(git -C "$source" rev-parse -q --verify HEAD || true)" != "$commit" ]; then
  git -C "$source" fetch -q --depth 1 origin "$commit"
  git -C "$source" checkout -q --detach FETCH_HEAD
fi
[ -z "${CI:-}" ] || bash "$source/scripts/install-tools.sh"
(cd "$source/web" && bun install --frozen-lockfile && bun run wasm:prepare && bun run build:headless)
kofem="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$source/web/package.json")"

bun builder/setup.ts

name="kofem-runner-$version"
rm -rf "dist/$name" && mkdir -p "dist/$name"
cp -R src kcl LICENSE README.md "dist/$name/"
cp -R "$source/web/dist/headless" "dist/$name/kofem"
cp "$source/THIRD-PARTY-LICENSES.md" "dist/$name/kofem/"
printf '{"runner":"%s","kofem":"%s","commit":"%s"}\n' "$version" "$kofem" "$commit" > "dist/$name/kofem/version.json"
tar -C dist -czf "dist/$name.tar.gz" "$name"
cp "$source/examples/gallery/site/cantilever-beam.step" dist/
echo "dist/$name.tar.gz"
