/**
 * Lima, as an object with the methods a local halo needs.
 *
 * Every guest call passes --workdir: `limactl shell` mirrors the Mac's cwd into
 * the guest, so a deep path fails with `cd: No such file or directory` before
 * the command runs.
 */
import {
  mkdir,
  readFile as read_file,
  writeFile as write_file
} from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { basename, join } from 'node:path'
import { run, attempt, stream } from './exec.js'
import { ROOT } from './paths.js'
import { out_root, sync_dir } from '#root/src/settings/output.js'

/**
 * The VM template names its halo folders as {{project}}, {{out}},
 * {{sync}} (where local sync keeps files), {{vault}}, {{orgs}}, and {{pi}}, so no
 * checkout path is written into the repository. Each must be filled.
 */
/** The harness vault beside this checkout: the main copy of the owner's notes. */
const VAULT = join(ROOT, '..', '..', 'vault')
/** The org folders beside the vault; a box mounts them at `/realness/orgs`. */
const ORGS = join(ROOT, '..', '..', 'orgs')
/** The Mac's pi folder; in dev, the owner's box runs its skills and tools live. */
const PI = join(ROOT, '..', '..', '.pi')

export const render_vm_config = (
  template,
  {
    project = ROOT,
    out = out_root(),
    sync = sync_dir(),
    vault = VAULT,
    orgs = ORGS,
    pi = PI
  } = {}
) => {
  const values = { project, out, sync, vault, orgs, pi }
  for (const [name, value] of Object.entries(values))
    if (typeof value !== 'string' || !value.startsWith('/'))
      throw new Error(`lima: ${name} folder must be an absolute path: ${value}`)

  return template.replace(/["']?\{\{(\w+)\}\}["']?/g, (token, name) => {
    if (!Object.hasOwn(values, name))
      throw new Error(`lima: unknown placeholder ${token}`)
    return JSON.stringify(values[name])
  })
}

/**
 * Write the filled config beside the generated files; Lima reads it once, at
 * creation.
 * @param {string} template_path
 * @param {object} [options]
 * @param {string} [options.project] defaults to the checkout root
 * @param {string} [options.out]
 * @param {string} [options.sync] defaults to sync_dir()
 */
const write_vm_config = async (
  template_path,
  { project = ROOT, out = out_root(), sync = sync_dir() } = {}
) => {
  const filled = render_vm_config(await read_file(template_path, 'utf8'), {
    project,
    out,
    sync
  })
  const folder = join(out, 'lima')
  await mkdir(folder, { recursive: true })
  const path = join(folder, basename(template_path))
  await write_file(path, filled)
  return path
}

/**
 * A VM keeps the folders it was created with. When the sync folder moves (a
 * store rename), the guest's /sync-data mount still points at the old one, so
 * the halo's records never reach the sync it reads. Returns the `limactl edit
 * --set` expression that moves it, or '' when the mount is current.
 * @param {string} vm
 * @returns {Promise<string>}
 */
export const sync_mount_moved = async (
  vm,
  { sync = sync_dir(), look = attempt } = {}
) => {
  const listed = await look('limactl', ['list', vm, '--json'])
  if (!listed.ok) return ''
  let info
  try {
    info = JSON.parse(listed.out)
  } catch {
    return ''
  }
  const mounts = info?.config?.mounts ?? []
  const at = mounts.findIndex(mount => mount.mountPoint === '/sync-data')
  if (at < 0 || mounts[at].location === sync) return ''
  return `.mounts[${at}].location = ${JSON.stringify(sync)}`
}

export const limaTarget = config => {
  /**
   * @param {string} [command]
   * @param {{ user?: string | null }} [options]
   */
  const shellArgs = (command, { user = null } = {}) => {
    const args = ['shell', `--workdir=${config.workdir}`, config.vm]
    if (!command) return args
    if (user === 'root') args.push('--', 'sudo', 'sh', '-c', command)
    else args.push('--', 'bash', '-c', command)
    return args
  }

  return {
    config,

    /** Start the VM if it is not running. Idempotent. */
    async start(yamlPath) {
      const status = await attempt('limactl', [
        'list',
        '--format',
        '{{.Status}}',
        config.vm
      ])
      const state = status.out.trim()
      if (!state) {
        await run('limactl', [
          'start',
          `--name=${config.vm}`,
          await write_vm_config(yamlPath)
        ])
        return 'created'
      }
      const moved = await sync_mount_moved(config.vm)
      if (moved) {
        if (state === 'Running') await run('limactl', ['stop', config.vm])
        await run('limactl', ['edit', config.vm, '--set', moved])
        await run('limactl', ['start', config.vm])
        return 'started'
      }
      if (state === 'Running') return 'already running'
      await run('limactl', ['start', config.vm])
      return 'started'
    },

    /** Stop the VM, keeping its disks. */
    stop() {
      return run('limactl', ['stop', config.vm])
    },

    /** Run a shell string in the guest and return its output. */
    run(command, options = {}) {
      return run(
        'limactl',
        shellArgs(command, options),
        options.timeout ? { timeout: options.timeout } : {}
      )
    },

    /** Run a shell string in the guest, output going to this terminal. */
    stream(command, options = {}) {
      return stream('limactl', shellArgs(command, options))
    },

    /**
     * Run a script in the guest, by its path under the project root. /mnt/fc is
     * this project as the guest sees it, so the guest runs exactly the file the
     * Mac just wrote.
     */
    streamScript(path, { user = null } = {}) {
      return stream(
        'limactl',
        shellArgs(`bash ${config.workdir}/${path}`, { user })
      )
    },

    /**
     * lc1: write a secret as a root-only file in the guest. The value goes
     * over stdin, never in a command line or a shared folder.
     * @param {string} path
     * @param {string} value
     * @returns {Promise<void>}
     */
    install(path, value) {
      return new Promise((done, fail) => {
        const child = spawn(
          'limactl',
          shellArgs(
            `umask 077 && mkdir -p "$(dirname '${path}')" && cat > '${path}'`,
            { user: 'root' }
          ),
          { stdio: ['pipe', 'ignore', 'pipe'] }
        )
        /** @type {string} */
        let error = ''
        child.stderr.on('data', chunk => (error += chunk))
        child.on('error', fail)
        child.on('close', code =>
          code === 0
            ? done()
            : fail(new Error(`install ${path}: ${error.trim()}`))
        )
        child.stdin.end(value)
      })
    },

    /** A command's output, or "" if it failed. For checks. */
    async out(command, options = {}) {
      const result = await attempt('limactl', shellArgs(command, options))
      return result.ok ? result.out.trim() : ''
    }
  }
}
