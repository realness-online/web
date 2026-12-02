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
      return {
        status: 200,
        json: async () => ({
          exit_code: 0,
          stdout_b64: Buffer.from('done: 3 leads').toString('base64'),
          stderr_b64: '',
          ...answer
        })
      }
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
    timeout: 900
  })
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

it('an empty halo says there is no box', async () => {
  const run = halo_runner({
    url: 'http://127.0.0.1:18080',
    pass: () => 'a-pass',
    fetcher: async () => ({ status: 200, json: async () => ({ actors: [] }) })
  })
  await assert.rejects(run(job('Leads/x')), /no box/)
})
