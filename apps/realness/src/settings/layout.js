import { resolve, join } from 'node:path'

export const project_root = resolve(import.meta.dirname, '../..')

/** Source domains change here when their files move; entry and platform paths stay stable. */
export const source_folders = {
  can: 'src/can',
  files: 'src/files',
  harness: 'src/harness',
  sign_on: 'src/sign-on',
  sign_in: 'src/sign-in',
  command: 'src/command',
  control: 'src/control',
  publish: 'src/publish',
  halo: 'src/halo',
  sync: 'src/sync',
  proxy: 'src/proxy',
  telemetry: 'src/telemetry',
  gate: 'src/gate',
  app: 'src/app',
  scouts: 'src/scouts',
  link: 'src/link',
  dashboard: 'src/dashboard'
}

/** Absolute paths for checkout tools; runtime modules never need a harness root. */
/**
 * Every source folder under `root`, by the name used in `source_folders`.
 * @param {string} [root]
 * `frontend` is the web app's build root, which is the app root.
 * @returns {{ root: string, frontend: string, themes: string, renderer: string, static_preset: string } & { [folder: string]: string }}
 */
export const product_paths = (root = project_root) => {
  /** @type {Record<string, string>} */
  const folders = {}
  for (const [name, folder] of Object.entries(source_folders))
    folders[name] = join(root, folder)
  return {
    root,
    frontend: root,
    themes: join(root, 'themes'),
    renderer: join(root, 'tools/publish/renderer'),
    static_preset: resolve(root, '../../.pi/examples/static'),
    ...folders
  }
}

const shared_folders = () => [
  'lib',
  'src/settings',
  source_folders.can,
  source_folders.files,
  source_folders.harness,
  source_folders.dashboard,
  source_folders.sign_in,
  `${source_folders.sign_on}/node`
]

export const actor_folders = () => [
  ...shared_folders(),
  'themes',
  source_folders.command,
  source_folders.sync,
  source_folders.proxy,
  'tools/cli/bin',
  source_folders.control,
  source_folders.scouts,
  source_folders.link,
  'tools/control',
  'tools/ops'
]

/** A box's installed packages, each with the lock file that names them. */
export const halo_packages = [
  ['.pi/runtime', '.pi/runtime/package-lock.json'],
  ['.pi/node_modules', '.pi/package-lock.json'],
  ['.pi/agent/npm/node_modules', '.pi/agent/npm/package-lock.json']
]

export const halo_files = [
  'package.json',
  'lib/actor-states.js',
  'lib/at-most.js',
  'lib/check.sh',
  'lib/code-stamp.js',
  'lib/http.js',
  'lib/items.js',
  'lib/microdata.js',
  'lib/plan-story.js',
  'lib/path-parts.js',
  'lib/units.js',
  'lib/lines.js',
  'lib/loop-states.js',
  'lib/machine.js',
  'lib/oklch.js',
  'lib/output.js',
  'lib/output.sh',
  'lib/build-tree.sh',
  'lib/carried-itemid.js',
  'lib/release.js',
  'lib/voice.js',
  'lib/websocket.js',
  'tools/control/webspace.config.js'
]

/** A pushed halo carries the same actor dependencies as a locally built template. */
export const halo_folders = () => {
  const folders = [
    ...actor_folders().filter(
      folder => !['lib', 'tools/control'].includes(folder)
    ),
    source_folders.halo,
    source_folders.sync,
    source_folders.proxy,
    'server/halo',
    'server/sync',
    'server/proxy',
    'server/scripts',
    'tools/control/scripts',
    'tools/control/escape-probe'
  ]
  return folders.filter(
    folder =>
      !folders.some(
        parent => parent !== folder && folder.startsWith(`${parent}/`)
      )
  )
}

/** Standard-library services include only their dependency domains and stable entry points. */
export const service_folders = service => {
  if (!['sync', 'proxy', 'gate'].includes(service))
    throw Error(`unknown service: ${service}`)
  return [
    ...shared_folders(),
    source_folders.sync,
    `server/${service}/bin`,
    ...(service === 'sync'
      ? []
      : [source_folders.proxy, source_folders.telemetry]),
    ...(service === 'sync' ? [] : [source_folders.gate])
  ]
}
