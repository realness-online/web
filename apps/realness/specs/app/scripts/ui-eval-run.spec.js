import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { artifacts_dir } from '#root/scripts/lib/artifacts.js'

const world = vi.hoisted(() => ({
  spawned: [],
  browsed: [],
  codes: [],
  path_answers: [],
  check_answer: 'true',
  judge_reply: '',
  patch_code: 0,
  server_exit: null
}))

vi.mock('node:child_process', async original => {
  const real = await original()
  const { EventEmitter: Emitter } = await import('node:events')
  const spawn = (command, args) => {
    world.spawned.push([command, ...args])
    const child = new Emitter()
    child.stdout = new Emitter()
    child.stderr = new Emitter()
    child.pid = 4242
    child.exitCode = null
    if (args[0] === 'dev') {
      child.exitCode = world.server_exit
      world.server = child
      return child
    }
    let out = ''
    let code = 0
    if (command === 'grep') out = world.codes.shift() ?? ''
    if (command.endsWith('.pi/bin/pi')) out = world.judge_reply
    if (command === 'patch') code = world.patch_code
    queueMicrotask(() => {
      child.stdout.emit('data', out)
      child.emit('close', code)
    })
    return child
  }
  const execFile = (command, args, options, callback) => {
    world.browsed.push(args.slice(2))
    const [verb, script = ''] = args.slice(2)
    let stdout = ''
    if (verb === 'snapshot')
      stdout = 'textbox "6-digit code" [ref=e1]\nbutton "Verify" [ref=e2]'
    if (verb === 'errors') stdout = world.errors ?? 'no errors'
    if (verb === 'eval' && script === 'location.pathname')
      stdout = world.path_answers.shift() ?? '/account'
    else if (verb === 'eval' && script.includes('small_targets'))
      stdout = JSON.stringify({
        overflow: false,
        broken: false,
        low_contrast: 1,
        small_targets: 2
      })
    else if (verb === 'eval' && script.includes('innerText.trim().length > 40'))
      stdout = world.check_answer
    callback(null, { stdout: `${stdout}\n`, stderr: '' })
  }
  return {
    ...real,
    default: { ...real.default, spawn, execFile },
    spawn,
    execFile
  }
})

vi.mock('#root/scripts/lib/headless.js', async original => ({
  ...(await original()),
  sleep: () => Promise.resolve()
}))

vi.mock('node:fs/promises', async original => {
  const real = await original()
  const cp = (source, target) => real.mkdir(target, { recursive: true })
  const symlink = () => Promise.resolve()
  return { ...real, default: { ...real.default, cp, symlink }, cp, symlink }
})

const { main, render, sign_in, tasks } =
  await import('#root/scripts/ui-eval.js')

const png = (file, width, shade) =>
  sharp({
    create: {
      width,
      height: 20,
      channels: 4,
      background: { r: shade, g: shade, b: shade, alpha: 1 }
    }
  })
    .png()
    .toFile(file)

const state = width => ({
  width,
  overflow: false,
  broken: false,
  low_contrast: 0,
  small_targets: 0,
  errors: 0
})

const row = (arm, shots, over = {}) => ({
  task: 'chat',
  arm,
  scope: { files: 1, lines: 2 },
  tells: {},
  check_ok: true,
  seconds: 3,
  note: '',
  reply: 'done',
  diff: 'diff --git a/x b/x\n+<p>x</p>\n',
  states: [state(1440), state(390)],
  shots,
  ...over
})

