import assert from 'node:assert/strict'
import { randomUUID as random_uuid } from 'node:crypto'
import {
  mkdir,
  readFile as read_file,
  rm,
  writeFile as write_file
} from 'node:fs/promises'
import { join } from 'node:path'
import { it } from 'node:test'
import { item_html } from '#root/lib/items.js'
import {
  conflict_texts,
  conflicts_path,
  load_conflicts,
  read_conflicts,
  resolve_conflict,
  with_sizes
} from '#root/src/files/conflicts.js'
import { out_path } from '#root/lib/output.js'

const mac = async t => {
  const dir = out_path(`conflict-page-${random_uuid()}`)
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'harness')
  const state = join(root, '.pi/agent/state')
  await mkdir(join(root, 'vault'), { recursive: true })
  await mkdir(state, { recursive: true })
  const put = async (path, text) => {
    await write_file(join(root, path), text)
  }
  const read = path => read_file(join(root, path), 'utf8')
  const ledger = async items =>
    write_file(
      conflicts_path(state),
      items.map(item => item_html('sync-conflict', item)).join('')
    )
  return { root, state, put, read, ledger }
}

const conflict = {
  file: 'vault/note.md',
  copy: 'vault/note.conflict.md',
  found: '2026-12-16T10:00:00.000Z',
  was: 'base-version',
  here: 'mac-version',
  there: 'cloud-version'
}

it('lists unresolved conflicts once, newest copy of a duplicate first', async t => {
  const run = await mac(t)
  await run.ledger([
    { ...conflict, found: '2026-12-16T09:00:00.000Z' },
    { ...conflict, found: '2026-12-16T10:00:00.000Z' },
    {
      ...conflict,
      file: 'vault/old.md',
      copy: 'vault/old.conflict.md',
      resolution: 'mine'
    }
  ])
  const html = await read_file(conflicts_path(run.state), 'utf8')
  const listed = read_conflicts(html)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].found, '2026-12-16T10:00:00.000Z')
})

it('shows both texts beside each other for the decision', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  assert.deepEqual(await conflict_texts({ root: run.root, ...conflict }), {
    mine: 'mine\n',
    theirs: 'theirs\n'
  })
})

it('keep theirs replaces the file with the cloud copy and removes the copy', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  await run.ledger([conflict])
  assert.equal(
    await resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      choice: 'theirs'
    }),
    true
  )
  assert.equal(await run.read(conflict.file), 'theirs\n')
  await assert.rejects(run.read(conflict.copy))
  assert.deepEqual(await load_conflicts(run.state), [])
})

it('delete removes the file and the copy', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  await run.ledger([conflict])
  assert.equal(
    await resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      choice: 'delete'
    }),
    true
  )
  await assert.rejects(run.read(conflict.file))
  await assert.rejects(run.read(conflict.copy))
  assert.deepEqual(await load_conflicts(run.state), [])
})

it('keep mine keeps the file and removes the copy', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  await run.ledger([conflict])
  assert.equal(
    await resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      choice: 'mine'
    }),
    true
  )
  assert.equal(await run.read(conflict.file), 'mine\n')
  await assert.rejects(run.read(conflict.copy))
})

it('keep both leaves the files and dismisses the conflict', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  await run.ledger([conflict])
  assert.equal(
    await resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      choice: 'both'
    }),
    true
  )
  assert.equal(await run.read(conflict.file), 'mine\n')
  assert.equal(await run.read(conflict.copy), 'theirs\n')
  assert.deepEqual(await load_conflicts(run.state), [])
})

it('refuses a path outside the harness and an unknown conflict', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  await run.ledger([conflict])
  await assert.rejects(
    resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      copy: '../../outside.md',
      choice: 'mine'
    }),
    /leaves the harness/
  )
  assert.equal(
    await resolve_conflict({
      state: run.state,
      root: run.root,
      ...conflict,
      found: '2020-01-01T00:00:00.000Z',
      choice: 'mine'
    }),
    false
  )
  assert.equal(await run.read(conflict.file), 'mine\n')
})

it('counts the lines only each side holds, and drops a conflict whose copy is gone', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'same\nmine\n')
  await run.put(conflict.copy, 'same\n')
  const [sized, ...rest] = await with_sizes(run.root, [
    conflict,
    { ...conflict, copy: 'vault/gone.conflict.md' }
  ])
  assert.deepEqual(rest, [])
  assert.equal(sized.mine_only, '1')
  assert.equal(sized.theirs_only, '0')
})

it('skips a conflict whose path leaves the harness instead of failing the list', async t => {
  const run = await mac(t)
  await run.put(conflict.file, 'mine\n')
  await run.put(conflict.copy, 'theirs\n')
  const sized = await with_sizes(run.root, [
    { ...conflict, file: '/AGENTS.conflict.md', copy: '/AGENTS.conflict.md' },
    conflict
  ])
  assert.equal(sized.length, 1)
  assert.equal(sized[0].file, conflict.file)
})
