import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { harness_root } from 'realness/harness/settings'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import f01 from './index.js'

const root = join(process.env.TMPDIR ?? join(harness_root(), 'artifacts/tmp'), 'python-guard-spec')
mkdirSync(join(root, 'py-app'), { recursive: true })
mkdirSync(join(root, 'scripts'), { recursive: true })
writeFileSync(join(root, 'py-app/pyproject.toml'), '')
writeFileSync(join(root, 'scripts/old.py'), '')
writeFileSync(join(root, 'package.json'), '{}')

const handlers = {}
f01({ on: (name, fn) => (handlers[name] = fn) })
const blocks = async command =>
  Boolean(await handlers.tool_call({ toolName: 'bash', input: { command }, toolCallId: 'x' }, { cwd: root }))

test('a stray .py file elsewhere does not allow Python', async () => {
  assert.equal(await blocks('python3 -c "print(1)"'), true)
})

test('Python inside a cd into a Python project runs', async () => {
  assert.equal(await blocks('cd py-app && python3 -m pytest'), false)
})

test('Python inside a VM is blocked', async () => {
  assert.equal(await blocks('limactl shell fc-local -- sudo nsenter -t 2 -m -p python3 /box/r.py'), true)
})

test('writing a new .py file is blocked', async () => {
  assert.equal(await blocks("cat > cases.py <<'E'\nimport re\nE"), true)
})

test('checking for Python runs', async () => {
  assert.equal(await blocks('which python3'), false)
})

test('PYTHON_GUARD_ALLOW=1 lets Python run', async () => {
  assert.equal(await blocks('PYTHON_GUARD_ALLOW=1 python3 -m pip install mako'), false)
})

test('PYTHON_GUARD_ALLOW=0 still blocks', async () => {
  assert.equal(await blocks('PYTHON_GUARD_ALLOW=0 python3 -c "print(1)"'), true)
})
