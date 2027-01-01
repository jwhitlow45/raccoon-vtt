# Development

How to run RaccoonVTT from a copy of the repository, the checks a change
must pass, the coding standards, and how continuous integration runs them.
To run it on a server instead, see [self-hosting.md](self-hosting.md).

## Local development

You need Node 24.7 or later, Docker, and pnpm through corepack
(`corepack enable` once). `package.json` pins the pnpm version.

```bash
pnpm install
pnpm db:up                  # postgres in docker, on 127.0.0.1:5434
cp .env.example .env.local
pnpm dev                    # http://localhost:5173
```

`pnpm dev` runs the API server with `--watch` and Vite in one terminal. Vite
proxies `/api` and `/ws` to the server, so the browser sees one origin, as it
does in production. The schema applies itself on the first connection, so
there is no migration step.

Postgres listens on 5434, not the usual 5432, so it can run beside a
postgres already on your machine. `RACCOON_DB_PORT` overrides it. The API
server listens on 3000, and `PORT` in `.env.local` moves it. Vite's proxy
follows `PORT`.

| Command | What it does |
| --- | --- |
| `pnpm dev` | API server and Vite, with reload |
| `pnpm dev:db` | `pnpm db:up`, then `pnpm dev` |
| `pnpm typecheck` | `tsc --noEmit` for the server and the client |
| `pnpm test` | unit tests (`*.test.ts`) |
| `pnpm test:int` | integration tests against the dev postgres (`*.itest.ts`). Run `pnpm db:up` first |
| `pnpm test:int:clock` | the same integration tests with rooms numbered by the real clock, as in production (`ITEST_NUMBER_CLOCK=real`). `pnpm test:int` gives them a clock that stands still, so numbers count by one |
| `pnpm test:e2e` | builds the client, then runs the browser tests (`e2e/*.e2e.ts`) against a server on port 3100 (`E2E_PORT`) and the dev postgres, one file at a time as a single shard of [continuous integration](#continuous-integration): the join limits' counts are cleared before each file, and a failing file runs once more. Needs Google Chrome installed, or a Chrome for Testing build named in `E2E_CHROME_PATH`. Screenshots go to `test-results/e2e-screenshots` (gitignored), or to the folder in `E2E_SCREENSHOT_DIR`, and `E2E_SCREENSHOT_DIR=0` takes none. Run it alone, not beside `pnpm test:int`, since both use the same database |
| `pnpm test:e2e:shard <index> <count>` | one shard of the browser tests, as [continuous integration](#continuous-integration) runs them. Run `pnpm build` first |
| `pnpm coverage` | line coverage of the unit and integration tests, and with `--e2e <folder>` of the browser tests too, with no new dependency. See [Coverage](#coverage). Needs `DATABASE_URL` set to a database the integration tests may use |
| `pnpm build` | the client into `dist/` |
| `pnpm db:psql` | a psql shell in the dev postgres |
| `pnpm db:down` | stop the dev postgres, keeping its data |
| `pnpm db:reset` | drop the dev database volume and start fresh |
| `pnpm admin <command>` | the [admin commands](operations.md#admin-commands), against the dev database |
| `pnpm test:desktop` | the desktop app's integration tests (`desktop/**/*.itest.ts`) one file at a time, on the real Node and PostgreSQL it ships: the lock, backups, restore, upgrade and the app server under the supervisor. Run `pnpm desktop:fetch` first. They use ports 30402 to 30459 |
| `pnpm desktop:fetch` | `desktop/scripts/fetch-runtime.ts`: fills `desktop/.runtime/` with the Node and PostgreSQL the app bundles. See [The desktop app](#the-desktop-app) |
| `pnpm core:sync <path-to-raccoon-core> <tag>` | replaces `core/` with raccoon-core's `core/` folder at that tag, from a local clone, and writes `core/VERSION` with the tag, the commit and the files' hash. It refuses a copy edited since its last sync unless `--force` is given. A tag that changes core's stat block shape needs the version steps `shared/migrate.statBlockShape.test.ts` asks for (docs/design/design-v1-stat-block-file.md 5.3) |
| `pnpm test:backup` | the backup check (`scripts/backup-check.ts`): `docker/backup.sh` through its compose services, in a compose project and postgres of its own (port 5235). Needs Docker, takes about 5 minutes. Run it before a release that touches backups |

`docker compose up --build raccoon` builds the production image from this
checkout and runs it against the dev postgres, on http://127.0.0.1:9180, as
the [Quick start](../README.md#quick-start) runs the published one. It is how to try a
build before it goes to a server.

### Coverage

`pnpm coverage` runs the unit tests, then the integration tests, with Node's built-in coverage (`--experimental-test-coverage`) and prints the share of lines run for `server`, `shared`, `core`, `client` and `scripts`, and one figure for the shipped code. Shipped code is `server`, `shared`, `core` and `client`, which is what runs in the image or the browser. `scripts` is build and release tooling, of which only `scripts/admin.ts` ships, so it is reported on its own and left out of that figure.

Node's report lists only the files a test loaded, so a shipped file that no test imports would add nothing and hide its gap. The script therefore lists the tracked `.ts` and `.tsx` files in `server`, `shared`, `core` and `client` with `git ls-files` and adds each one the report left out, with all its lines at zero. Node counts every physical line of a loaded file, blank lines and comments included, so an unloaded file is counted the same way. A line that Node never reported for a loaded file stays uncounted.

Test files (`*.test.ts`, `*.itest.ts`) and test infrastructure are left out whether a test loaded them or not. Test infrastructure is found by name in `scripts/coverage.ts`: a file ending in `Testing`, `Testutil` or `Testkit` (as in `shared/testutil.ts`, `shared/perPlayerTestutil.ts`, `server/rooms/undoTesting.ts`, `client/features/dice/abilityMenu.testing.ts`), and anything under `client/components/testing/` or `core/testing/`. A new helper named that way is left out with no further step. Files with those names, every folder named `testing`, and the tests are also left out of the Docker image (`.dockerignore`) and the desktop app (`desktop/scripts/stage.ts`), so nothing that ships may import one. The development-only room in `client/dev/` and its fixture, which the production bundle drops, and two stand-ins of the desktop shell's tests are listed by hand. A helper with any other name counts as shipped code and ships. A listed file that no longer exists fails the script's own test.

The browser tests are measured in a run of their own and then added. With `E2E_COVERAGE_DIR` set to a folder, each browser test process saves Chrome's JavaScript coverage of the client there: which characters of each chunk in `dist/` ran. `pnpm coverage --e2e <folder>` maps those back to source lines through the build's source maps, with Node's `SourceMap` from `node:module`, and prints a second report in which a line counts when the unit, integration or browser tests ran it:

```bash
pnpm build
rm -rf test-results/e2e-coverage
E2E_COVERAGE_DIR=test-results/e2e-coverage pnpm test:e2e:shard 1 1
pnpm coverage --e2e test-results/e2e-coverage
```

Taking the coverage made the whole suite about 3% slower in one shard on one machine. Start with an empty folder and leave `dist/` as the browser tests ran it: the script refuses a chunk that changed since, or a build from other sources than the checkout holds. In the browser's figure a line holding code counts when code from it ran. A line with none, such as a comment, a type or an import, counts unless the nearest code above and below it both never ran, so a function no test called counts as not run, comments and all, as Node counts it. Which lines hold code comes from a second build, into a temporary folder, that keeps every module whole and unminified, so code the shipped build leaves out counts as not run rather than as a comment.

The browser's figure mostly errs low. Its coverage is taken before each navigation a test starts and before a page closes, so a navigation the page starts itself, such as `location.reload()`, loses what the page ran since the last take. Code that runs only in a Web Worker is not measured, and the server's code counts only from the unit and integration tests. It errs high on a closing line, such as a lone `}`, that the build places no code on, which counts when the code below it ran even if the function it closes never did.

### Property tests

Some unit tests are property tests, written with
[fast-check](https://fast-check.dev/) in files named `*.prop.test.ts`. Each
states a rule that must hold for every input, such as "the dice parser never
throws, and every formula it accepts is within the grammar's bounds", and
checks it against thousands of generated inputs: any text in the Dice field
and in a journal page, Universal VTT files and D&D Beyond characters with
edits a broken exporter or a hostile sender could make, protocol messages
past every bound, and random wall geometry. When a case breaks the rule,
fast-check shrinks it to a small counterexample and prints it with the seed
that found it.

`pnpm test` runs them on a fixed seed, so every run tries the same cases and
a failure in continuous integration fails the same way on your machine. Two
environment variables widen the search when you work on one of these areas:

| Variable | What it does |
| --- | --- |
| `FC_SEED` | another seed, for cases the default run never tries |
| `FC_RUNS` | how many cases each property tries, in place of its own count |

```bash
FC_SEED=7 FC_RUNS=20000 node --test shared/dice/dice.prop.test.ts
```

To replay a failure, run its file again with the seed fast-check printed.
The `*.random.test.ts` files are seeded random tests of the same idea, with
generators of their own.

## Coding standards

The code is TypeScript throughout: the server, the shared rules, the
scripts and the React client. Contributions are expected to follow these
standards, and most of them are checked for you.

These are checked on every change, by `pnpm typecheck`, by the tests and
by CodeQL, so a change that breaks one fails CI:

- **Strict TypeScript.** `strict`, `noUncheckedIndexedAccess` and
  `noFallthroughCasesInSwitch` are on in
  [`tsconfig.base.json`](../tsconfig.base.json), and any type error fails
  the build.
- **Erasable syntax only.** Node runs the server's `.ts` files directly by
  stripping their types, so the code uses no enums, no namespaces that hold
  code, no parameter properties and no decorators. `erasableSyntaxOnly`
  turns each of these into a type error.
- **Explicit imports.** A relative import names its file with its
  extension, or uses the `#shared/`, `#core/` and `#server/` paths from
  `package.json`. The typechecks of the server and of the tools refuse one
  without, for every file outside `client/`, and the client follows the
  same rule. A type-only import is written `import type`
  (`verbatimModuleSyntax`).
- **Parameterized SQL.** Queries take their values as parameters (`$1`,
  `$2`), never as text pasted into the SQL. CodeQL's injection queries look
  for the second kind.
- **Straight apostrophes** in the client's words, checked by
  `client/lib/straightApostrophes.test.ts`.
- **Layout** follows [`.editorconfig`](../.editorconfig): UTF-8, LF line
  endings, a final newline, space indents and no trailing spaces outside
  Markdown, checked for every file in the repository by
  `scripts/editorconfig.test.ts`. Editors that read `.editorconfig` apply it
  as you type.

These are conventions that review looks for:

- **Validate at the edge.** Anything that comes from outside the server is
  checked by a zod schema with explicit bounds, in
  [`shared/protocol.ts`](../shared/protocol.ts) for messages and ops,
  before it is used.
- **Comments say why.** Name things so the code says what it does, and
  keep comments for the reasons, the limits and the surprises.
- **Client styling** is inline, from the tokens in
  [`client/lib/theme.ts`](../client/lib/theme.ts).
- **Words** in comments, docs and the app are plain American English, with
  no em dashes and no semicolons in prose. Contractions are fine. The rest of
  the rules for docs are in [Writing the docs](writing.md).

## The desktop app

The desktop app (`desktop/`, design in
[design-v1-local-app.md](design/design-v1-local-app.md)) runs the server and a
PostgreSQL of its own on one computer. Its code splits by what may import
Electron. Only `desktop/electron/` imports `electron`, `electron-updater` or
`@electron/*`, so `pnpm typecheck` and `pnpm test` need no desktop packages,
and `desktop/shell/imports.test.ts` fails on any other file that does. The
shell's logic is in `desktop/shell/`, the supervisor in `desktop/runtime/`,
the window's page in `desktop/window/`, and what they share, including every
word the window shows, in `desktop/contract.ts`. Server code may only
`import type` from the contract, since the image holds no `desktop/`.

`desktop/` is a pnpm project of its own, with its own lockfile, so the
server's lockfile and image don't change. `pnpm --dir desktop install`
installs Electron and electron-builder.

| Command | What it does |
| --- | --- |
| `pnpm desktop:fetch` | downloads Node and PostgreSQL for this computer into `desktop/.runtime/`, checks each against the SHA-256 in `desktop/pins.json`, verifies PostgreSQL's provenance with `gh attestation verify` (needs the GitHub CLI and `GH_TOKEN`), prunes it and checks the floors. `--no-attestation` skips the provenance check for working offline, and CI never passes it |
| `node desktop/scripts/test-db.ts pnpm test:int` | runs a command with `DATABASE_URL` pointing at a throwaway cluster from the fetched PostgreSQL, as CI does on Windows, where no database runs as a service |
| `pnpm test:desktop` | the integration tests above |
| `pnpm exec vite --config desktop/window/vite.config.ts` | the window's page on http://localhost:5174 with a fake bridge. `?scenario=<name>` picks a state (`running`, `no-rooms`, `update-install` and the rest of `desktop/window/scenarios.ts`) |
| `node desktop/e2e/run.ts` | the desktop e2e files (`window.e2e.ts` and `shell.e2e.ts`), one at a time, each stopped whole if it hangs. Name files to run only those, such as `node desktop/e2e/run.ts window`. On Linux run it under `xvfb-run -a`. The window's file uses `E2E_PORT`, 30600 unless set |

To build the app for this computer, run these in order. The last step makes
the installer in `desktop/out/dist`, and `--dir` there makes only the
unpacked app:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm desktop:fetch
node desktop/scripts/stage.ts
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop run build
node desktop/build/pack.ts
```

`desktop/scripts/stage.ts` assembles the server in a folder outside the
repository (printed when it ends), so pnpm sees no ancestor lockfile or
`node_modules` and installs the production packages as a plain tree that
electron-builder copies as it is. Packing for another system or CPU needs a
computer of that kind, so CI builds each of the five installers on its own
runner. [Desktop assets](releasing.md#desktop-assets) in releasing.md covers
`desktop.yml`, its dry runs and how a release is checked.

## Continuous integration

GitHub Actions runs [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
on every push to `main` or to a branch under `ci/`, on pull requests to
`main`, and by hand from the Actions tab. It needs no secrets and deploys
nothing.

A pull request from one of this repository's own `ci/` branches skips
every job, since the push run on the same commit already runs them all. A
pull request from anywhere else, such as Dependabot's, runs everything.

The **CI passed** job is the one status check `main`'s ruleset requires.
It runs after every other job, however they ended, and fails unless each
one passed or was skipped by the workflow's own design: **e2e-macos**
while its list is empty or on a docs-only push, **int-clock** and
**lan-webkit** on a docs-only push, and every job in a pull request from one
of this repository's `ci/` branches. In that pull request
it is named **Tested by the push run** instead, so the only **CI passed**
on the commit is the push run's, which ran the jobs. GitHub counts a skipped job as passed for a
required check, and two checks with one name on a commit leave the result
ambiguous.

[CodeQL](../.github/workflows/codeql.yml) scans code on main and pull requests.
[OpenSSF Scorecard](../.github/workflows/scorecard.yml) checks repository security
on main. Both also run weekly. [Dependabot](../.github/dependabot.yml) proposes
weekly grouped updates after a 14-day cooldown. The Image workflow's Release
step publishes a GitHub Release only after its signed image and tags have
been published successfully, and
[Release assets](../.github/workflows/release-assets.yml) then attaches the
signed source archive, SBOM and build provenance
([docs/releasing.md](releasing.md#release-assets)).
[Desktop](../.github/workflows/desktop.yml) builds, checks and attaches the
desktop installers to the release and runs on a `ci/` push that changes
`desktop/` ([docs/releasing.md](releasing.md#desktop-assets)).

These jobs run on Ubuntu:

- **build**: `pnpm build` once, kept for the e2e shards.
- **typecheck-int**: `pnpm typecheck` and `pnpm test:int`, the second
  against a postgres service container like the one in `docker-compose.yml`.
- **int-clock**: `pnpm test:int:clock`, on a postgres container of its own,
  once the build has said the push is not docs only.
- **lan-webkit**: `e2e/local-lan.e2e.ts` in the pinned Chrome and Playwright's WebKit
  (`E2E_BROWSERS=chromium,webkit`), on a postgres container of its own, once
  the build has said the push is not docs only. It covers the desktop app's
  web side over plain HTTP, where WebKit differs from Chrome.
- **unit**, 5 shards at once: `pnpm test --test-shard=<i>/5`, Node's own split of the
  files `pnpm test` runs, so each file runs in one shard. It needs no database.
  The step runs under `scripts/unit-watch.ts`, which fails a shard still running
  3 minutes before the job's limit and names each test file it was still running,
  with its processor time, which tells a file that waits from one that loops.
- **e2e**, 14 shards at once: each shard installs, downloads the build,
  gets a postgres service container of its own and runs its share of
  `e2e/*.e2e.ts`, one file at a time, in Google Chrome.
  One of them, `e2e/a11y.e2e.ts`, is the accessibility sweep: axe-core over
  the room's surfaces as the DM and as a player, on a computer and a phone
  and in the light theme and at 130%, with Tab walks. A violation its
  `KNOWN` list does not excuse with a reason fails the shard, and
  `a11y-violations.json` in the screenshot folder lists what it saw.
  `A11Y_REPORT=1` lists without failing, on a laptop only.
- **CI passed**: every other job's result, as one check (above).

A push to a `ci/` branch whose merge base is `main`'s tip, and that
changes only docs against it, runs just the typecheck, the unit tests, the
build and `e2e/guide.e2e.ts`, which draws the DM guide from `docs/`, and
still ends green, so the deploy gate takes it. The docs are the Markdown
files, pictures and Excalidraw sources under `docs/`, and the Markdown
files at the repository's root (`scripts/ci-scope.ts`). Anything else may
reach the app, its image or its tests. Any other push, a branch behind
`main` among them, and every push to `main`, runs everything.

The app draws its text in Inter, which it serves itself from
`public/fonts/`, so a page lays out the same on the Linux shards as on a
phone or a Mac. Each shard still installs Roboto, Ubuntu's package taken
from its archive by its checksum, and makes it the system font with
`e2e/fonts.conf`, as the fallback font. It draws only before
Inter loads and for the few characters Inter's subset lacks, as on an
Android phone. A file that still fails on Linux from font metrics alone,
and cannot be made tolerant without losing what it guards, goes in
`e2e/macos-only.json` with the reason. The Linux shards leave those files
out, and an **e2e-macos** job runs them on a Mac. The list is empty, and
the macOS job runs only when it is not.

CI runs one exact Chrome for Testing build, not the Google Chrome on the
runner image, so an image update cannot turn a run red overnight. Each e2e
job downloads it from Google's store, checks the zip against a checksum
written in `ci.yml`, and sets `E2E_CHROME_PATH` to it. The harness
(`e2e/harness.ts`) then launches that executable wherever a file asks for
the system Chrome, and each file's log names the version it ran on. With
`E2E_CHROME_PATH` unset, as on a laptop, the system Chrome runs. To move to
a new build, change `CHROME_VERSION` and the two checksums, one for
`chrome-linux64.zip` and one for `chrome-mac-arm64.zip`, at the top of
`ci.yml`. The **Nightly Chrome** workflow runs the 14 shards each night on
the image's own Chrome stable, so a new release shows up there first. It is
not a required check, and a red run only says the pin needs a look.

A newer push to a `ci/` branch cancels that branch's run in progress. Every
push to `main` runs to the end, so each commit there is tested. A failing
e2e file runs once more, and its shard fails only if the rerun fails too. A
file that passed only on its rerun shows as a warning on the run. A shard
that failed, was cancelled or reran keeps its logs and screenshots as an
artifact for five days.

Each shard has a deadline 5 minutes inside its job's time limit
(`--deadline`). A run's limit leaves time for a rerun and for the files
after it, a rerun that would not fit is skipped, and the shard reports
what ran either way. So a file that hangs every time still fails with its
logs kept, rather than the job being cut off.

A shard counts one and a half times the recorded time for every file it still
has to run, and leaves out a file the time left can't hold. That fails the
shard with "not run, too little of the job's time left". The e2e job's limit
is 65 minutes, which holds the fullest shard at that pace after 6 minutes of
setup, with room for files to come, and `scripts/ci-workflow.test.ts` fails
once it no longer does.

`scripts/e2e-shard.ts` decides which files each shard runs, by the times in
`e2e/durations.json`: the longest file first, each onto the shard with the
least time so far. A file missing there counts as `defaultSeconds`. Each
shard prints the time every file took. After a file grows or a new one
lands, rewrite the list from a few green runs with
`node scripts/e2e-durations.ts <run id> ...`, which reads those times
through `gh`. The list holds CI seconds, the largest of the runs given, and
the longest of the 14 shards plans about 30 minutes. A 15th shard would save
about two minutes of that and wait for a runner, so the count stays. A run is 24 jobs and peaks at 22
at once, of the account's 20 Linux jobs, so two jobs wait for a runner, and a
second run that overlaps it queues part of its shards, and so do the jobs of
other workflows while a run is at its peak.

A file that takes much over 5 minutes in CI holds its shard up, so a long
one is split into files that each build their own room from a module they
share, as `e2e/alignmentRoom.ts` does for the alignment sweep's six files,
`e2e/barrestRoom.ts` for the resting bar's four, `e2e/tokenpanelRoom.ts`
for the token panel's four and `e2e/kindsPage.ts` for the controls' two. The new alignment and token-panel splits have
initial planning estimates in `e2e/durations.json`, pending measured CI
times. Keep every test when splitting and check each resulting file stays
under five minutes.

A shard runs on a laptop too, against the dev postgres. Build first, then
give the shard's number and the shard count. `--list` prints what every
shard would run, without running it. On a Mac a shard includes the files
of `e2e/macos-only.json`, and `--macos-only` shards only those.

```bash
pnpm build
pnpm test:e2e:shard 1 3
pnpm test:e2e:shard 1 3 --list
```

It reads `E2E_PORT`, `DATABASE_URL` and `E2E_SCREENSHOT_DIR` as
`pnpm test:e2e` does. Each file's output also goes to
`test-results/e2e-logs`, and its screenshots to a folder of its own. Shards
can run side by side on one machine when each has its own database and its
own `E2E_PORT`, at least 60 apart: a file uses ports up to `E2E_PORT` plus
51, the range leaves room for the next files' offsets, and the join limits
count every run from one address in the database. `e2e/local-lan.e2e.ts` is
on `E2E_PORT` plus 34, and plus 35 for the server it restarts with Players on
this network can join off. On macOS, reserve port
7000 for AirPlay Receiver. Choose a whole 60-port range that excludes it,
such as 7010 to 7069 with `E2E_PORT=7010`, then 7070 to 7129 with
`E2E_PORT=7070`. Bases from 6941 through 7000 include port 7000 and must be
skipped. Lane briefs should reserve those whole ranges too.

## Rebuilding with a changed MP3 encoder

The browser encodes a DM's sound files with `@breezystack/lamejs`, which is
under the GNU Lesser General Public License v3.0. The build keeps it in a
chunk of its own and puts its license texts beside that chunk
(`client/features/sound/upload/licenses/`), so anyone who gets the app can
swap in a changed copy of the library. To do so, point the dependency at
your copy in `package.json` (a `file:` path or your own published version),
run `pnpm install`, then `pnpm build`. The build writes the library as
`assets/lamejs-<hash>.js`, and the encode worker loads that file, so the
new build uses your copy. The encoder runs only in the DM's browser, when a
file is not already a suitable MP3, and `pnpm test` checks that its output
still passes the server's frame check.

## Building for another architecture

The server builds its own image, for its own CPU architecture. This is
only for trying another architecture's image on your own machine, for
example linux/amd64 on an Apple Silicon Mac:

```bash
docker buildx build --platform linux/amd64 -t raccoon-vtt:amd64 --load .
```

The client build runs natively and only the production dependency install
runs under emulation. pnpm installs the native packages that match the
target, so the image gets `@img/sharp-linux-x64` and
`@node-rs/argon2-linux-x64-gnu`.
