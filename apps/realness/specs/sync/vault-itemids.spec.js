/**
 * p1: a server that starts fresh reads the itemid page and one note, not the
 * whole vault. The page is derived, so a miss falls back to the index.
 */
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { itemid_cache } from '#root/src/sync/vault-itemids.js'
import { storage_source } from '#root/src/sync/vault-source.js'
import { vault_door } from '#root/src/sync/vault.js'

const OWNER = '+15555550100'
const VAULT = `people/${OWNER}/vault/`
const COUNT = 24

const note = (id, title) =>
  `---\nitemid: "/${OWNER}/projects/${id}"\n---\n\n# ${title}\n\nA note.\n`

/** A source that counts the notes it reads, over one person's vault. */
const counting = storage => {
  const source = storage_source(storage, OWNER)
  const seen = { notes: 0 }
  return {
    seen,
    source: {
      list: folder => source.list(folder),
      bytes: path => source.bytes(path),
      async read(path) {
        seen.notes += 1
        return await source.read(path)
      }
    }
  }
}

const door_of = (storage, counter) =>
  vault_door({
    source: counter.source,
    owner: OWNER,
    cache: itemid_cache({ storage, owner: OWNER })
  })

it('a server that starts fresh reads the page and one note', async () => {
  const root = await mkdtemp(join(tmpdir(), 'itemids-'))
  try {
    const storage = store_of(disk(root))
    for (let at = 0; at < COUNT; at++)
      await storage.put(
        `${VAULT}Projects/p${at}.md`,
        note(at + 1, `Plan ${at}`)
      )

    const cold = counting(storage)
    const found = await door_of(storage, cold).shared({
      itemid: `/${OWNER}/projects/1`
    })
    assert.equal(found?.path, 'Projects/p0.md')
    assert.equal(cold.seen.notes, COUNT, 'the first read indexes the vault')

    const warm = counting(storage)
    const again = await door_of(storage, warm).shared({
      itemid: `/${OWNER}/projects/1`
    })
    assert.equal(again?.path, 'Projects/p0.md')
    assert.equal(warm.seen.notes, 1, 'a fresh server reads one note')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a note that moved falls back to the index and the page is written again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'itemids-'))
  try {
    const storage = store_of(disk(root))
    await storage.put(`${VAULT}Projects/p0.md`, note(1, 'Plan'))
    await door_of(storage, counting(storage)).shared({
      itemid: `/${OWNER}/projects/1`
    })
    await storage.delete(`${VAULT}Projects/p0.md`)
    await storage.put(`${VAULT}Archive/Projects/p0.md`, note(1, 'Plan'))
    const moved = await door_of(storage, counting(storage)).shared({
      itemid: `/${OWNER}/projects/1`
    })
    assert.equal(moved?.path, 'Archive/Projects/p0.md')
    const after_move = counting(storage)
    assert.equal(
      (
        await door_of(storage, after_move).shared({
          itemid: `/${OWNER}/projects/1`
        })
      )?.path,
      'Archive/Projects/p0.md'
    )
    assert.equal(after_move.seen.notes, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

const poster = id =>
  `<link rel="stylesheet" href="https://realness.online/style.css">\n<svg xmlns="http://www.w3.org/2000/svg" itemscope="" itemtype="https://realness.online/posters" itemid="/${OWNER}/posters/${id}"><defs></defs></svg>\n`

it('a poster is found by its itemid, before and after its thought is renamed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'itemids-'))
  try {
    const storage = store_of(disk(root))
    const itemid = `/${OWNER}/posters/1767138344991`
    const before =
      'Thoughts/2025/12-30 Tuesday afternoon/2025-12-30 afternoon 154544.991.html'
    const after =
      'Thoughts/2025/12-30 Tuesday afternoon — Rain/2025-12-30 afternoon 154544.991.html'
    await storage.put(`${VAULT}${before}`, poster(1767138344991))
    await storage.put(
      `${VAULT}Thoughts/2025/12-30 Tuesday afternoon/2025-12-30 afternoon 154801.392.html`,
      poster(1767138481392)
    )
    await storage.put(`${VAULT}Projects/p0.md`, note(1, 'Plan'))

    const first = await door_of(storage, counting(storage)).poster_file({
      itemid
    })
    assert.equal(first?.path, before)
    assert.equal(first?.storage, `${VAULT}${before}`)

    const warm = counting(storage)
    assert.equal(
      (await door_of(storage, warm).poster_file({ itemid }))?.path,
      before
    )
    assert.equal(warm.seen.notes, 1, 'a fresh server reads one poster')

    const text = (await storage.get(`${VAULT}${before}`)).body.toString('utf8')
    await storage.delete(`${VAULT}${before}`)
    await storage.put(`${VAULT}${after}`, text)
    assert.equal(
      (await door_of(storage, counting(storage)).poster_file({ itemid }))?.path,
      after
    )

    const note_after = counting(storage)
    assert.equal(
      (
        await door_of(storage, note_after).shared({
          itemid: `/${OWNER}/projects/1`
        })
      )?.path,
      'Projects/p0.md'
    )
    assert.equal(
      (await door_of(storage, counting(storage)).poster_file({ itemid }))?.path,
      after,
      'a note index build keeps the poster entries'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('an itemid no poster carries finds nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'itemids-'))
  try {
    const storage = store_of(disk(root))
    assert.equal(
      await door_of(storage, counting(storage)).poster_file({
        itemid: `/${OWNER}/posters/1`
      }),
      null
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('b2: the blog reads an owner poster as bare SVG, by its created time', async () => {
  const root = await mkdtemp(join(tmpdir(), 'itemids-'))
  try {
    const storage = store_of(disk(root))
    await storage.put(
      `${VAULT}Thoughts/2025/12-30 Tuesday afternoon/2025-12-30 afternoon 154544.991.html`,
      poster(1767138344991)
    )
    const door = door_of(storage, counting(storage))
    const svg = await door.poster('1767138344991.svg')
    assert.match(svg ?? '', /^<svg /)
    assert.equal(await door.poster('1767138344992.svg'), null)
    assert.equal(await door.poster('../1767138344991.svg'), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
