import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { harness_specs } from '../.pi/bin/harness/steps.js'
import { parse_lcov, totals } from '../.pi/bin/checks/coverage.js'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const out = join(root, 'artifacts/autoresearch')
mkdirSync(out, { recursive: true })
const lcov = join(out, 'harness.lcov')

const run = spawnSync(
  process.execPath,
  [
    '--test',
    '--experimental-test-coverage',
    '--test-coverage-include=.pi/bin/**/*.js',
    '--test-coverage-include=.pi/extensions/**/*.js',
    '--test-coverage-include=.pi/skills/**/*.js',
    '--test-coverage-exclude=**/*.spec.js',
    '--test-coverage-exclude=**/*.test.js',
    '--test-coverage-exclude=.pi/bin/specs/**',
    '--test-coverage-exclude=.pi/bin/fixtures/**',
    '--test-reporter=spec',
    '--test-reporter-destination=stdout',
    '--test-reporter=lcov',
    `--test-reporter-destination=${lcov}`,
    ...harness_specs
  ],
  { cwd: root, encoding: 'utf8' }
)

const tail = (run.stdout + run.stderr).split('\n').filter(line => /^ℹ (tests|pass|fail|duration_ms)/.test(line))
console.log(tail.join('\n'))
if (run.status !== 0) {
  const fails = (run.stdout + run.stderr).split('\n').filter(line => /^(✖|×) /.test(line)).slice(0, 20)
  console.log(fails.join('\n'))
  process.exit(1)
}

const files = parse_lcov(readFileSync(lcov, 'utf8'), root)
const pi = new Map([...files].filter(([path]) => relative(root, path).startsWith('.pi/')))
const sum = totals(pi)
const pct = ([found, hit]) => (found ? (hit / found) * 100 : 100)
const name = ([path]) => relative(root, path)
const line_rate = ([, file]) => {
  let found = 0
  let hit = 0
  for (const h of file.lines.values()) {
    found += 1
    if (h) hit += 1
  }
  return found ? hit / found : 1
}
const worst = [...pi].sort((a, b) => line_rate(a) - line_rate(b)).slice(0, 15)
console.log(
  worst.map(([path, file]) => `${(line_rate([path, file]) * 100).toFixed(1).padStart(6)}%  ${name([path])}`).join('\n')
)
console.log(`METRIC pi_lines=${pct(sum.lines).toFixed(2)}`)
console.log(`METRIC pi_branches=${pct(sum.branches).toFixed(2)}`)
console.log(`METRIC pi_functions=${pct(sum.functions).toFixed(2)}`)
console.log(`METRIC pi_files=${sum.files}`)
console.log(`METRIC pi_lines_found=${sum.lines[0]}`)
console.log(`METRIC pi_lines_hit=${sum.lines[1]}`)
