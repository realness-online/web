import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync as mkdtemp_sync, rmSync as rm_sync, writeFileSync as write_file_sync } from 'node:fs'
import { join } from 'node:path'
import { sync_check as wire, turn_child } from './index.js'

const scratch = mkdtemp_sync(join(process.env.TMPDIR ?? '.', 'sync-check-'))
const script = (/** @type {string} */ name, /** @type {string} */ body) => {
  const file = join(scratch, name)
  write_file_sync(file, body)
  return file
}

test.after(() => rm_sync(scratch, { recursive: true, force: true }))

test('a check runs in its own process and reports its start and line', async () => {
  const started = []
  const file = script(
    'ok.mjs',
    `console.log(JSON.stringify({ start: ['vault/Projects'] }))\nconsole.log(JSON.stringify({ line: 'Sync: 1 arrived, 0 wait' }))`
  )
  const line = await turn_child({ on_start: folders => started.push(folders) }, { script: file })
  assert.equal(line, 'Sync: 1 arrived, 0 wait')
  assert.deepEqual(started, [['vault/Projects']])
})

test('a check that hangs is stopped at its limit, and pi stays free meanwhile', async () => {
  const file = script('hang.mjs', 'while (true) {}')
  let ticks = 0
  const ticker = setInterval(() => (ticks += 1), 10)
  const began = Date.now()
  await assert.rejects(turn_child({}, { script: file, limit_ms: 300 }), /stopped after/)
  clearInterval(ticker)
  assert.ok(Date.now() - began < 2000)
  assert.ok(ticks >= 10)
})

test('a check that fails says why', async () => {
  const file = script('fail.mjs', "throw new Error('fetch failed')")
  await assert.rejects(turn_child({}, { script: file }), /fetch failed/)
})

const harness = turn => {
  const handlers = {}
  wire({ on: (name, handler) => (handlers[name] = handler) }, { turn })
  return handlers
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('a slow check never holds the turn', async () => {
  const handlers = harness(() => new Promise(() => {}))
  assert.equal(await handlers.before_agent_start({ messageType: 'user' }), undefined)
})

test('a change starts the next turn with one line', async () => {
  const handlers = harness(async () => 'Sync: 2 arrived, 0 wait')
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  const out = await handlers.before_agent_start({ messageType: 'user' })
  assert.deepEqual(out.message, {
    customType: 'sync-check',
    content: 'Sync: 2 arrived, 0 wait',
    display: false
  })
})

test('the footer says when a sync starts, and it ends with a note', async () => {
  const seen = []
  const ui = {
    setStatus: (key, text) => seen.push(['status', text]),
    notify: (text, kind) => seen.push([kind, text])
  }
  const handlers = harness(async ({ on_start }) => {
    on_start(['vault/Projects', 'quarantine'])
    return 'Sync: 1 arrived, 0 wait'
  })
  await handlers.before_agent_start({ messageType: 'user' }, { hasUI: true, ui })
  await settle()
  assert.deepEqual(seen, [
    ['status', 'Sync: pulling Projects, quarantine'],
    ['status', undefined],
    ['info', 'Sync: 1 arrived, 0 wait']
  ])
})

test('no change adds nothing to the turn', async () => {
  const handlers = harness(async () => null)
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  assert.equal(await handlers.before_agent_start({ messageType: 'user' }), undefined)
})

test('one check runs at a time', async () => {
  let calls = 0
  const handlers = harness(() => ((calls += 1), new Promise(() => {})))
  await handlers.before_agent_start({ messageType: 'user' })
  await handlers.before_agent_start({ messageType: 'user' })
  assert.equal(calls, 1)
})

test('a failed check says so on the next turn', async () => {
  const handlers = harness(async () => {
    throw new Error('offline')
  })
  await handlers.before_agent_start({ messageType: 'user' })
  await settle()
  const out = await handlers.before_agent_start({ messageType: 'user' })
  assert.equal(out.message.content, 'Sync failed: offline')
})

test('a settled turn uploads once, and a second waits for the first', async () => {
  let calls = 0
  let finish
  const handlers = {}
  wire(
    { on: (name, handler) => (handlers[name] = handler) },
    {
      turn: async () => null,
      upload: () => {
        calls += 1
        return new Promise(resolve => (finish = resolve))
      }
    }
  )
  await handlers.agent_settled()
  await handlers.agent_settled()
  assert.equal(calls, 1)
  finish()
  await settle()
  await handlers.agent_settled()
  assert.equal(calls, 2)
})

test('f1: a check never shares the lock with an upload', async () => {
  const events = []
  let end_check
  let end_upload
  const handlers = {}
  wire(
    { on: (name, handler) => (handlers[name] = handler) },
    {
      turn: () => {
        events.push('check start')
        return new Promise(resolve => {
          end_check = () => {
            events.push('check end')
            resolve(null)
          }
        })
      },
      upload: () => {
        events.push('upload start')
        return new Promise(resolve => {
          end_upload = () => {
            events.push('upload end')
            resolve(null)
          }
        })
      }
    }
  )
  await handlers.before_agent_start({ messageType: 'user' })
  await handlers.agent_settled()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(events, ['check start'])
  end_check()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(events, ['check start', 'check end', 'upload start'])
  await handlers.before_agent_start({ messageType: 'user' })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(events, ['check start', 'check end', 'upload start'])
  end_upload()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(events, ['check start', 'check end', 'upload start', 'upload end', 'check start'])
  end_check()
})
