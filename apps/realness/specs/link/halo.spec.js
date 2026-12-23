import assert from 'node:assert/strict'
import { it } from 'node:test'
import { halo_runner } from '#root/src/link/halo.js'

const job = (name, kind = 'scout') => ({
  id: '1',
  kind,
  name,
  status: 'waiting',
  asked: '2026-11-30T10:00:00.000Z'
})

/** A streamed exec reply: output lines, then the exit line. */
const streamed = ({ lines = ['done: 3 leads'], exit = { exit_code: 0 } }) => ({
  status: 200,
  text: async () =>
    [
      ...lines.map(line => ({
        type: 'output',
        stream: 'stdout',
        data_b64: Buffer.from(`${line}\n`).toString('base64')
      })),
      ...(exit ? [{ type: 'exit', ...exit }] : [])
    ]
      .map(event => `${JSON.stringify(event)}\n`)
      .join('')
})

/** A halo that lists one running box and answers an exec. */
const fake_halo = (answer = {}) => {
  const calls = []
  return {
    calls,
    fetcher: async (url, options = {}) => {
      calls.push({ url, options })
      if (url.endsWith('/v1/actors'))
        return {
          status: 200,
          json: async () => ({
            actors: [
              { id: 'a-1', state: 'stopped' },
              { id: 'a-2', state: 'running' }
            ]
          })
        }
      return streamed(answer)
    }
  }
}

it('a scout job runs in the running box through the halo', async () => {
  const halo = fake_halo()
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: halo.fetcher
  })
  const result = await run(job('Leads/boiler rooms'))
  assert.equal(result.code, 0)
  assert.equal(result.said, 'done: 3 leads')
  const exec = halo.calls.at(-1)
  assert.match(exec.url, /\/v1\/actors\/a-2\/exec$/)
  assert.equal(exec.options.headers.authorization, 'Bearer a-pass')
  assert.deepEqual(JSON.parse(exec.options.body), {
    argv: ['/usr/local/bin/realness-scouts', 'Leads/boiler rooms'],
    cwd: '/',
    timeout: 900,
    stream: true
  })
})

it('a stream that ends with no exit line is a failed run', async () => {
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: fake_halo({ exit: null }).fetcher
  })
  await assert.rejects(run(job('Leads/x')), /ended before the scout/)
})

it('a job kind the halo cannot run is refused before any call', async () => {
  const halo = fake_halo()
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: halo.fetcher
  })
  await assert.rejects(run(job('Leads/x', 'poster')), /no such job kind/)
  assert.deepEqual(halo.calls, [])
})

it('a name that could pass a flag is refused', async () => {
  const halo = fake_halo()
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: halo.fetcher
  })
  await assert.rejects(run(job('--model x')), /not a scout name/)
  await assert.rejects(run(job('a; rm -rf /')), /not a scout name/)
})

it('an empty halo makes a box, then runs the scout in it', async () => {
  const calls = []
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: async (url, options = {}) => {
      calls.push(
        `${options.method} ${url.replace('http://127.0.0.1:18080', '')}`
      )
      if (url.endsWith('/v1/actors') && options.method === 'GET')
        return { status: 200, json: async () => ({ actors: [] }) }
      if (url.endsWith('/v1/actors'))
        return { status: 201, json: async () => ({ id: 'new-box' }) }
      return streamed({})
    }
  })
  await run(job('Leads/x'))
  assert.deepEqual(calls, [
    'GET /v1/actors',
    'POST /v1/actors',
    'POST /v1/actors/new-box/exec'
  ])
})
