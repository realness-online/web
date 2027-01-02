import { it } from 'node:test'
import { environment_settings } from '#root/src/settings/environments.js'
import assert from 'node:assert/strict'
import { spawn, spawnSync as spawn_sync } from 'node:child_process'
import {
  readFileSync as read_file_sync,
  existsSync as exists_sync
} from 'node:fs'
import {
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { sync_dir } from '../../src/settings/output.js'
import { randomUUID as random_uuid } from 'node:crypto'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer as create_server } from 'node:http'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { actor_code } from '#root/lib/code-stamp.js'
import {
  local_plan,
  local_request,
  port_listeners,
  probe_local,
  signal_group,
  start_local,
  stop_holder,
  sweep_leftovers,
  local_artifacts,
  refresh_host_name,
  follow_host_name
} from '../../src/command/local-stack.js'

/**
 * A host with no certificate, so the plan does not depend on this machine's
 * lc3 state; and no refresh, so no spec ever touches real DNS or certificates.
 */
process.env.REALNESS_HOST = 'spec-no-cert'
process.env.REALNESS_HOST_REFRESH = 'off'
const root = file_url_to_path(new URL('../../../../', import.meta.url))
const entry = file_url_to_path(
  new URL('../../../../.pi/bin/harness/local.js', import.meta.url)
)

const fixture = (running = []) => {
  const services = local_plan().services
  const ready = new Set(running)
  const launched = []
  const stopped = []
  const options = {
    probe: async service => ({
      running: ready.has(service.name),
      ready: ready.has(service.name)
    }),
    launch: async service => {
      launched.push(service.name)
      ready.add(service.name)
      if (service.persistent) service.exited = true
      return { pid: 100 + launched.length }
    },
    stop: async (child, service) => {
      stopped.push(service.name)
    },
    take_over: async service => {
      ready.delete(service.name)
    }
  }
  return { services, launched, stopped, options }
}

