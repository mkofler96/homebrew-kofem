#!/usr/bin/env bash
# Installs dist/'s package as a person does, with Homebrew, and has it solve and build. For CI: it changes
# the formula, and the runner of whoever is signed in.
set -euxo pipefail
cd "$(dirname "$0")/.."
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1

# The published one, by the command in README.md.
brew install mkofler96/kofem/kofem-runner
kofem-runner --version
brew uninstall kofem-runner
brew untap mkofler96/kofem

package="$(ls "$PWD"/dist/*.tar.gz)"
./scripts/formula.sh "$package" "file://$package"
brew tap-new --no-git kofem/tried
cp Formula/kofem-runner.rb "$(brew --repository kofem/tried)/Formula/"
brew style kofem/tried
brew install --verbose kofem/tried/kofem-runner
brew test kofem/tried/kofem-runner
bun tests/solves.ts "$(brew --prefix)/bin/kofem-runner" dist/cantilever-beam.step

brew services start kofem-runner
for _ in $(seq 20); do
  if kofem-runner status | grep "Run: kofem-runner login"; then break; fi
  sleep 1
done
kofem-runner status | grep "Run: kofem-runner login"
# As launchd starts it, its lock holds too.
grep "Builds parts too" "$(brew --prefix)/var/log/kofem-runner.log"
brew services stop kofem-runner
