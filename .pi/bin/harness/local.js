#!/usr/bin/env node
import { spawn, spawnSync as spawn_sync } from 'node:child_process'
import { product_import } from '../lib/product.js'

const { local_plan, start_local, refresh_host_name, follow_host_name, sweep_leftovers } =
  await product_import('local/stack')

/** Draw the watch screen until it quits or the run is stopped. */
const watch_screen = (cwd, signal) =>
  new Promise(resolve => {
    const child = spawn('npm', ['run', '--silent', 'realness', '--', 'watch'], { cwd, stdio: 'inherit' })
    const stop = () => child.kill('SIGTERM')
    signal.addEventListener('abort', stop, { once: true })
    child.on('close', () => {
      signal.removeEventListener('abort', stop)
      resolve()
    })
  })

/** Stop the halo and its Lima VM. */
const halo_down = halo => {
  const result = spawn_sync('npm', ['run', '--silent', 'realness', '--', 'local', 'halo', 'down', '--vm'], {
    cwd: halo.cwd,
    stdio: 'inherit'
  })
  if (result.status !== 0) process.stderr.write('local halo did not stop cleanly; check it by hand\n')
}

/** Stop the halo only when this run started it. */
const stop_started_halo = services => {
  const halo = services.find(service => service.name === 'halo')
  if (halo?.pid && !halo.reused) halo_down(halo)
}

/** @param {string[]} command */
const pids_of = command =>
  spawn_sync(command[0], command.slice(1), { encoding: 'utf8' })
    .stdout.split('\n')
    .map(Number)
    .filter(pid => pid && pid !== process.pid)

/** @param {string} url */
const listeners = url => pids_of(['lsof', '-nP', `-iTCP:${new URL(url).port || 443}`, '-sTCP:LISTEN', '-t'])

/**
 * A `npm run start:x:watch` wrapper whose run is gone: orphaned, it keeps its
 * service up and restarts it whenever it dies. Only its own process group.
 */
const stale_wrappers = () =>
  spawn_sync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8' })
    .stdout.trim()
    .split('\n')
    .map(row => row.trim().split(/\s+/))
    .filter(
      ([pid, ppid, pgid, ...words]) =>
        ppid === '1' &&
        pgid === pid &&
        words.join(' ').startsWith('npm run start:') &&
        words.some(word => word.endsWith(':watch'))
    )
    .map(([pid]) => Number(pid))

/** @param {number[]} pids @param {NodeJS.Signals} signal */
const signal_all = (pids, signal) => {
  for (const pid of pids) {
    process.kill(pid, signal)
    process.stdout.write(`${signal} ${pid}\n`)
  }
}

/** @param {number[]} pids */
const wait_gone = async pids => {
  for (let tries = 0; tries < 50 && pids.some(pid => spawn_sync('kill', ['-0', String(pid)]).status === 0); tries++)
    await new Promise(resolve => setTimeout(resolve, 200))
}

/** Stop every local stack service, whichever run started it. */
const stop_all = async services => {
  const runs = pids_of(['pgrep', '-f', 'harness/local.js'])
  signal_all(runs, 'SIGINT')
  await wait_gone(runs)
  const halo = services.find(service => service.name === 'halo')
  if (listeners(halo.url).length) halo_down(halo)
  const rest = [
    ...services.filter(service => service.url && service !== halo).flatMap(service => listeners(service.url)),
    ...pids_of(['pgrep', '-f', 'watch-workers.js'])
  ]
  const wrappers = stale_wrappers()
  signal_all([...rest, ...wrappers], 'SIGTERM')
  await wait_gone([...rest, ...wrappers])
  await sweep_leftovers({ orphans_only: false })
}

const args = process.argv.slice(2)
if (args.length > 1 || (args.length && !['--dry-run', '--help', '--stop'].includes(args[0])))
  throw new Error('usage: npm run local -- [--dry-run|--help|--stop]')
if (args[0] === '--help') {
  process.stdout.write(
    'npm run local starts the local sync, halo, worker watchers, gate, and frontend.\nCtrl-C, a closed window, or --stop stops its local child processes and, when it started it, the halo and the Lima VM.\nA halo it reused stays up.\nnpm run local -- --stop stops every local service and the halo, whichever run started them.\nnpm start still starts Pi; npm start -- --local starts both and stops the stack when Pi exits.\n'
  )
} else if (args[0] === '--stop') {
  await stop_all(local_plan().services)
} else if (args[0] === '--dry-run') {
  process.stdout.write(
    `${JSON.stringify(local_plan(), (name, value) => (name === 'OPENROUTER_API_KEY' ? 'set' : value), 2)}\n`
  )
} else {
  await refresh_host_name()
  const left = await sweep_leftovers()
  const wrappers = stale_wrappers()
  signal_all(wrappers, 'SIGTERM')
  const gone = [...left, ...wrappers]
  if (gone.length) process.stdout.write(`stopped a dead run's ${gone.join(', ')}\n`)
  const plan = local_plan()
  const controller = new AbortController()
  const abort = () => controller.abort()
  follow_host_name({ signal: controller.signal })
  process.on('SIGINT', abort)
  process.on('SIGTERM', abort)
  process.on('SIGHUP', abort)
  let cleanup
  let watching = false
  let late_error
  try {
    cleanup = await start_local(plan.services, {
      signal: controller.signal,
      later: ['halo'],
      changed: service => {
        if (!watching)
          process.stdout.write(`${service.name}: ${service.state}${service.reused ? ' (already running)' : ''}\n`)
      }
    })
    cleanup.later.catch(error => {
      late_error = error
      abort()
    })
    process.stdout.write(`${plan.url}\n`)
    watching = true
    await watch_screen(plan.services[0].cwd, controller.signal)
    if (late_error) throw late_error
  } catch (error) {
    if (error.name !== 'AbortError') {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
    }
  } finally {
    stop_started_halo(plan.services)
    await cleanup?.()
    await sweep_leftovers({ orphans_only: false })
    process.off('SIGINT', abort)
    process.off('SIGTERM', abort)
    process.off('SIGHUP', abort)
  }
}
