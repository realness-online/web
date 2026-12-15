#!/usr/bin/env node
import { createServer as create_server } from 'node:http'
import { parseArgs as parse_args } from 'node:util'
import { disk_recorder } from '#root/src/proxy/recorder.js'
import {
  existsSync as exists_sync,
  readFileSync as read_file_sync
} from 'node:fs'
import { phone_identity } from '#root/src/proxy/identity.js'
import {
  agent_handler,
  checkout_handler,
  limit_handler,
  proxy_handler,
  usage_handler,
  webhook_handler
} from '#root/src/proxy/server.js'
import { usage_ledger } from '#root/src/proxy/usage.js'
import { gpu_waker, models_handler } from '#root/src/proxy/models.js'
import { balance_store } from '#root/src/proxy/balance.js'
import { PAY_URL, plan_source, stripe_api } from '#root/src/proxy/billing.js'
import { export_traces, otel_config } from '#root/src/telemetry/otlp.js'
import { disk } from '#root/src/can/disk.js'
import { store_of } from '#root/src/can/store.js'
import { create_gcs, gcloud_token, metadata_token } from '#root/src/can/gcs.js'
import { out_path } from '#root/lib/output.js'

const DEFAULT_PORT = 8788
const MODELS_PORT = 8080

const { env } = process
const project = env.IDENTITY_PROJECT ?? 'realness-online'
const bucket = env.PINS_BUCKET
const secret = env.MODEL_PASS_SECRET?.trim()
const key_file = env.OPENROUTER_API_KEY_FILE
const key =
  env.OPENROUTER_API_KEY?.trim() ||
  (key_file && exists_sync(key_file)
    ? read_file_sync(key_file, 'utf8').trim()
    : '')
const storage = store_of(
  (env.STORE ?? (env.K_SERVICE ? 'gcs' : 'disk')) === 'disk'
    ? disk(env.PROXY_DIR ?? out_path('proxy-data'))
    : create_gcs({
        bucket,
        token: env.K_SERVICE ? metadata_token() : gcloud_token()
      })
)
const ledger = usage_ledger(storage)
const balances = balance_store(storage)
const plan_for = plan_source(env, { balances, ledger })
const identify_phone = phone_identity({
  project,
  bucket,
  storage: env.PINS_DIR ? store_of(disk(env.PINS_DIR)) : storage
})
const pay_url = env.PAY_URL ?? PAY_URL
const stripe = env.STRIPE_SECRET_KEY?.trim()
  ? stripe_api(env.STRIPE_SECRET_KEY.trim())
  : null
const webhook_secret = env.STRIPE_WEBHOOK_SECRET?.trim()
/** @type {string[]} */
const origins = (env.ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean)
const operator_secret = env.OPERATOR_SECRET?.trim()
const models_phones = (env.MODELS_PHONES ?? '')
  .split(',')
  .map(phone => phone.trim())
  .filter(Boolean)
const models_port = Number(env.MODELS_PORT ?? MODELS_PORT)
const traces = otel_config(env)
const telemetry = traces ? span => export_traces([span], traces) : undefined

/** `--record <dir>`: keep every call whole on this Mac's disk (l11). */
const { values: args } = parse_args({
  options: { record: { type: 'string' } }
})
const recorder = args.record ? disk_recorder(args.record) : undefined

const handler = proxy_handler({
  agent: agent_handler({
    identify_phone,
    secret,
    key,
    ledger,
    plan_for,
    pay_url,
    telemetry,
    recorder
  }),
  limit: limit_handler({ identify_phone, secret, ledger, plan_for, pay_url }),
  pay: checkout_handler({ identify_phone, secret, stripe }),
  webhook: webhook_handler({ stripe, balances, webhook_secret }),
  usage: operator_secret
    ? usage_handler({ ledger, secret: operator_secret })
    : undefined,
  models:
    models_phones.length && env.MODELS_HOST
      ? models_handler({
          identify_phone,
          secret,
          allowed: models_phones,
          base: `http://${env.MODELS_HOST}:${models_port}`,
          wake: gpu_waker({
            project,
            zone: env.MODELS_ZONE ?? 'us-central1-a',
            name: env.MODELS_MACHINE ?? 'realness-gpu',
            host: String(env.MODELS_HOST),
            port: models_port,
            token: env.K_SERVICE ? metadata_token() : gcloud_token()
          })
        })
      : undefined,
  origins
})
const port = Number(env.PORT ?? DEFAULT_PORT)
const listen = env.LISTEN ?? (env.K_SERVICE ? '0.0.0.0' : '127.0.0.1')
create_server(handler).listen(port, listen, () =>
  console.info(
    `proxy on ${listen}:${port}${stripe ? ', payments on' : ''}${operator_secret ? ', usage report on' : ''}${traces ? `, traces to ${traces.url}` : ''}`
  )
)
