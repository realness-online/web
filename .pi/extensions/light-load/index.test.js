import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import light_load, { harness_path } from './index.js'

mkdirSync(new URL('../../../artifacts/realness/', import.meta.url), { recursive: true })

const scratch = new URL('../../../artifacts/realness/', import.meta.url).pathname

const setup = (options, loader = async folder => ({ stdout: `loaded ${folder}\n` })) => {
  const handlers = {}
  const tools = []
  const loaded = []
  const load_folder = async folder => {
    loaded.push(folder)
    return loader(folder)
  }
  light_load(
    {
      on: (name, fn) => {
        handlers[name] = fn
      },
      registerTool: tool => tools.push(tool)
    },
    { ...options, load_folder }
  )
  return { handlers, tools, loaded }
}

const fixture = () => {
  const root = mkdtempSync(join(scratch, 'light-load-'))
  const state = join(root, 'state')
  mkdirSync(state)
  return {
    root,
    state,
    write: value => writeFileSync(join(state, 'light.json'), JSON.stringify(value))
  }
}

test('paths resolve inside the harness only', () => {
  assert.equal(harness_path('/realness', '/realness/work', '../vault/a.md'), 'vault/a.md')
  assert.equal(harness_path('/realness', '/realness', './vault/Projects/'), 'vault/Projects')
  assert.equal(harness_path('/realness', '/realness', '/etc/passwd'), null)
})

test('outside a VM it registers nothing', () => {
  const { handlers, tools } = setup({ actor: false })
  assert.deepEqual(handlers, {})
  assert.equal(tools.length, 0)
})

test('a VM explains loaded folders once at session start', () => {
  const { root, state, write } = fixture()
  write({ skipped: ['vault/Projects/a.md'], loaded: ['vault/Notes'] })
  const { handlers } = setup({ actor: true, root, state })
  handlers.session_start()
  const first = handlers.before_agent_start()
  assert.equal(first.message.customType, 'light-load')
  assert.equal(first.message.display, false)
  assert.match(first.message.content, /Loaded folders: vault\/Notes/)
  assert.match(first.message.content, /rest is in storage/)
  assert.equal(handlers.before_agent_start(), undefined)
  handlers.session_start()
  write({ skipped: [], loaded: ['vault/Projects'] })
  const later = handlers.before_agent_start()
  assert.match(later.message.content, /Loaded folders: vault\/Projects/)
  assert.match(later.message.content, /All files are here/)
  rmSync(root, { recursive: true, force: true })
})

test('the load tool pulls one folder and refuses paths outside the harness', async () => {
  const { root, state, write } = fixture()
  write({ skipped: ['vault/Projects/a.md'], loaded: [] })
  const { tools, loaded } = setup({ actor: true, root, state })
  const tool = tools.find(item => item.name === 'load')
  assert.ok(tool)
  const result = await tool.execute('load-test', { folder: './vault/Projects/' }, undefined, undefined, { cwd: root })
  assert.deepEqual(loaded, ['vault/Projects'])
  assert.equal(result.details.folder, 'vault/Projects')
  assert.equal(result.content[0].text, 'loaded vault/Projects')
  await assert.rejects(
    tool.execute('load-test', { folder: '../outside' }, undefined, undefined, { cwd: root }),
    /outside the harness/
  )
  await assert.rejects(tool.execute('load-test', { folder: '' }, undefined, undefined, { cwd: root }), /usage: load/)
  rmSync(root, { recursive: true, force: true })
})
