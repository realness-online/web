/**
 * s1: a note saved on disk reaches the open page and the graph.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  vault_path,
  watch_orgs_disk,
  watch_vault_disk
} from '#root/src/sync/vault-watch.js'
import { out_path } from '#root/lib/output.js'

const OWNER = '+15555550100'

const make = async () => {
  const root = out_path(
    `vault-watch-${Date.now()}-${Math.random().toString(36).slice(2)}/`
  )
  const vault = join(root, 'vault')
  await mkdir(join(vault, 'Projects'), { recursive: true })
  return { root, vault }
}

const heard = (events, ms = 2000) =>
  new Promise(done => {
    const began = Date.now()
    const look = setInterval(() => {
      if (events.length || Date.now() - began > ms) {
        clearInterval(look)
        done(events.slice())
      }
    }, 20)
  })

/** The watcher hears a probe note, so it is listening; then the list clears. */
const armed = async (probe, heard_list) => {
  while (!heard_list.length) {
    await writeFile(probe, '# Armed\n')
    await heard(heard_list, 1000)
  }
  await new Promise(done => setTimeout(done, 500))
  heard_list.length = 0
}

it('a note saved on disk is announced within two seconds', async () => {
  const { root, vault } = await make()
  const events = []
  const notes = []
  const watcher = watch_vault_disk({
    dir: vault,
    owner: OWNER,
    events: { send: path => events.push(path) },
    on_note: key => notes.push(key)
  })
  try {
    await armed(join(vault, 'armed.md'), events)
    notes.length = 0
    await writeFile(join(vault, 'Projects/realness-hosting.md'), '# Hosting\n')
    const paths = await heard(events)
    assert.deepEqual(paths, [vault_path(OWNER, 'Projects/realness-hosting.md')])
    assert.deepEqual(notes, [
      `people/${OWNER}/vault/Projects/realness-hosting.md`
    ])
  } finally {
    watcher.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('a deleted note is announced', async () => {
  const { root, vault } = await make()
  await mkdir(join(vault, 'Projects/realness-scouts'), { recursive: true })
  const events = []
  const watcher = watch_vault_disk({
    dir: vault,
    owner: OWNER,
    events: { send: path => events.push(path) }
  })
  try {
    const path = 'Projects/realness-scouts/index.md'
    const file = join(vault, path)
    await armed(join(vault, 'armed.md'), events)
    await writeFile(file, '# Scouts\n')
    await heard(events, 15000)
    events.length = 0
    await rm(file)
    assert.deepEqual(await heard(events, 15000), [vault_path(OWNER, path)])
  } finally {
    watcher.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('an org plan moved to archive asks the graph to rebuild', async () => {
  const { root } = await make()
  const orgs = join(root, 'orgs', '+realness')
  const projects = join(orgs, 'Projects')
  const archive = join(orgs, 'Archive', 'Projects')
  await mkdir(projects, { recursive: true })
  await mkdir(archive, { recursive: true })
  const notes = []
  let watcher = watch_orgs_disk({
    dir: join(root, 'orgs'),
    on_note: key => notes.push(key)
  })
  try {
    const plan_path = join(projects, 'sync-service.md')
    await armed(join(projects, 'armed.md'), notes)
    await writeFile(plan_path, '# Sync Service\n')
    await heard(notes, 3000)
    notes.length = 0
    watcher.close()
    watcher = watch_orgs_disk({
      dir: join(root, 'orgs'),
      on_note: key => notes.push(key)
    })
    await armed(join(projects, 'armed.md'), notes)
    await rename(plan_path, join(archive, 'sync-service.md'))
    await heard(notes, 3000)
    assert.ok(notes.includes('orgs/+realness/Archive/Projects/sync-service.md'))
  } finally {
    watcher.close()
    await rm(root, { recursive: true, force: true })
  }
})