let root
beforeEach(() => {
  mkdirSync(artifacts_dir, { recursive: true })
  root = mkdtempSync(path.join(artifacts_dir, 'ui-eval-run-test-'))
  Object.assign(world, {
    spawned: [],
    browsed: [],
    codes: [],
    path_answers: [],
    check_answer: 'true',
    errors: undefined,
    patch_code: 0,
    server_exit: null,
    judge_reply:
      '{"ranking":["A","B"],"better_than_original":{"A":true,"B":false},"notes":{"A":"clear","B":"busy"}}'
  })
  vi.spyOn(process, 'kill').mockImplementation(() => {
    world.server.emit('exit', 0)
    return true
  })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const saved_run = async () => {
  const before = [path.join(root, 'b-1440.png'), path.join(root, 'b-390.png')]
  const same = [path.join(root, 's-1440.png'), path.join(root, 's-390.png')]
  const wide = [path.join(root, 'w-1440.png'), path.join(root, 'w-390.png')]
  await Promise.all([
    png(before[0], 40, 0),
    png(before[1], 20, 0),
    png(same[0], 40, 0),
    png(same[1], 20, 0),
    png(wide[0], 60, 0),
    png(wide[1], 20, 0)
  ])
  const saved = {
    stamp: 'now',
    model: 'm',
    befores: { chat: { shots: before, states: [state(1440), state(390)] } },
    rows: [
      row('none', same),
      row('user-experience', wide),
      row('current', before, { scope: { files: 0, lines: 0 } })
    ]
  }
  writeFileSync(path.join(root, 'run.json'), JSON.stringify(saved))
  return saved
}

const read_back = () =>
  JSON.parse(readFileSync(path.join(root, 'run.json'), 'utf8'))

describe('ui-eval main', () => {
  it('writes both report pages from a saved run', async () => {
    await saved_run()
    await main({ args: ['--report-only', root] })
    const index = readFileSync(path.join(root, 'index.html'), 'utf8')
    const compare = readFileSync(path.join(root, 'compare.html'), 'utf8')
    expect(index).toContain('<h2>chat</h2>')
    expect(compare).toContain('Current page, done by hand')
    expect(world.spawned).toEqual([])
  })

  it('judges a saved run three times and marks the unchanged arm', async () => {
    await saved_run()
    await main({ args: ['--judge-only', root] })
    const judged = read_back().rows
    const none = judged.find(r => r.arm === 'none')
    const ux = judged.find(r => r.arm === 'user-experience')
    expect(none.visible).toBe(false)
    expect(none.note).toContain('No visible change')
    expect(ux).toMatchObject({ visible: true, rank: 1 })
    expect(ux.ranks).toHaveLength(3)
    const judges = world.spawned.filter(([command]) =>
      command.endsWith('.pi/bin/pi')
    )
    expect(judges).toHaveLength(3)
    expect(existsSync(path.join(root, 'chat-judge-3-reply.txt'))).toBe(true)
    expect(readFileSync(path.join(root, 'chat-judge.md'), 'utf8')).toContain(
      '## Proposal A'
    )
  })

  it('stops when the judge gives no ranking', async () => {
    await saved_run()
    world.judge_reply = 'no json here'
    await expect(main({ args: ['--judge-only', root] })).rejects.toThrow(
      'judge gave no ranking for chat'
    )
  })

  it('replays a saved run: patch, render, judge, and report', async () => {
    await saved_run()
    world.patch_code = 1
    await main({ args: ['--replay', root] })
    const patches = world.spawned.filter(([command]) => command === 'patch')
    expect(patches).toHaveLength(3)
    expect(console.info).toHaveBeenCalledWith('patch failed chat none')
    const replayed = read_back().rows.find(r => r.arm === 'none')
    expect(replayed.shots[0]).toBe(path.join(root, 'chat-none-1440.png'))
    expect(replayed.states[0]).toMatchObject({ low_contrast: 1, errors: 0 })
    expect(existsSync(path.join(root, 'index.html'))).toBe(true)
  })
})

describe('ui-eval browser steps', () => {
  const job = (over = {}) => ({
    task: tasks[0],
    arm: { name: 'none' },
    dir: path.join(root, 'app'),
    out: path.join(root, 'shots'),
    ...over
  })

  it('signs on when the page sends it to sign-on, then measures each width', async () => {
    world.path_answers = ['/sign-on', '/account']
    world.codes = ['old 111111', 'new 222222']
    world.errors = 'TypeError: x\nTypeError: y'
    const { shots, states } = await render(job())
    expect(shots.map(shot => path.basename(shot))).toEqual([
      'chat-none-1440.png',
      'chat-none-390.png'
    ])
    expect(states[0]).toMatchObject({
      width: 1440,
      small_targets: 2,
      errors: 2
    })
    expect(world.browsed).toContainEqual(['type', '@e1', '222222'])
    expect(world.browsed).toContainEqual(['click', '@e2'])
    expect(process.kill).toHaveBeenCalledWith(-4242)
  })

  it('marks a page broken when its target is not on screen', async () => {
    world.check_answer = 'false'
    const { states } = await render(job({ task: tasks[1] }))
    expect(states[0]).toMatchObject({
      broken: true,
      reason: 'target not on screen'
    })
  })

  it('stops sign-in when no new code arrives', async () => {
    world.codes = ['same 111111', 'same 111111']
    await expect(sign_in(path.join(root, 'app'))).rejects.toThrow(
      'no new code in sign-in.log'
    )
    expect(process.kill).toHaveBeenCalled()
  })

  it('stops sign-in when it stays on the sign-on page', async () => {
    world.codes = ['old 111111', 'new 222222']
    world.path_answers = ['/sign-on']
    await expect(sign_in(path.join(root, 'app'))).rejects.toThrow(
      'still on /sign-on'
    )
  })

  it('stops when the dev server exits at boot', async () => {
    world.server_exit = 1
    await expect(render(job())).rejects.toThrow('dev server exited')
  })
})