it('one command works from another directory and leaves npm start as the harness entry', () => {
  const result = spawn_sync(
    'npm',
    ['--prefix', root, 'run', '--silent', 'local', '--', '--dry-run'],
    { cwd: root + 'apps/realness/docs', encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr)
  const plan = JSON.parse(result.stdout)
  assert.doesNotMatch(result.stdout, /sk-or-/)
  assert.deepEqual(
    plan.services.map(service => service.name),
    ['sign-in', 'sync', 'halo', 'proxy', 'workers', 'link', 'gate', 'frontend']
  )
  assert.ok(
    plan.services.every(service => service.cwd === root + 'apps/realness/')
  )
  const { scripts } = JSON.parse(
    read_file_sync(new URL('../../../../package.json', import.meta.url), 'utf8')
  )
  assert.equal(scripts.start, './.pi/bin/pi')
  assert.equal(scripts.local, 'node .pi/bin/harness/local.js')
  assert.equal(
    plan.services.find(service => service.name === 'gate').env.GATE_API_PORT,
    '18080'
  )
  const sync = plan.services.find(service => service.name === 'sync')
  assert.deepEqual(sync.args, ['run', 'start:sync:watch'])
  assert.equal(sync.env.STORE, 'disk')
  assert.equal(sync.env.SYNC_DIR, sync_dir())
  const proxy = plan.services.find(service => service.name === 'proxy')
  assert.equal(proxy.env.STORE, 'disk')
  assert.ok(proxy.env.PROXY_DIR.includes('artifacts'))
  assert.equal(proxy.env.PINS_DIR, sync_dir())
  assert.equal(
    plan.services.find(service => service.name === 'gate').env.PINS_DIR,
    sync_dir()
  )
  assert.match(proxy.env.ORIGINS, /http:\/\/localhost:5173/)
  assert.equal(
    local_plan({}).services.find(service => service.name === 'proxy').env
      .FREE_COST_PER_DAY,
    'Infinity'
  )
  const own = local_plan({ OPENROUTER_API_KEY: ' sk-or-own \n' }).services.find(
    service => service.name === 'proxy'
  )
  assert.equal(own.env.OPENROUTER_API_KEY, 'sk-or-own')
  assert.equal(own.env.FREE_COST_PER_DAY, 'Infinity')
  assert.equal(own.env.FREE_COST_PER_MONTH, 'Infinity')
  assert.doesNotMatch(proxy.env.ORIGINS, /realness\.local/)
  const gate = plan.services.find(service => service.name === 'gate')
  assert.deepEqual(gate.args.slice(-2), ['--environment', 'local'])
  assert.equal(gate.env.SYNC_URL, undefined)
  assert.equal(
    environment_settings('local').services.sync_url,
    `http://127.0.0.1:${new URL(sync.url).port}`
  )
  const frontend = plan.services.find(service => service.name === 'frontend')
  assert.deepEqual(frontend.args, [
    'run',
    'dev:frontend',
    '--',
    '--mode',
    'dev-local'
  ])
  assert.equal(frontend.env, undefined)
  assert.equal(new URL(frontend.url).hostname, '127.0.0.1')
  assert.ok(!result.stdout.includes('HALO_PASS_SECRET'))
})

it('starts existing service commands and stops only its children in reverse order', async () => {
  const { services, launched, stopped, options } = fixture()
  const cleanup = await start_local(services, options)
  assert.deepEqual(launched, [
    'sign-in',
    'sync',
    'halo',
    'proxy',
    'workers',
    'link',
    'gate',
    'frontend'
  ])
  assert.ok(services.every(service => service.state === 'running'))
  await cleanup()
  assert.deepEqual(stopped, [
    'frontend',
    'gate',
    'link',
    'workers',
    'proxy',
    'sync',
    'sign-in'
  ])
})

it('a slow halo does not hold the other services back', async () => {
  const { services, stopped, options } = fixture()
  const seen = []
  let halo_reads = 0
  const probe = options.probe
  options.probe = async service =>
    service.name === 'halo'
      ? { running: true, ready: ++halo_reads > 3 }
      : probe(service)
  options.pause = async () => {}
  const cleanup = await start_local(services, {
    ...options,
    changed: service => seen.push(`${service.name}:${service.state}`)
  })
  await cleanup()
  assert.ok(
    seen.indexOf('frontend:running') < seen.indexOf('halo:running'),
    seen.join(' ')
  )
  assert.deepEqual(stopped, [
    'frontend',
    'gate',
    'link',
    'workers',
    'proxy',
    'sync',
    'sign-in'
  ])
})

it('a later halo lets start return before it is ready, then reports it', async () => {
  const { services, options } = fixture()
  let halo_ready = false
  const probe = options.probe
  options.probe = async service =>
    service.name === 'halo'
      ? { running: true, ready: halo_ready }
      : probe(service)
  options.pause = () => new Promise(resolve => setTimeout(resolve, 1))
  setTimeout(() => (halo_ready = true), 50)
  const cleanup = await start_local(services, { ...options, later: ['halo'] })
  const halo = services.find(service => service.name === 'halo')
  assert.equal(halo.state, 'starting')
  assert.equal(
    services.find(service => service.name === 'frontend').state,
    'running'
  )
  await cleanup.later
  assert.equal(halo.state, 'running')
  await cleanup()
})

it('a halo building its template may take longer than the other services', async () => {
  const { services, options } = fixture()
  let clock = 0
  let halo_reads = 0
  const probe = options.probe
  options.probe = async service =>
    service.name === 'halo'
      ? { running: true, ready: ++halo_reads > 12 }
      : probe(service)
  options.pause = async () => {}
  options.now = () => (clock += 60_000)
  const cleanup = await start_local(services, options)
  await cleanup()
  assert.equal(services.find(one => one.name === 'halo').state, 'running')
})

it('never restarts or stops an already running service, and takes over the sync alone', async () => {
  const { services, launched, stopped, options } = fixture([
    'sign-in',
    'sync',
    'halo',
    'proxy',
    'workers',
    'link',
    'gate',
    'frontend'
  ])
  const taken = []
  const cleanup = await start_local(services, {
    ...options,
    take_over: async service => taken.push(service.name)
  })
  await cleanup()
  assert.deepEqual(taken, ['sync'])
  assert.deepEqual(launched, ['sync'])
  assert.deepEqual(stopped, ['sync'])
  assert.ok(
    services.filter(service => service.name !== 'sync').every(one => one.reused)
  )
})

it('waits for an existing halo to finish becoming ready without starting another', async () => {
  const { services, launched, options } = fixture([
    'sign-in',
    'sync',
    'proxy',
    'workers',
    'link',
    'gate',
    'frontend'
  ])
  let halo_reads = 0
  const original = options.probe
  options.probe = async service =>
    service.name === 'halo'
      ? { running: true, ready: ++halo_reads > 2 }
      : original(service)
  options.pause = async () => {}
  options.take_over = async service => {
    service.state = 'starting'
  }
  const cleanup = await start_local(services, options)
  await cleanup()
  assert.deepEqual(
    launched.filter(name => name !== 'sync'),
    []
  )
  assert.equal(halo_reads, 3)
})

it('an occupied port fails before any processes are started', async () => {
  const { services, launched, stopped, options } = fixture()
  options.probe = async service => {
    if (service.name === 'frontend') throw new Error('another gate')
    return { running: false, ready: false }
  }
  await assert.rejects(start_local(services, options), /another gate/)
  assert.deepEqual(launched, [])
  assert.deepEqual(stopped, [])
})

it('startup failure cleans up earlier children and leaves reused services alone', async () => {
  const { services, launched, stopped, options } = fixture(['halo'])
  const original = options.launch
  options.launch = async service => {
    if (service.name === 'gate') throw new Error('gate cannot start')
    return original(service)
  }
  await assert.rejects(start_local(services, options), /gate cannot start/)
  assert.deepEqual(launched, ['sign-in', 'sync', 'proxy', 'workers', 'link'])
  assert.deepEqual(stopped, ['link', 'workers', 'proxy', 'sync', 'sign-in'])
})

it('cancellation during startup cleans up only owned processes', async () => {
  const { services, stopped, options } = fixture(['halo'])
  const controller = new AbortController()
  const original = options.launch
  options.launch = async service => {
    const child = await original(service)
    controller.abort()
    return child
  }
  await assert.rejects(
    start_local(services, { ...options, signal: controller.signal }),
    { name: 'AbortError' }
  )
  assert.deepEqual(stopped, ['sign-in'])
})

it('a child that exits during startup cannot be reported as ready', async () => {
  const { services, stopped, options } = fixture(['halo'])
  const original = options.launch
  options.launch = async service => {
    const child = await original(service)
    service.error = `${service.name} exited`
    return child
  }
  await assert.rejects(start_local(services, options), /exited/)
  assert.deepEqual(stopped, ['sync', 'sign-in'])
})

it(
  'real cleanup stops the owned parent and its grandchild by process group',
  { timeout: 10_000 },
  async context => {
    const record = path.join(local_artifacts, `test-${random_uuid()}.json`)
    const service = {
      name: 'cleanup-test',
      command: process.execPath,
      args: [
        file_url_to_path(
          new URL('./fixtures/local-process.js', import.meta.url)
        ),
        record
      ],
      cwd: root
    }
    let cleanup
    try {
      cleanup = await start_local([service], {
        signal: context.signal,
        probe: async () => ({
          running: exists_sync(record),
          ready: exists_sync(record)
        })
      })
      const { parent, child } = JSON.parse(read_file_sync(record, 'utf8'))
      await cleanup()
      cleanup = null
      const gone = pid => {
        try {
          process.kill(pid, 0)
          return false
        } catch (error) {
          if (error.code === 'ESRCH') return true
          throw error
        }
      }
      const deadline = Date.now() + 2000
      while (!gone(child) && Date.now() < deadline) await delay(50)
      assert.equal(gone(parent), true)
      assert.equal(gone(child), true)
    } finally {
      await cleanup?.()
      await rm(record, { force: true })
    }
  }
)

it('the public entry rejects unknown flags without starting the stack', () => {
  const result = spawn_sync(process.execPath, [entry, '--unexpected'], {
    encoding: 'utf8'
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /usage:/)
})

it('readiness reads a real HTTP endpoint and distinguishes connection refusal', async () => {
  const server = create_server((request, response) => response.end('ok\n'))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/health`
  try {
    const { status, body, headers } = await local_request(url)
    assert.deepEqual({ status, body }, { status: 200, body: 'ok\n' })
    assert.equal(headers['content-length'], '3')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  assert.equal(await local_request(url), null)
})

it('frontend reuse checks the running Vite mode without restarting it', async context => {
  let mode = 'dev-local'
  const server = create_server((request, response) => {
    response.setHeader('X-Vite-Mode', mode)
    response.end('<script type="module" src="/@vite/client"></script>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  context.after(() => new Promise(resolve => server.close(resolve)))
  const service = {
    name: 'frontend',
    url: `http://127.0.0.1:${server.address().port}`
  }
  assert.deepEqual(await probe_local(service), { running: true, ready: true })
  mode = 'development'
  await assert.rejects(probe_local(service), /another gate/)
})

it('a process group already gone is not an error, on Linux or macOS', () => {
  const fails = code => () => {
    throw Object.assign(new Error(code), { code })
  }
  const sent = []
  signal_group(42, 'SIGTERM', (pid, signal) => sent.push([pid, signal]))
  assert.deepEqual(sent, [[-42, 'SIGTERM']])
  signal_group(42, 'SIGTERM', fails('ESRCH'))
  signal_group(42, 'SIGTERM', fails('EPERM'))
  assert.throws(() => signal_group(42, 'SIGTERM', fails('EINVAL')), /EINVAL/)
})

it('a halo on another runtime or with old actor code is not reused', async context => {
  let health = { runtime: 'firecracker', seed: { built: true } }
  const server = create_server((request, response) =>
    response.end(JSON.stringify(health))
  )
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  context.after(() => new Promise(resolve => server.close(resolve)))
  const service = {
    name: 'halo',
    url: `http://127.0.0.1:${server.address().port}/v1/health`
  }
  const runtime = process.env.RUNTIME
  const halo_runtime = process.env.HALO_RUNTIME
  delete process.env.RUNTIME
  delete process.env.HALO_RUNTIME
  context.after(() => {
    if (runtime !== undefined) process.env.RUNTIME = runtime
    if (halo_runtime !== undefined) process.env.HALO_RUNTIME = halo_runtime
  })
  assert.deepEqual(await probe_local(service), { running: false, ready: false })
  health = { seed: { built: true } }
  assert.deepEqual(await probe_local(service), { running: false, ready: false })
  health = { runtime: 'box', seed: { built: true, code: 'old' } }
  assert.deepEqual(await probe_local(service), { running: false, ready: false })
  health = { runtime: 'box', seed: { built: true, code: actor_code() } }
  assert.deepEqual(await probe_local(service), { running: true, ready: true })
})

it('lc3: REALNESS_HOST_REFRESH=off never reaches DNS or certificates', async () => {
  const notes = []
  assert.equal(
    await refresh_host_name(note => notes.push(note), {
      REALNESS_HOST_REFRESH: 'off'
    }),
    null
  )
  assert.deepEqual(notes, [])
})

it('lc3: the host name follows a changed address, and retries a failed refresh', async () => {
  let address = '192.168.1.25'
  const refreshed = []
  let answer = null
  const follower = follow_host_name({
    address: () => address,
    refresh: async () => {
      refreshed.push(address)
      return answer
    },
    env: { REALNESS_HOST_REFRESH: 'off' }
  })
  assert.equal(await follower.check(), false)
  address = '192.168.1.46'
  assert.equal(await follower.check(), false)
  answer = { address }
  assert.equal(await follower.check(), true)
  assert.equal(await follower.check(), false)
  assert.deepEqual(refreshed, ['192.168.1.46', '192.168.1.46'])
})

it('lc3: no address, no refresh', async () => {
  let calls = 0
  const follower = follow_host_name({
    address: () => {
      throw new Error('no LAN address')
    },
    refresh: async () => ++calls,
    env: { REALNESS_HOST_REFRESH: 'off' }
  })
  assert.equal(await follower.check(), false)
  assert.equal(calls, 0)
})

const KEEP_ALIVE = 'setInterval(() => {}, 1000)'
const ORPHAN = [
  "const { spawn } = require('node:child_process')",
  `const c = spawn(process.execPath, ['-e', '${KEEP_ALIVE}'], { detached: true, stdio: 'ignore' })`,
  'c.unref()',
  'console.log(c.pid)'
].join('; ')

/** A long-running process in its own group, as a service is launched. */
const group = async (t, orphaned = false) => {
  if (orphaned)
    return Number(
      spawn_sync(process.execPath, ['-e', ORPHAN], {
        encoding: 'utf8'
      }).stdout.trim()
    )
  const child = spawn(process.execPath, ['-e', KEEP_ALIVE], {
    detached: true,
    stdio: 'ignore'
  })
  t.after(() =>
    signal_group(child.pid, 'SIGKILL', (pid, signal) =>
      process.kill(pid, signal)
    )
  )
  return child.pid
}

const pid_file = t => {
  const file = path.join(local_artifacts, `spec-stack-${random_uuid()}.pids`)
  t.after(() => rm(file, { force: true }))
  return file
}

const alive = pid => {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

it('sweep_leftovers stops a group a dead run left behind', async t => {
  const pid = await group(t, true)
  assert.ok(alive(pid))
  const file = pid_file(t)
  await write_file(file, `${pid}\t${process.execPath} -e setInterval\n`)
  const stopped = await sweep_leftovers({ file })
  assert.deepEqual(stopped, [pid])
  assert.equal(alive(pid), false)
  assert.equal(await read_file(file, 'utf8'), '')
})

it('sweep_leftovers leaves a stack another terminal still runs', async t => {
  const pid = await group(t)
  const file = pid_file(t)
  await write_file(file, `${pid}\t${process.execPath} -e setInterval\n`)
  assert.deepEqual(await sweep_leftovers({ file }), [])
  assert.ok(alive(pid))
  assert.match(await read_file(file, 'utf8'), new RegExp(`^${pid}`))
})

it('the run takes over a sync another program started, so Ctrl-C owns it', async t => {
  const { services, launched, stopped, options } = fixture(['sync', 'frontend'])
  const taken = []
  const ready = new Set(['sync', 'frontend'])
  const cleanup = await start_local(services, {
    ...options,
    probe: async service => ({
      running: ready.has(service.name),
      ready: ready.has(service.name)
    }),
    launch: async service => {
      launched.push(service.name)
      ready.add(service.name)
      return { pid: 500 + launched.length }
    },
    take_over: async service => {
      taken.push(service.name)
      ready.delete(service.name)
    }
  })
  assert.deepEqual(taken, ['sync'])
  assert.ok(launched.includes('sync'))
  assert.ok(!launched.includes('frontend'))
  await cleanup()
  assert.ok(stopped.includes('sync'))
  assert.ok(!stopped.includes('frontend'))
})

it('port_listeners reads an empty port as no listener', () => {
  const none = () => {
    throw Object.assign(new Error('Command failed: lsof'), { status: 1 })
  }
  assert.equal(port_listeners('http://127.0.0.1:8787', none), '')
  const broken = () => {
    throw Object.assign(new Error('lsof missing'), { status: 127 })
  }
  assert.throws(
    () => port_listeners('http://127.0.0.1:8787', broken),
    /lsof missing/
  )
})

const WATCHED_SERVER = [
  "const { spawn } = require('node:child_process')",
  "const parent = spawn(process.execPath, ['-e', \"const c = require('node:child_process').spawn(process.execPath, ['-e', 'require(\\\"node:http\\\").createServer().listen(0, function () { console.log(this.address().port) })'], { stdio: ['ignore', 'inherit', 'ignore'] }); setInterval(() => {}, 1000)\"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })",
  "parent.stdout.once('data', port => { console.log(parent.pid + ' ' + String(port).trim()); process.exit(0) })"
].join('; ')

it('stop_holder stops a watched server whose child holds the port', async t => {
  const [parent, port] = spawn_sync(process.execPath, ['-e', WATCHED_SERVER], {
    encoding: 'utf8'
  })
    .stdout.trim()
    .split(' ')
    .map(Number)
  t.after(() =>
    signal_group(parent, 'SIGKILL', (one, signal) => process.kill(one, signal))
  )
  const url = `http://127.0.0.1:${port}`
  assert.notEqual(port_listeners(url), '')
  await stop_holder({ name: 'sync', url }, () => delay(50))
  assert.equal(port_listeners(url), '')
  await delay(100)
  assert.ok(!alive(parent))
})

const STALE_WRAPPER = [
  "const { spawn } = require('node:child_process')",
  "const c = spawn('bash', ['-c', 'exec -a \"npm run start:spec-guard:watch\" sleep 30'], { detached: true, stdio: 'ignore' })",
  'c.unref()',
  'console.log(c.pid)'
].join('; ')

it('a dry run stops nothing, not even a stale watch wrapper', async t => {
  const pid = Number(
    spawn_sync(process.execPath, ['-e', STALE_WRAPPER], {
      encoding: 'utf8'
    }).stdout.trim()
  )
  t.after(() =>
    signal_group(pid, 'SIGKILL', (one, signal) => process.kill(one, signal))
  )
  await delay(100)
  assert.ok(alive(pid))
  const result = spawn_sync(process.execPath, [entry, '--dry-run'], {
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotThrow(() => JSON.parse(result.stdout))
  assert.ok(alive(pid))
})
