import { it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  check_command,
  check_needs,
  check_skill,
  path_claims,
  run_check,
  spec_check,
  split_fences
} from '../../checks/check-skills.js'

const artifacts = fileURLToPath(new URL('../../../../artifacts/', import.meta.url))
const root = join(artifacts, `check-skills-test-${process.pid}`)

const skill = (name, body, files = {}, check = 'true') => {
  const dir = join(root, 'skills', name)
  mkdirSync(dir, { recursive: true })
  const meta = check ? `\nmetadata:\n  check: ${check}` : ''
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Test. Use when testing.${meta}\n---\n\n${body}\n`
  )
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

it('a clean skill has nothing to report', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'work/realness'), { recursive: true })
  const dir = skill('clean', 'Run `scripts/ok.js`. Prose like `owner/repo` and `work/absent/x.md` is ignored.', {
    'scripts/ok.js': 'export const ok = 1\n'
  })
  const result = await check_skill(dir, root)
  assert.deepEqual([result.errors, result.warnings, result.name], [[], [], 'clean'])
})

it('stale paths, broken scripts, and long code blocks are reported', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'work/realness'), { recursive: true })
  const block = '```js\n' + 'x\n'.repeat(16) + '```'
  const dir = skill('broken', `See \`work/realness/.tooling.md\` and [ref](references/gone.md).\n\n${block}`, {
    'scripts/bad.js': 'const = 1\n',
    'scripts/bad.sh': 'if then\n',
    'references/here.md': 'x\n'
  })
  const { errors, warnings } = await check_skill(dir, root)
  assert.equal(errors.length, 2)
  assert.match(errors.join('\n'), /bad\.js does not parse/)
  assert.match(errors.join('\n'), /bad\.sh does not parse/)
  assert.match(warnings.join('\n'), /work\/realness\/\.tooling\.md/)
  assert.match(warnings.join('\n'), /references\/gone\.md/)
  assert.match(warnings.join('\n'), /1 code block over 15 lines \(longest 16\)/)
})

it('derived runtime state is not a stale path', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.pi/agent'), { recursive: true })
  const dir = skill('derived', 'The index lives at `.pi/agent/memory.db`.')
  const { warnings } = await check_skill(dir, root)
  assert.deepEqual(warnings, [])
})

it('a missing file beside derived state is still reported', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.pi/agent'), { recursive: true })
  const dir = skill('stale', 'The store lives at `.pi/agent/other.db`.')
  const { warnings } = await check_skill(dir, root)
  assert.match(warnings.join('\n'), /\.pi\/agent\/other\.db/)
})

it('paths inside code blocks and placeholders are not claims', () => {
  const { prose, blocks } = split_fences('a `skills/x/y.md`\n```\n`skills/z/q.md`\n```\n`<skill-dir>/scripts/a.js`')
  assert.deepEqual(blocks, [1])
  assert.deepEqual(path_claims(prose), ['skills/x/y.md'])
})

it('a skill without metadata.check is an error', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { errors } = await check_skill(skill('unchecked', 'Prose.', {}, null), root)
  assert.match(errors.join('\n'), /no metadata\.check/)
})

it('check commands unquote as YAML does, and run in the skill folder', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const front = check => `---\nname: x\nmetadata:\n  category: Tools\n  check: ${check}\n---\n`
  assert.equal(check_command(front("'python3 -c ''print(1)'''")), "python3 -c 'print(1)'")
  assert.equal(check_command(front('"a && b"')), 'a && b')
  assert.equal(check_command('---\nname: x\n---\n'), null)
  assert.equal(check_needs('---\nname: x\nmetadata:\n  check: a\n  needs: browser\n---\n'), 'browser')
  assert.equal(check_needs(front('a')), null)
  const dir = skill('runs', 'Prose.', { 'here.txt': 'x\n' })
  assert.equal(await run_check(dir, 'test -f here.txt'), null)
  assert.match(await run_check(dir, 'echo nope >&2; exit 3'), /check failed: .*\(nope\)/)
})

it('a skill says whether its check needs a browser', () => {
  const needs = value => `---\nname: a\ndescription: Test.\nmetadata:\n  check: true\n  needs: ${value}\n---\n\nBody.\n`
  assert.equal(check_needs(needs('browser')), 'browser')
  assert.equal(check_needs(needs("'browser'")), 'browser')
  assert.equal(check_needs('---\nname: a\nmetadata:\n  check: true\n---\n'), null)
  assert.equal(check_needs('no frontmatter'), null)
})

it('a check that passes is quiet, and one that fails names its last line', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(root, { recursive: true })
  assert.equal(await run_check(root, 'true'), null)
  const failed = await run_check(root, 'printf "one\\ntwo\\n" >&2; exit 3')
  assert.equal(failed, 'check failed: printf "one\\ntwo\\n" >&2; exit 3 (two)')
})

it('a check that runs too long is killed and says so', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(root, { recursive: true })
  const failed = await run_check(root, 'sleep 2', { timeout: 200 })
  assert.match(failed, /^check failed: sleep 2 \(killed by SIGTERM/)
})

it('the spec validator reads a real skill folder', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = skill('validated', 'A skill body.')
  const result = await spec_check(dir)
  assert.ok(Array.isArray(result.errors))
  assert.ok(Array.isArray(result.warnings))
})

it('the spec validator turns a crash into an error message', async t => {
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const result = await spec_check(join(root, 'no-such-skill'))
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /\S/)
})

it('the checker run over the real skills reports each one and leaves a zero exit', async t => {
  const argv1 = process.argv[1]
  const exit_code = process.exitCode
  const logged = []
  const log = console.log
  const exit = process.exit
  let exited
  console.log = (...args) => logged.push(args.join(' '))
  process.exit = code => (exited = code) || undefined
  t.after(() => {
    console.log = log
    process.exit = exit
    process.argv[1] = argv1
    process.exitCode = exit_code
  })
  process.argv[1] = fileURLToPath(new URL('../../checks/check-skills.js', import.meta.url))
  await import('../../checks/check-skills.js?summary-run')
  assert.ok(logged.length > 0)
  assert.match(logged.at(-1), /\d+ skills: \d+ clean, \d+ with warnings, 0 with errors$/)
  assert.equal(exited, 0)
})
