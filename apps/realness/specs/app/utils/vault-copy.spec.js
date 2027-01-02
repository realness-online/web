import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { vault_copy } from '@/utils/vault-copy'

const not_found = () =>
  Object.assign(new Error('not found'), { name: 'NotFoundError' })

/** An in-memory OPFS folder: the handle calls vault-copy uses. */
const memory_dir = () => {
  const dirs = new Map()
  const files = new Map()
  return {
    async *keys() {
      for (const name of dirs.keys()) yield name
      for (const name of files.keys()) yield name
    },
    async removeEntry(name, { recursive = false } = {}) {
      if (files.delete(name)) return
      if (dirs.delete(name)) return
      throw not_found()
    },
    async getDirectoryHandle(name, { create = false } = {}) {
      if (!dirs.has(name)) {
        if (!create) throw not_found()
        dirs.set(name, memory_dir())
      }
      return dirs.get(name)
    },
    async getFileHandle(name, { create = false } = {}) {
      if (!files.has(name) && !create) throw not_found()
      return {
        getFile: async () => ({ text: async () => files.get(name) ?? '' }),
        createWritable: async () => {
          let text = ''
          return {
            write: async part => {
              text += part
            },
            close: async () => {
              files.set(name, text)
            }
          }
        }
      }
    }
  }
}

const place = 'Projects/plan.md'

const make = (owner = '/+1555') => {
  const dir = memory_dir()
  return vault_copy({
    base: 'https://sync.test',
    token: async () => 'person-token',
    root: async () => dir,
    owner: () => owner
  })
}

const reply = (text, version, status = 200) =>
  new Response(status === 200 ? text : null, {
    status,
    headers: version ? { etag: `"${version}"` } : {}
  })

after_each(() => vi.unstubAllGlobals())

describe('the browser vault copy', () => {
  it('holds the vault at the OPFS root and syncs under the person', async () => {
    const dir = memory_dir()
    const urls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        urls.push(url)
        return reply('# Plan', 'v1')
      })
    )
    const copy = vault_copy({
      base: 'https://sync.test',
      token: async () => 'person-token',
      root: async () => dir,
      owner: () => '/+1555'
    })
    await copy.read(place)
    expect(urls[0]).toBe(
      'https://sync.test/people/%2B1555/vault/Projects/plan.md'
    )
    expect(
      await dir.getDirectoryHandle('Projects').then(d =>
        d
          .getFileHandle('plan.md')
          .then(f => f.getFile())
          .then(f => f.text())
      )
    ).toBe('# Plan')
  })

  it('reads a held note with the network off', async () => {
    const copy = make()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply('# Plan', 'v1'))
    )
    expect(await copy.read(place)).toBe('# Plan')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      })
    )
    expect(await copy.read(place)).toBe('# Plan')
  })

  it('fails a read offline for a file it never held', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      })
    )
    await expect(make().read(place)).rejects.toThrow('Failed to fetch')
  })

  it('writes against the version it holds', async () => {
    const copy = make()
    const sent = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        sent.push([init.method, init.headers])
        return init.method === 'GET' ? reply('old', 'v1') : reply('', 'v2')
      })
    )
    await copy.read(place)
    expect(await copy.write(place, 'new')).toEqual({ place, clash: false })
    expect(sent[1][1]['if-match']).toBe('"v1"')
    expect((await copy.held()).get(place)).toBe('v2')
  })

  it('keeps both copies when sync changed first', async () => {
    const copy = make()
    const puts = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        if (init.method === 'GET') return reply('theirs', 'v3')
        puts.push(new URL(url).pathname)
        return puts.length === 1 ? reply('', '', 412) : reply('', 'v9')
      })
    )
    const result = await copy.write(place, 'mine')
    expect(result.clash).toBe(true)
    expect(result.place).toBe('Projects/plan.browser.md')
    expect(puts.at(-1)).toContain('plan.browser.md')
    expect((await copy.held()).get(place)).toBe('v3')
  })

  it('answers from OPFS when sync reports the same hash', async () => {
    const copy = make()
    const methods = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        methods.push(init.method)
        return init.method === 'HEAD' ? reply('', 'v1') : reply('# Plan', 'v1')
      })
    )
    expect(await copy.read(place)).toBe('# Plan')
    methods.length = 0
    expect(await copy.read(place)).toBe('# Plan')
    expect(methods).toEqual(['HEAD'])
  })

  it('fetches and saves the file when sync reports a new hash', async () => {
    const copy = make()
    let version = 'v1'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        if (init.method === 'HEAD') return reply('', version)
        return reply(version === 'v1' ? '# Plan' : '# New plan', version)
      })
    )
    expect(await copy.read(place)).toBe('# Plan')
    version = 'v2'
    expect(await copy.read(place)).toBe('# New plan')
    version = 'v2'
    expect(await copy.read(place)).toBe('# New plan')
    expect((await copy.held()).get(place)).toBe('v2')
  })

  it('reads a held file again when sync says it changed', async () => {
    const copy = make()
    let text = 'one'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(text, text))
    )
    await copy.read(place)
    text = 'two'
    await copy.changed(place)
    await copy.changed('Projects/never-read.md')
    expect(fetch).toHaveBeenCalledTimes(3)
    expect((await copy.held()).get(place)).toBe('two')
  })

  it('drops a held file that sync deleted', async () => {
    const dir = memory_dir()
    const copy = vault_copy({
      base: 'https://sync.test',
      token: async () => 'person-token',
      root: async () => dir
    })
    let gone = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (gone ? reply('', '', 404) : reply('# Plan', 'v1')))
    )
    await copy.read(place)
    gone = true
    await copy.changed(place)
    expect((await copy.held()).has(place)).toBe(false)
    const folder = await dir.getDirectoryHandle('Projects')
    await expect(folder.getFileHandle('plan.md')).rejects.toThrow()
  })
})

describe('n3: files of any person, by storage key', () => {
  it("reads another person's file by its key and keeps it under people/", async () => {
    const urls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        urls.push(`${init?.method} ${url}`)
        return reply('<svg></svg>', 'v1')
      })
    )
    const copy = make('/+1555')
    const key = 'people/+1666/vault/Thoughts/2027/a.html'
    expect(await copy.read_key(key)).toBe('<svg></svg>')
    expect(urls).toEqual([
      'GET https://sync.test/people/%2B1666/vault/Thoughts/2027/a.html'
    ])
    expect((await copy.held()).get(key)).toBe('v1')
  })

  it("maps a key in the owner's own vault to its place at the root", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply('mine', 'v2'))
    )
    const copy = make('/+1555')
    await copy.read_key('people/+1555/vault/Thoughts/b.html')
    expect((await copy.held()).get('Thoughts/b.html')).toBe('v2')
  })
})
