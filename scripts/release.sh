#!/usr/bin/env bash
# Publishes dist/'s package, unless there is a release of this version already.
set -euo pipefail
cd "$(dirname "$0")/.."

package="$(ls dist/*.tar.gz)"
version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)"
if gh api --silent "repos/$GITHUB_REPOSITORY/releases/tags/v$version" 2>/dev/null; then
  echo "$version is published already."
  exit 0
fi
sha256sum "$package"
gh release create "v$version" "$package" --repo "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "KoFEM runner $version" --notes "Install it with: brew install mkofler96/kofem/kofem-runner"
