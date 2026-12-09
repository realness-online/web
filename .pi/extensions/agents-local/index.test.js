import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import extension from './index.js'

const harness = fileURLToPath(new URL('../../..', import.meta.url))
const base = join(harness, 'artifacts', `agents-local-test-${process.pid}`)

after(() => rmSync(base, { recursive: true, force: true }))

/** A scratch harness root, marked by `.pi/bin` and `work/`. */
const scratch = (name, { starter } = { starter: '' }) => {
  const root = join(base, name)
  mkdirSync(join(root, '.pi/bin'), { recursive: true })
  mkdirSync(join(root, 'work'), { recursive: true })
  if (starter !== undefined) {
    mkdirSync(join(root, '.pi/starter'), { recursive: true })
    writeFileSync(join(root, '.pi/starter/AGENTS.md'), starter)
  }
  return root
}

const project = (root, name, files = {}) => {
  const dir = join(root, 'work', name)
  mkdirSync(dir, { recursive: true })
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content)
  return dir
}

/** Run the extension's discover handler for `cwd`. */
const discover = async cwd => {
  const handlers = {}
  extension({ on: (name, fn) => (handlers[name] = fn) })
  await handlers.resources_discover({ cwd })
}

const read = path => readFileSync(path, 'utf8')

test('the starter AGENTS.md seeds the harness, with the work table added', async () => {
  const root = scratch('seed', { starter: '# Personal\n\nBe direct.\n' })
  project(root, 'alpha', { '.git': '' })
  await discover(join(root, 'work/alpha'))
  const text = read(join(root, 'AGENTS.md'))
  assert.match(text, /^# Personal/)
  assert.match(text, /## work\/ \(projects\)/)
  assert.match(text, /\| `alpha` \| \(add description\) \|/)
  assert.match(text, /No git: \./)
})

test('a sync block keeps hand-written descriptions and lists only apps with a package', async () => {
  const root = scratch('sync')
  const desc = 'Keeps things tidy.'
  writeFileSync(
    join(root, 'AGENTS.md'),
    `# Person

<!-- agents-local:work-sync -->
| Project | What it is |
|---------|------------|
| \`beta\` | ${desc} |
<!-- /agents-local:work-sync -->
`
  )
  project(root, 'beta', { '.git': '', 'package.json': '{"name":"beta"}' })
  project(root, 'alpha', { 'package.json': '{"name":"alpha","description":"The first one."}' })
  mkdirSync(join(root, 'apps/app'), { recursive: true })
  writeFileSync(join(root, 'apps/app/package.json'), '{"name":"app"}')
  mkdirSync(join(root, 'apps/spa'), { recursive: true })
  mkdirSync(join(root, '.git'), { recursive: true })

  await discover(root)
  const text = read(join(root, 'AGENTS.md'))
  const rows = text.split('\n').filter(line => /^\| `/.test(line))
  assert.deepEqual(rows, ['| `alpha` | The first one. |', '| `apps/app` | app |', '| `beta` | Keeps things tidy. |'])
  assert.match(text, /^No git: `alpha`, `apps\/app`\.$/m)
})

test('a project hint reads the package name, then the readme, then gives up', async () => {
  const root = scratch('hints')
  project(root, 'by-name', { 'package.json': '{"name":"pkg-name"}' })
  project(root, 'same-name', { 'package.json': '{"name":"same","description":"same"}' })
  project(root, 'by-readme', { 'README.md': '# Title\n\n![badge](x.png)\nThe real line.\n' })
  project(root, 'broken-package', { 'package.json': 'not json', 'README.md': '\n\nFrom the readme\n' })
  project(root, 'empty')
  await discover(root)
  const text = read(join(root, 'AGENTS.md'))
  assert.match(text, /\| `by-name` \| pkg-name \|/)
  assert.match(text, /\| `same-name` \| same \|/)
  assert.match(text, /\| `by-readme` \| Title \|/)
  assert.match(text, /\| `broken-package` \| From the readme \|/)
  assert.match(text, /\| `empty` \| \(add description\) \|/)
})

test('a legacy work section is rewritten with the sync block inside it', async () => {
  const root = scratch('legacy')
  writeFileSync(
    join(root, 'AGENTS.md'),
    `# Person

## work/ (projects)

| Project | What it is |
|---------|------------|
| \`old\` | Stale. |

## Workspace

Here.
`
  )
  project(root, 'alpha')
  await discover(root)
  const text = read(join(root, 'AGENTS.md'))
  assert.match(text, /## work\/ \(projects\)\n\nCode and client work live in `work\/<project>\/`/)
  assert.match(text, /\| `alpha` \| \(add description\) \|/)
  assert.equal(text.includes('Stale.'), false)
  assert.match(text, /## Workspace\n\nHere\.\n$/)
})

test('a file with no work section gets one above its first heading', async () => {
  const root = scratch('fresh')
  writeFileSync(join(root, 'AGENTS.md'), '# Person\n\nA note.\n\n## Workspace\n\nHere.\n')
  project(root, 'alpha')
  await discover(root)
  const text = read(join(root, 'AGENTS.md'))
  assert.ok(text.startsWith('# Person\n\nA note.\n\n## work/ (projects)'))
  assert.match(text, /<!-- \/agents-local:work-sync -->\n\n## Workspace/)
})

test('a file with no second heading gets the section appended', async () => {
  const root = scratch('flat')
  writeFileSync(join(root, 'AGENTS.md'), '# Person\n\nA note.\n')
  await discover(root)
  const text = read(join(root, 'AGENTS.md'))
  assert.ok(text.startsWith('# Person\n\nA note.\n\n## work/ (projects)'))
  assert.match(text, /No git: \.\n<!-- \/agents-local:work-sync -->\n$/)
})

test('a replay writes no harness file', async () => {
  const root = scratch('replay', { starter: '# Personal\n' })
  project(root, 'alpha', { '.git': '' })
  process.env.PI_REPLAY = '1'
  await discover(join(root, 'work/alpha'))
  delete process.env.PI_REPLAY
  assert.equal(existsSync(join(root, 'AGENTS.md')), false)
})

test('outside a harness root nothing is created or changed', async () => {
  const root = join(base, 'nowhere')
  mkdirSync(root, { recursive: true })
  await discover(root)
  assert.equal(existsSync(join(root, 'AGENTS.md')), false)
})
