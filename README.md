# KoFEM runner

[KoFEM](https://github.com/mkofler96/KoFEM) on your own computer, for the simulations and the
parts of your KoFEM OS. It asks there for what you and your agents want simulated, or built from
[KCL](https://zoo.dev/docs/kcl-lang), does it, and brings the result back. Nothing has to reach your computer from outside.

```bash
brew install mkofler96/kofem/kofem-runner
```

In KoFEM OS, under **People and agents**, choose **Edit** and **Add a runner**. It shows one command
to paste into Terminal, which installs the runner, signs it in and starts it. By hand these are:

```bash
kofem-runner login <address> <code>
```

```bash
brew services start kofem-runner
```

From then on it starts with your Mac.

| | |
| --- | --- |
| `kofem-runner status` | what it is doing |
| `kofem-runner pause`, `resume` | take no new work, or again |
| `kofem-runner limit memory 6` | at most 6 GB for a simulation or a part; one that needs more fails and says so. A part never gets more than 4 |
| `kofem-runner limit hours 20-7` | begin only between 20:00 and 7:00; one that has begun is finished |
| `kofem-runner limit memory off`, `hours off` | no such limit |
| `kofem-runner login` | sign in again, when `status` asks for it |
| `kofem-runner logout` | forget KoFEM OS here |
| `brew upgrade kofem-runner`, then `brew services restart kofem-runner` | the newest version |

It keeps the Mac awake while it solves, and lets your other programs go first. KoFEM works on about
one processor, one job at a time, and nothing of it stays on the disk. Its log is
`$(brew --prefix)/var/log/kofem-runner.log`.

## What it may do

- A job is data: a STEP file, and a study file with its materials, supports and loads. KoFEM, which
  was installed with it, reads the part inside WebAssembly.
- A part is a text in KCL, which can draw and nothing else. What builds it came with the runner too, and
  is locked in: macOS lets it read only its own folder, write nothing, start nothing and reach no
  network ([src/lock.ts](src/lock.ts)). It is ended after 3 minutes or at 4 GB.
- That lock is macOS's `sandbox-exec`, which Apple calls deprecated. So the runner tries it at each
  start. If it does not hold, no parts are built here, `status` says why, and simulating goes on.
- One thing macOS leaves open in it: with what arguments and environment your other programs were
  started. KCL has no way to ask for that; somebody would have to break into its engine first.
- It makes its own key, which stays in your keychain. **Remove** in KoFEM OS ends it at once.
- Who takes over your KoFEM OS can send it false jobs and read what comes out, but not run a program
  on your computer. Who may push to this repository can: a new version runs on every runner.

## For those who change it

It is TypeScript, run by [Bun](https://bun.com), and has no dependencies. What builds parts is made by
[builder/setup.ts](builder/setup.ts) from five packages in fixed versions. It has to be the KCL of
KoFEM OS's `pdm/kcl/engine.ts`, which gives a runner with another one no parts. What it says to KoFEM OS is
in KoFEM OS's `pdm/README.md`, under Runners.

```bash
bun install && bun run typecheck && bun test
```

The tests run the program against a stand-in for KoFEM OS and Cloudflare Access. Elsewhere than on a Mac the
lock is [bubblewrap](https://github.com/containers/bubblewrap), to try it; without it only a Mac tests the builds. CI also installs the runner
on a Mac with Homebrew, and has it solve a cantilever and build a block.

**A new version**

1. Raise `version` in `package.json`, and put the commit of KoFEM it has in `KOFEM`. Merge: CI
   builds KoFEM from its source, tries the package on a Mac and publishes it.
2. Download that package, run `scripts/formula.sh <package>`, and merge the formula.

AGPL-3.0-or-later, as KoFEM. What builds parts has licences of its own, in `kcl/licences.txt`:
Apache-2.0, MIT, ISC, and for OpenCASCADE LGPL-2.1 with an exception.
