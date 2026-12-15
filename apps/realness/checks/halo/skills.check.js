import assert from 'node:assert/strict'
import { ACTOR_MIB } from '#root/src/halo/actors.js'
import { issue_halo_pass } from '#root/src/sign-on/node/halo-pass.js'

const API = process.env.API ?? 'http://127.0.0.1:8080'
const owner = process.env.OWNER ?? '+14156667777'
const secret = process.env.HALO_PASS_SECRET
assert.ok(secret, 'HALO_PASS_SECRET is not set')

const call = async (method, path, body) => {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${issue_halo_pass({ phone: owner }, secret)}`,
      ...(body && { 'content-type': 'application/json' })
    },
    body: body && JSON.stringify(body)
  })
  const text = await response.text()
  return {
    status: response.status,
    text,
    json: text.startsWith('{') ? JSON.parse(text) : undefined
  }
}

const exec = async (id, command, timeout = 300) => {
  const result = await call('POST', `/v1/actors/${id}/exec`, {
    argv: [
      'runuser',
      '-u',
      'realness',
      '--',
      'env',
      'HOME=/realness',
      'PATH=/usr/local/bin:/usr/bin:/bin',
      'sh',
      '-c',
      command
    ],
    timeout
  })
  assert.equal(result.status, 200, result.text)
  const out =
    Buffer.from(result.json.stdout_b64, 'base64').toString() +
    Buffer.from(result.json.stderr_b64, 'base64').toString()
  return { code: result.json.exit_code, out }
}

const made = await call('POST', '/v1/actors', {})
assert.equal(made.status, 201, made.text)
const { id } = made.json
try {
  const probe = await exec(id, 'head -1 /proc/meminfo; mount')
  assert.equal(probe.code, 0, probe.out)
  const mem_kb = Number(/MemTotal:\s+(\d+) kB/.exec(probe.out)?.[1])
  assert.ok(
    mem_kb > (ACTOR_MIB - 128) * 1024 && mem_kb <= ACTOR_MIB * 1024,
    `actor memory ${mem_kb} kB is not ${ACTOR_MIB} MiB`
  )
  assert.doesNotMatch(probe.out, / on \/models /, 'a /models disk is mounted')
  const animations = await exec(
    id,
    'cd /realness/.pi/skills/animations && node --test scripts/check-parts.test.js scripts/drawing-motion.test.js scripts/itemid.test.js scripts/remote.test.js'
  )
  console.log(animations.out.trim())
  assert.equal(animations.code, 0, 'the animations test failed in the actor')
  console.log(`PASS: smaller actor ${id} runs the animations test`)
  const skills = await exec(
    id,
    'cd /realness && node .pi/bin/checks/check-skills.js --run --no-browser'
  )
  console.log(skills.out.trim())
  assert.equal(skills.code, 0, "a shipped skill's check failed in the actor")
  console.log(`PASS: every shipped skill's check passes in actor ${id}`)
} finally {
  await call('DELETE', `/v1/actors/${id}`)
}
