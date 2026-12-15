/**
 * Models run on the GPU machine behind `realness-proxy`. `run(model, feeds)`
 * sends named tensors and returns named tensors, each `{ data, dims }`.
 * With `{ keep: true }` the outputs stay on the machine; each comes back as
 * `{ ref, dims }` and goes into a later call without crossing the network.
 * On an actor the halo signs the pass (`realness-model-pass`); on the Mac,
 * the `gcloud` login reads the secret and signs it here. The Mac helper is
 * imported only then, so an actor needs no app source.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..')

const URL_DEFAULT = 'https://realness-proxy-276668807926.us-west2.run.app'
const OWNER = { phone: '+16282281824', id: 'a-000000000001' }
const TYPES = { float32: Float32Array, int64: BigInt64Array, int32: Int32Array, uint8: Uint8Array }

let secret
const pass = async () => {
  const halo = spawnSync('realness-model-pass', { encoding: 'utf8' })
  if (halo.status === 0) return halo.stdout.trim()
  secret ??= execFileSync('gcloud', [
    'secrets',
    'versions',
    'access',
    'latest',
    '--secret=MODEL_PASS_SECRET',
    '--project=realness-online'
  ])
    .toString()
    .trim()
  const { issue_model_pass } = await import(pathToFileURL(join(root, 'apps/realness/src/proxy/model-pass.js')).href)
  return issue_model_pass(OWNER, secret)
}

const type_of = data => Object.keys(TYPES).find(name => data instanceof TYPES[name])

/** @param {Record<string, { data: ArrayLike<any>, dims: number[] }>} tensors */
export const pack = tensors => {
  const header = Object.fromEntries(
    Object.entries(tensors).map(([name, t]) => [name, t.ref ? { ref: t.ref } : { type: type_of(t.data), dims: t.dims }])
  )
  const head = Buffer.from(JSON.stringify(header))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(head.length)
  return Buffer.concat([
    size,
    head,
    ...Object.values(tensors)
      .filter(t => !t.ref)
      .map(t => Buffer.from(t.data.buffer, t.data.byteOffset, t.data.byteLength))
  ])
}

/** @param {Buffer} body */
export const unpack = body => {
  const size = body.readUInt32LE(0)
  const header = JSON.parse(body.subarray(4, 4 + size).toString())
  let at = 4 + size
  const out = {}
  for (const [name, { type, dims, ref }] of Object.entries(header)) {
    if (ref) {
      out[name] = { ref, dims }
      continue
    }
    const kind = TYPES[type]
    const count = dims.reduce((a, b) => a * b, 1)
    const bytes = body.subarray(at, at + count * kind.BYTES_PER_ELEMENT)
    out[name] = { data: new kind(Uint8Array.from(bytes).buffer), dims }
    at += bytes.length
  }
  return out
}

/** A tensor to send. */
export const tensor = (data, dims) => ({ data, dims })

/**
 * @param {string} model a file under the machine's model folder, such as `sam/vision_encoder.onnx`
 * @param {Record<string, { data?: ArrayLike<any>, ref?: string, dims: number[] }>} feeds
 * @param {{ keep?: boolean }} [options]
 */
export const run = async (model, feeds, { keep = false } = {}) => {
  const reply = await fetch(`${process.env.MODELS_URL ?? URL_DEFAULT}/models/run/${model}${keep ? '?keep' : ''}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await pass()}`, 'content-type': 'application/octet-stream' },
    body: pack(feeds)
  })
  if (!reply.ok) throw new Error(`${model}: ${reply.status} ${await reply.text()}`)
  return unpack(Buffer.from(await reply.arrayBuffer()))
}
