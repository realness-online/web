/**
 * v2: chat's file calls on vault text go to the browser copy and sync; every
 * other path, and every command, still runs on the actor. o5: a read of a
 * skill or prompt chat lists answers from the app's own copy.
 */
import { vault_store } from './storage-mode.js'
import { normal } from './vm-files.js'

const VAULT = /^\/realness\/vault\/(.+)$/
const PEOPLE_VAULT = /^\/realness\/people\/(\+\d+)\/vault\/(.+)$/
const HARNESS = /^\/realness\/(\.pi\/.+)$/
const ROOT = /^\/realness\/(.+)$/

const harness_texts = () =>
  import('virtual:explorer-texts').then(module => module.default)
const TEXT = /\.(md|html|svg|txt)$/

const ok = value => ({ ok: true, value })

const not_found = path => ({
  ok: false,
  error: Object.assign(new Error(`not found: ${path}`), {
    name: 'FileError',
    code: 'not_found',
    path
  })
})

const failed = (error, path) => ({
  ok: false,
  error: Object.assign(new Error(error.message), {
    name: 'FileError',
    code: 'unknown',
    path
  })
})

/**
 * @param {{ read: (place: string) => Promise<string>, write: (place: string, text: string) => Promise<{ place: string, clash: boolean }> }} copy
 * @param {Record<string, Function> & { absolutePath: Function }} vm
 * @param {{ owner: string, LineScanner: new (start: number, end?: number) => { push: (bytes: Uint8Array) => void, finish: () => object }, harness?: () => Promise<Record<string, string>> }} options
 */
export const vault_files = (
  copy,
  vm,
  { owner, LineScanner, harness = harness_texts }
) => {
  const place_of = async path => {
    const absolute = (await vm.absolutePath(path)).value ?? normal(path)
    const own = HARNESS.exec(absolute)?.[1]
    if (own) {
      const texts = await harness()
      return own in texts ? { absolute, text: texts[own] } : null
    }
    const own_place = PEOPLE_VAULT.exec(absolute)
    if (own_place && own_place[1] !== owner) return null
    const relative =
      own_place?.[2] ??
      VAULT.exec(absolute)?.[1] ??
      (ROOT.exec(absolute)?.[1]?.startsWith('people/')
        ? undefined
        : ROOT.exec(absolute)?.[1])
    if (!relative || !TEXT.test(relative)) return null
    return { absolute, place: relative }
  }

  const text_of = async ({ absolute, place, text }) => {
    if (text !== undefined) return ok(text)
    try {
      return ok(await copy.read(place))
    } catch (error) {
      if (error.message.endsWith(': 404')) return not_found(absolute)
      return failed(error, absolute)
    }
  }

  /** One file call: the vault's own when the path is vault text, else the VM's. */
  const either =
    (name, own) =>
    async (path, ...rest) => {
      const found = await place_of(path)
      return found ? own(found, ...rest) : vm[name](path, ...rest)
    }

  const info = async found => {
    const text = await text_of(found)
    if (!text.ok) return text
    return ok({
      name: found.absolute.split('/').at(-1) ?? '',
      path: found.absolute,
      kind: 'file',
      size: new TextEncoder().encode(text.value).length,
      mtimeMs: Date.now()
    })
  }

  const bytes_of = async found => {
    const text = await text_of(found)
    return text.ok ? ok(new TextEncoder().encode(text.value)) : text
  }

  const write = async ({ absolute, place, text: held }, content, ...rest) => {
    if (held !== undefined) return vm.writeFile(absolute, content, ...rest)
    const text =
      typeof content === 'string' ? content : new TextDecoder().decode(content)
    try {
      await copy.write(place, text)
      return ok(undefined)
    } catch (error) {
      return failed(error, absolute)
    }
  }

  return {
    ...vm,
    exists: either('exists', async found => {
      const text = await text_of(found)
      if (text.ok) return ok(true)
      return text.error.code === 'not_found' ? ok(false) : text
    }),
    canonicalPath: either('canonicalPath', found => ok(found.absolute)),
    fileInfo: either('fileInfo', info),
    readBinaryFile: either('readBinaryFile', bytes_of),
    readTextFile: either('readTextFile', text_of),
    readTextLines: either('readTextLines', async (found, options) => {
      const text = await text_of(found)
      if (!text.ok) return text
      const lines = text.value.split('\n')
      return ok(
        options?.maxLines === undefined
          ? lines
          : lines.slice(0, options.maxLines)
      )
    }),
    openBinaryReader: either('openBinaryReader', async found => {
      const [described, bytes] = [await info(found), await bytes_of(found)]
      if (!described.ok) return described
      if (!bytes.ok) return bytes
      const data = bytes.value
      return ok({
        info: () => Promise.resolve(described),
        read: (offset, length) =>
          Promise.resolve(ok(data.subarray(offset, offset + length))),
        scanLines: ({ startLine, endLine }) => {
          const scanner = new LineScanner(startLine, endLine)
          scanner.push(data)
          return Promise.resolve(ok(scanner.finish()))
        },
        close: () => Promise.resolve()
      })
    }),
    writeFile: either('writeFile', write)
  }
}

/**
 * The VM's files with vault text routed to the browser copy; the VM's files
 * alone with no copy or no owner.
 * @template {{ absolutePath: Function }} T
 * @param {T} vm
 * @param {{ LineScanner: any }} durable
 * @param {string | null | undefined} owner
 * @returns {T}
 */
export const with_vault = (vm, { LineScanner }, owner) =>
  vault_store && owner
    ? /** @type {T} */ (
        /** @type {unknown} */ (
          vault_files(vault_store, vm, { owner, LineScanner })
        )
      )
    : vm
