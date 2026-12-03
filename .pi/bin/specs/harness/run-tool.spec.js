import assert from 'node:assert/strict'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  rmSync as rm_sync,
  writeFileSync as write_file_sync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { after, it } from 'node:test'
import { extension_tools, pi_extensions, run_tool } from '../../harness/run-tool.js'

const scratch = resolve(import.meta.dirname, '../../../../artifacts/tmp')

const made = []
after(() => made.forEach(folder => rm_sync(folder, { recursive: true, force: true })))

const extension = () => {
  mkdir_sync(scratch, { recursive: true })
  const folder = mkdtemp_sync(join(scratch, 'run-tool-fixture-'))
  made.push(folder)
  write_file_sync(
    join(folder, 'index.js'),
    `export default pi => {
  pi.registerCommand('noop', { handler: () => {} })
  pi.on('session_start', () => {})
  pi.registerTool({
    name: 'echo',
    description: 'Says it back.',
    parameters: { type: 'object', properties: { text: { type: 'string' } } },
    async execute(_id, params) {
      return { content: [{ type: 'text', text: 'said ' + params.text }] }
    }
  })
}
`
  )
  return folder
}

it('lists the tools an extension registers, with their schema', async () => {
  assert.deepEqual(await extension_tools(extension()), [
    {
      name: 'echo',
      description: 'Says it back.',
      parameters: { type: 'object', properties: { text: { type: 'string' } } }
    }
  ])
})

it('runs one tool with its parameters and returns its text', async () => {
  assert.equal(await run_tool(extension(), 'echo', { text: 'hi' }), 'said hi')
})

it('names a tool the extension does not have', async () => {
  await assert.rejects(run_tool(extension(), 'missing', {}), /no tool missing/)
})

it('lists remember and project_tooling from this harness', async () => {
  const root = resolve(import.meta.dirname, '../../../extensions')
  const names = [
    ...(await extension_tools(join(root, 'memory'))),
    ...(await extension_tools(join(root, 'project-tooling')))
  ].map(tool => tool.name)
  assert.deepEqual(names, ['remember', 'project_tooling'])
})

it('finds every extension pi loads: its own folder and each npm package', () => {
  const entries = pi_extensions().map(entry => entry.replace(/^.*?\.pi\//, '.pi/'))
  assert.ok(entries.includes('.pi/extensions/memory/index.js'))
  assert.ok(entries.includes('.pi/extensions/project-tooling/index.js'))
  assert.ok(entries.includes('.pi/agent/npm/node_modules/pi-autoresearch/extensions/pi-autoresearch/index.ts'))
})
