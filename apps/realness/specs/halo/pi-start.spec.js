import { it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync as spawn_sync } from 'node:child_process'
import {
  mkdirSync as mkdir_sync,
  mkdtempSync as mkdtemp_sync,
  writeFileSync as write_file_sync,
  existsSync as exists_sync,
  readFileSync as read_file_sync,
  rmSync as rm_sync
} from 'node:fs'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { join } from 'node:path'
import { gzipSync as gzip_sync } from 'node:zlib'
import { pi_start_argv } from '../../src/halo/pi-start.js'

const scratch = file_url_to_path(
  new URL('../../../../artifacts/realness/pi-start-tests/', import.meta.url)
)

const launch = (t, running, exit_code = 0, starts_on = 1) => {
  mkdir_sync(scratch, { recursive: true })
  const directory = mkdtemp_sync(join(scratch, 'launch-'))
  t.after(() => rm_sync(directory, { recursive: true, force: true }))
  const executable = (name, body) => {
    const path = join(directory, name)
    write_file_sync(path, `#!/bin/sh\n${body}\n`, { mode: 0o700 })
    return path
  }
  const initializer = executable(
    'init',
    `test "$1" = start-pi || exit 99\necho x >> "${directory}/starts"\nexit ${exit_code}`
  )
  executable(
    'pgrep',
    `test "$1 $2" = "-x pi" || exit 99\ntest ${running ? 1 : 0} = 1 && test "$(wc -l < "${directory}/starts")" -ge ${starts_on}`
  )
  executable('sleep', 'exit 0')
  const [command, ...args] = pi_start_argv(initializer)
  return spawn_sync(command, args, {
    encoding: 'utf8',
    env: {
      ...process.env,
      PI_START_ATTEMPTS: '30',
      PATH: `${directory}:/usr/bin:/bin`
    }
  })
}

it('terminal startup accepts a running Pi process', t => {
  assert.equal(launch(t, true).status, 0)
})

it('a successful initializer without Pi is a startup failure', t => {
  const result = launch(t, false)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Pi did not start in the terminal/)
})

it('terminal startup preserves initializer failure', t => {
  assert.equal(launch(t, true, 7).status, 7)
})

it('a start typed before the terminal is ready is typed again', t => {
  assert.equal(launch(t, true, 0, 2).status, 0)
})

const actor_init = file_url_to_path(
  new URL('../../server/halo/guest/realness-actor-init', import.meta.url)
)

/** Run `realness-actor-init start-pi` with `pgrep` answering `running` for those patterns. */
const start_pi = (
  t,
  running,
  {
    pty = '',
    seconds,
    read = false,
    directory = null,
    sessions = null,
    stdout = false,
    pi_exit = null
  } = {}
) => {
  mkdir_sync(scratch, { recursive: true })
  if (!directory) {
    directory = mkdtemp_sync(join(scratch, 'opener-'))
    t.after(() => rm_sync(directory, { recursive: true, force: true }))
  }
  rm_sync(join(directory, 'typed'), { force: true })
  const typed = join(directory, 'typed')
  const executable = (name, body) =>
    write_file_sync(join(directory, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o700
    })
  executable(
    'pgrep',
    `case "$*" in ${running.map(flag => `"${flag}"*`).join('|') || '__none__'}) exit 0;; esac\nexit 1`
  )
  executable('pty', `cat >> "${typed}"\n${pty}`)
  // The guest's coreutils `timeout`, from what every test host has.
  executable('timeout', `exec perl -e 'alarm shift; exec @ARGV or die' "$@"`)
  write_file_sync(join(directory, 'sock'), '')
  const result = spawn_sync('/bin/sh', [actor_init, 'start-pi'], {
    env: {
      ...process.env,
      PATH: `${directory}:/usr/bin:/bin`,
      REALNESS_PTY: join(directory, 'pty'),
      REALNESS_PTY_SOCK: join(directory, 'sock'),
      REALNESS_PI_TRIED: join(directory, 'tried'),
      REALNESS_PI_FAILED: join(directory, 'pi-failed'),
      ...(sessions && { REALNESS_SESSIONS: sessions }),
      ...(pi_exit && { REALNESS_PI_EXIT: pi_exit }),
      ...(seconds && { REALNESS_OPENER_SECONDS: String(seconds) })
    },
    encoding: 'utf8'
  })
  let typed_result
  try {
    const lines = read_file_sync(typed, 'utf8').trim().split('\n')
    typed_result = read
      ? Buffer.from(JSON.parse(lines[0]).data_b64, 'base64').toString()
      : lines.length
  } catch {
    typed_result = 0
  }
  return stdout ? { typed: typed_result, out: result.stdout } : typed_result
}

