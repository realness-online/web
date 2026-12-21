import assert from 'node:assert/strict'
import { it } from 'node:test'
import { readFileSync as read_file_sync } from 'node:fs'
import { join } from 'node:path'
import { render_vm_config } from '../../src/control/lima.js'

const template = read_file_sync(
  join(import.meta.dirname, '../../server/lima/fc-local.yaml'),
  'utf8'
)

it('the Lima template names no checkout; every mount is filled from this one', () => {
  assert.doesNotMatch(template, /\/Users\/|\/home\//)
  const filled = render_vm_config(template, {
    project: '/Users/person x/realness/apps/realness',
    out: '/Users/person x/realness/artifacts/realness',
    sync: '/Users/person x/Realness-sync',
    vault: '/Users/person x/realness/vault',
    orgs: '/Users/person x/realness/orgs'
  })
  assert.match(
    filled,
    /- location: "\/Users\/person x\/realness\/apps\/realness"\n\s+mountPoint: \/mnt\/fc\n/
  )
  assert.match(
    filled,
    /- location: "\/Users\/person x\/realness\/artifacts\/realness"\n\s+mountPoint: \/artifacts\/realness\n/
  )
  assert.match(
    filled,
    /- location: "\/Users\/person x\/Realness-sync"\n\s+mountPoint: \/sync-data\n/
  )
  assert.match(
    filled,
    /- location: "\/Users\/person x\/realness\/vault"\n\s+mountPoint: \/host\/vault\n/
  )
  assert.match(
    filled,
    /- location: "\/Users\/person x\/realness\/orgs"\n\s+mountPoint: \/host\/orgs\n/
  )
  assert.doesNotMatch(filled, /\{\{|""/)
})

it('a relative folder or an unknown placeholder is refused', () => {
  assert.throws(
    () =>
      render_vm_config(template, { project: 'apps/realness', out: '/tmp/out' }),
    /absolute path/
  )
  assert.throws(
    () => render_vm_config('x: {{home}}', { project: '/p', out: '/o' }),
    /unknown placeholder \{\{home\}\}/
  )
})

it('the VM is sized for a box with its own Chrome', async () => {
  const { BOX_CPUS, BOX_MIB } = await import('../../src/halo/box.js')
  const CHROME_MIB = 1024
  const value = key =>
    Number(
      template.match(new RegExp(`^${key}: (\\d+)`, 'm'))?.[1] ??
        template.match(new RegExp(`^${key}: (\\d+)GiB`, 'm'))?.[1]
    )
  const mib = value('memory') * 1024
  assert.ok(mib >= BOX_MIB + CHROME_MIB + 1024, 'memory leaves the halo a GiB')
  assert.ok(value('cpus') >= BOX_CPUS + 2, 'cpus avoid a squeeze')
})

it('a sync mount that points at an old store is moved by a limactl --set', async () => {
  const { sync_mount_moved } = await import('../../src/control/lima.js')
  const moved = await sync_mount_moved('fc-local', {
    sync: '/Users/person/Library/Mobile Documents/realness-vault',
    look: async (command, args) => {
      assert.equal(command, 'limactl')
      assert.deepEqual(args, ['list', 'fc-local', '--json'])
      return {
        ok: true,
        out: JSON.stringify({
          config: {
            mounts: [
              { location: '/Users/person/checkout', mountPoint: '/mnt/fc' },
              { location: '/Users/person/old', mountPoint: '/sync-data' }
            ]
          }
        })
      }
    }
  })
  assert.equal(
    moved,
    '.mounts[1].location = "/Users/person/Library/Mobile Documents/realness-vault"'
  )
})

it('a sync mount already at the store needs no edit', async () => {
  const { sync_mount_moved } = await import('../../src/control/lima.js')
  const moved = await sync_mount_moved('fc-local', {
    sync: '/Users/person/realness-vault',
    look: async () => ({
      ok: true,
      out: JSON.stringify({
        config: {
          mounts: [
            {
              location: '/Users/person/realness-vault',
              mountPoint: '/sync-data'
            }
          ]
        }
      })
    })
  })
  assert.equal(moved, '')
})
