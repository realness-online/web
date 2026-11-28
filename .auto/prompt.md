# Autoresearch: improve test coverage of the pi harness

## Objective
Raise real test coverage of the pi harness (`.pi/`): the scripts, extensions,
and skills the agent runs. Coverage comes from genuine behavioural tests of
that code — never from excluding files, mocking away the logic under test, or
tests that assert nothing.

## Metrics
- **Primary**: `pi_lines` (%, higher is better) — line coverage of `.pi/**/*.js`
  from the harness Node test suite (`node --test` with `--experimental-test-coverage`).
- **Secondary**: `pi_branches`, `pi_functions`, `pi_files`, `pi_lines_found`,
  `pi_lines_hit`.

## How to Run
`./.auto/measure.sh` — runs the harness suites with Node coverage, prints the
15 lowest-covered files, then `METRIC name=value` lines.

The script reads tests from `.pi/bin/harness/steps.js` `harness_specs`:
`.pi/bin/specs/**/*.spec.js`, `.pi/extensions/**/*.test.js`, `.pi/skills/**/*.test.js`.

## Files in Scope
- New and edited specs under `.pi/bin/specs/`, `.pi/extensions/*/*.test.js`,
  `.pi/skills/*/*.test.js`.
- The module under test only when a test exposes a real defect; keep such
  changes minimal and covered by the same spec.

## Off Limits
- `.pi/bin/checks/coverage.js` and `.auto/measure.js` include/exclude globs.
- No new dependencies.
- Product code in `apps/realness` outside `.pi` (read it for fixtures only).
- Existing behaviour: do not weaken assertions or delete tests to gain numbers.

## Constraints
- Every spec must pass. Do not change the benchmark to raise the number.
- Tests must exercise real paths: temp dirs under the repo (`artifacts/`),
  fixture files, injected fakes only at process boundaries.
- Follow repo style: `snake_case`, no semicolons, JSDoc only when typing helps,
  `node --test` with `assert`/`node:assert/strict`.
- One spec file per experiment is a good default size.

## What's Been Tried
- Baseline (run 1): 87.97% lines, 86.33% branches, 86.94% functions over 130
  files. Lowest: `graphics/make-animation.js`, `extensions/files/picker.js`,
  `extensions/agents-local/index.js`, `graphics/make-posters.js`,
  `extensions/review/index.js`, `lib/poster-driver.js`,
  `harness/session-format.js`, `prewalk/taken.js`, `extensions/memory/index.js`.

## What's Been Tried (runs 2-11)
- Kept: `review/index.test.js`, `agents-local/index.test.js` (also fixed an
  unescaped `WORK_SECTION` RegExp and an extra blank line), `edit-log/records.test.js`,
  `memory/extension.test.js`, `project-tooling/extension.test.js`,
  `poster-driver.spec.js`, check-skills/auto-fix/run-steps additions,
  `taken.spec.js` week fixture, `read-limits.spec.js` week fixture,
  spend `pages`/`read_page`, publish `local_phone`, and the check-skills report.
- Pattern that works: extension factories get a fake `pi` + fake `ctx`; extensions
  with bare imports are loaded through `.pi/runtime/.../extensions/loader.js`;
  aggregators that read module-level folders take a defaulted folder argument
  (`taken(since, { sessions, log })`, `counted(since, sessions)`) and read a
  fixture folder under `artifacts/`.
- Blocked: `files/index.js` + `picker.js` (loader's `pi.exec` cannot be faked),
  `memory/index.js` is done but its `agent_end` fetch path needs a fake service,
  graphics scripts (`make-animation`, `make-posters`, `gallery`, `mermaid-fit`)
  export nothing and run at import, `session-format.js` and `coverage.js` are
  argv-driven CLIs.
- Do not import a module with a query string to run it again: it creates a
  second lcov `SF` entry and double-counts the file. The check-skills main test
  that did this was removed.
- `log_experiment`'s commit has a 10s timeout and the pre-commit hook runs the
  full suite, so checkpoint with a direct commit after each keep.