it('types the opener once when no Pi is starting', t => {
  assert.equal(start_pi(t, []), 1)
})

const session_file = (sessions, name, cwd) => {
  const path = join(sessions, name)
  write_file_sync(
    path,
    gzip_sync(
      `<article itemscope itemtype="/sessions/session"><span itemprop="cwd">${cwd}</span></article>`
    )
  )
  return path
}

it('b1: the opener resumes the newest session of this box', t => {
  mkdir_sync(scratch, { recursive: true })
  const directory = mkdtemp_sync(join(scratch, 'b1-'))
  t.after(() => rm_sync(directory, { recursive: true, force: true }))
  const sessions = join(directory, 'Sessions')
  mkdir_sync(sessions, { recursive: true })
  const box_session = session_file(
    sessions,
    '2026-12-03T22-40-00-000Z_r-box.html.gz',
    '/realness'
  )
  assert.equal(
    start_pi(t, [], { directory, sessions, read: true }),
    `realness --session ${box_session}\r`
  )
})

it('b1: a Mac session is left alone; the box starts a fresh one', t => {
  mkdir_sync(scratch, { recursive: true })
  const directory = mkdtemp_sync(join(scratch, 'b1-mac-'))
  t.after(() => rm_sync(directory, { recursive: true, force: true }))
  const sessions = join(directory, 'Sessions')
  mkdir_sync(sessions, { recursive: true })
  session_file(
    sessions,
    '2026-12-03T22-40-00-000Z_r-mac.html.gz',
    '/Users/person/Desktop/Realness'
  )
  assert.equal(
    start_pi(t, [], { directory, sessions, read: true }),
    'realness\r'
  )
})

it('b8: a failed session stays whole and the next opener skips it', t => {
  const directory = mkdtemp_sync(join(scratch, 'b8-'))
  t.after(() => rm_sync(directory, { recursive: true, force: true }))
  const sessions = join(directory, 'Sessions')
  mkdir_sync(sessions, { recursive: true })
  const good = join(sessions, '2026-12-03T22-40-00-000Z_r-good.html.gz')
  write_file_sync(
    good,
    gzip_sync(
      '<article itemscope itemtype="/sessions/session"><span itemprop="cwd">/realness</span></article>'
    )
  )
  const bad = join(sessions, '2026-12-03T22-45-23-770Z_r-bad.html.gz')
  write_file_sync(
    bad,
    gzip_sync(
      '<article itemscope itemtype="/sessions/session"><span itemprop="cwd">/realness</span></article>'
    )
  )
  const exit_log = join(directory, 'pi-exit')
  const first = start_pi(t, [], {
    directory,
    sessions,
    stdout: true,
    read: true,
    pi_exit: exit_log
  })
  assert.equal(first.typed, `realness --session ${bad}\r`)
  assert.match(first.out, /pi-open: realness --session .*r-bad\.html\.gz/)
  write_file_sync(exit_log, 'TypeError: usage is undefined\n')
  const second = start_pi(t, [], {
    directory,
    sessions,
    stdout: true,
    read: true,
    pi_exit: exit_log
  })
  assert.equal(second.typed, 'realness\r')
  assert.match(second.out, /pi-failed: TypeError: usage is undefined/)
  assert.doesNotMatch(second.out, /pi-quarantine:/)
  assert.equal(exists_sync(bad), true)
  assert.equal(exists_sync(`${bad}.bad`), false)
  rm_sync(join(directory, 'tried'))
  const third = start_pi(t, [], {
    directory,
    sessions,
    stdout: true,
    read: true,
    pi_exit: exit_log
  })
  assert.equal(third.typed, `realness --session ${good}\r`)
  assert.match(third.out, /pi-open: realness --session .*r-good\.html\.gz/)
  assert.equal(exists_sync(bad), true)
})

it('a Pi that died on the newest session starts a fresh one', t => {
  mkdir_sync(scratch, { recursive: true })
  const directory = mkdtemp_sync(join(scratch, 'opener-'))
  t.after(() => rm_sync(directory, { recursive: true, force: true }))
  assert.equal(start_pi(t, [], { read: true, directory }), 'realness\r')
  assert.equal(start_pi(t, [], { read: true, directory }), 'realness\r')
})

it('a terminal client that never exits cannot hold start-pi past its bound', t => {
  const started = Date.now()
  assert.equal(start_pi(t, [], { pty: 'sleep 30', seconds: 1 }), 1)
  assert.ok(Date.now() - started < 5000, 'start-pi returned so it can retry')
})

it('types nothing while Pi is still starting as its launcher', t => {
  assert.equal(start_pi(t, ['-f']), 0)
  assert.equal(start_pi(t, ['-x pi']), 0)
})
