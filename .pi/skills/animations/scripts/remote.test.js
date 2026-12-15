import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

test('an actor calls the proxy with the halo pass and needs no app source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'animations-remote-'))
  const scripts = join(root, '.pi/skills/animations/scripts')
  const bin = join(root, 'bin')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(bin)
  copyFileSync(join(here, 'remote.js'), join(scripts, 'remote.js'))
  const helper = join(bin, 'realness-model-pass')
  writeFileSync(helper, '#!/bin/sh\nprintf "halo-pass\\n"\n')
  chmodSync(helper, 0o755)
  let auth
  const server = createServer(async (request, reply) => {
    auth = request.headers.authorization
    for await (const chunk of request) chunk
    const head = Buffer.from('{}')
    const size = Buffer.alloc(4)
    size.writeUInt32LE(head.length)
    reply.end(Buffer.concat([size, head]))
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address()
  try {
    const child = await run_node(
      `import(${JSON.stringify(new URL(`file://${join(scripts, 'remote.js')}`).href)})` +
        `.then(m => m.run('clip/test.onnx', {}))` +
        `.then(out => console.log(JSON.stringify(out)))`,
      {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          MODELS_URL: `http://127.0.0.1:${port}`
        }
      }
    )
    assert.equal(child.code, 0, child.stderr)
    assert.deepEqual(JSON.parse(child.stdout), {})
    assert.equal(auth, 'Bearer halo-pass')
  } finally {
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
})

const run_node = (source, { env }) =>
  new Promise((ok, fail) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', fail)
    child.on('close', code => ok({ code, stdout, stderr }))
  })
