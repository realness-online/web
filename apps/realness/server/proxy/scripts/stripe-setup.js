#!/usr/bin/env node
import { execFileSync as exec_file_sync } from 'node:child_process'
import { WEBHOOK_EVENTS, stripe_api } from '#root/src/proxy/billing.js'

const project = process.env.PROJECT ?? 'realness-development'
const region = process.env.REGION ?? 'us-central1'
const gcloud = (args, input) =>
  exec_file_sync('gcloud', [...args, `--project=${project}`], {
    encoding: 'utf8',
    input,
    stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe']
  }).trim()
const secret = name => {
  try {
    return gcloud([
      'secrets',
      'versions',
      'access',
      'latest',
      `--secret=${name}`
    ])
  } catch {
    return null
  }
}

const key = secret('STRIPE_SECRET_KEY')
if (!key)
  throw new Error(
    `no STRIPE_SECRET_KEY in ${project}; add it with: gcloud secrets create STRIPE_SECRET_KEY --data-file=- --project=${project}`
  )
const live = key.startsWith('sk_live_') || key.startsWith('rk_live_')
console.info(`stripe: ${live ? 'LIVE' : 'test'} mode`)
const stripe = stripe_api(key)

const proxy = gcloud([
  'run',
  'services',
  'describe',
  'realness-proxy',
  `--region=${region}`,
  '--format=value(status.url)'
])
const url = `${proxy}/pay/webhook`
const endpoints = await stripe.get('/webhook_endpoints?limit=100')
const existing = endpoints.data.find(endpoint => endpoint.url === url)
const stored = secret('STRIPE_WEBHOOK_SECRET')
if (existing && stored) {
  await stripe.post(`/webhook_endpoints/${existing.id}`, {
    enabled_events: WEBHOOK_EVENTS
  })
  console.info(`webhook: ${existing.id} exists; events ${WEBHOOK_EVENTS}`)
} else {
  if (existing)
    await stripe.post(`/webhook_endpoints/${existing.id}`, { disabled: true })
  const endpoint = await stripe.post('/webhook_endpoints', {
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: 'realness proxy'
  })
  try {
    gcloud(['secrets', 'describe', 'STRIPE_WEBHOOK_SECRET'])
  } catch {
    gcloud([
      'secrets',
      'create',
      'STRIPE_WEBHOOK_SECRET',
      '--replication-policy=automatic'
    ])
  }
  gcloud(
    ['secrets', 'versions', 'add', 'STRIPE_WEBHOOK_SECRET', '--data-file=-'],
    endpoint.secret
  )
  console.info(`webhook: created ${endpoint.id} -> ${url}; secret stored`)
}
const account = gcloud([
  'run',
  'services',
  'describe',
  'realness-proxy',
  `--region=${region}`,
  '--format=value(spec.template.spec.serviceAccountName)'
])
for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'])
  gcloud([
    'secrets',
    'add-iam-policy-binding',
    name,
    `--member=serviceAccount:${account}`,
    '--role=roles/secretmanager.secretAccessor',
    '--condition=None'
  ])

console.info('next: server/proxy/scripts/deploy.sh')
