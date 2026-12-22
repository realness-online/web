/**
 * Making and unmaking a halo on GCE, with the gcloud wrapper supplied.
 *
 * Every call `up` and `down` make goes through the `cloud` object they are
 * given, so a stand-in reaches the whole create sequence. What is not covered
 * is the stage-and-copy step: `push` shells out to `harness-stage.sh` against
 * the real tree, so each case here stops before it.
 */
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { down, held, secrets, up } from '../../src/control/halo-gcp.js'

const config = {
  project: 'realness-development',
  zone: 'us-central1-a',
  imageFamily: 'realness-halo',
  machineType: 'n2-standard-4',
  bootSize: '20GB',
  actorsSize: '50GB',
  root: '/srv/realness'
}

/** A gcloud stand-in that records what it was asked. */
const fake_cloud = (answers = {}) => {
  const asked = []
  const record = (kind, argv) => {
    asked.push([kind, argv])
    return Array.isArray(argv) ? argv.join(' ') : String(argv)
  }
  return {
    asked,
    exists: async argv => {
      record('exists', argv)
      return answers.exists?.(argv) ?? false
    },
    try: async argv => {
      record('try', argv)
      return answers.try?.(argv) ?? { ok: true, out: '', err: '' }
    },
    value: async argv => {
      record('value', argv)
      return answers.value?.(argv) ?? 'x'
    },
    call: async argv => {
      record('call', argv)
      return answers.call?.(argv) ?? 'table'
    },
    stream: async argv => {
      record('stream', argv)
      await answers.stream?.(argv)
    },
    ssh: async (name, command) => {
      record('ssh', `${name} ${command}`)
      await answers.ssh?.(name, command)
    },
    ip: async () => '34.1.2.3'
  }
}

const kinds = cloud => cloud.asked.map(([kind]) => kind)

it('up refuses a name that is taken before it makes anything', async () => {
  const cloud = fake_cloud({
    exists: argv => argv.join(' ') === 'instances describe h1'
  })
  await assert.rejects(
    up(cloud, config, 'h1'),
    /instances describe h1 already exists - pick another name/
  )
  assert.deepEqual(kinds(cloud), ['exists', 'exists'])
})

const refused_create = () =>
  fake_cloud({
    try: argv =>
      argv[1] === 'create'
        ? { ok: false, out: '', err: 'ZONE_RESOURCE_POOL_EXHAUSTED' }
        : { ok: true, out: '', err: '' }
  })

const boot_stream = cloud =>
  cloud.asked
    .find(([kind, argv]) => kind === 'stream' && argv[1] === 'create')[1]
    .join(' ')

it('up sizes the boot disk from the config unless the call overrides it', async () => {
  const cloud = refused_create()
  await assert.rejects(up(cloud, config, 'h1'), /instance create failed/)
  assert.match(
    boot_stream(cloud),
    /^disks create h1-boot --size=20GB --type=pd-standard --image-family=realness-halo/
  )

  const overridden = refused_create()
  await assert.rejects(
    up(overridden, config, 'h1', {
      bootSize: '40GB',
      imageFamily: 'custom-halo',
      machineType: 'n2-standard-8'
    }),
    /instance create failed/
  )
  assert.match(
    boot_stream(overridden),
    /^disks create h1-boot --size=40GB --type=pd-standard --image-family=custom-halo/
  )
  assert.match(
    overridden.asked
      .find(([, argv]) => argv[0] === 'instances' && argv[1] === 'create')[1]
      .join(' '),
    /--machine-type=n2-standard-8/
  )
})

it('up takes the boot disk away when the instance create is refused', async () => {
  const cloud = fake_cloud({
    try: argv =>
      argv[1] === 'create'
        ? {
            ok: false,
            out: '',
            err: 'WARNING: quota\nZONE_RESOURCE_POOL_EXHAUSTED'
          }
        : { ok: true, out: '', err: '' }
  })
  await assert.rejects(
    up(cloud, config, 'h1'),
    /instance create failed: ZONE_RESOURCE_POOL_EXHAUSTED/
  )
  assert.deepEqual(cloud.asked.at(-1), [
    'try',
    ['disks', 'delete', 'h1-boot', '--quiet']
  ])
})

it('up waits for ssh, reads the block device, then attaches the actors disk', async () => {
  // The attach refuses so that the run stops before `push`, which stages the
  // real tree with harness-stage.sh.
  const cloud = fake_cloud({
    value: argv =>
      argv.join(' ').includes('lsblk') ? 'sda 20G disk\nsdb 50G disk' : 'x',
    stream: argv => {
      if (argv[1] === 'attach-disk') throw new Error('stopped here')
    }
  })
  await assert.rejects(up(cloud, config, 'h1'), /stopped here/)

  const streams = cloud.asked
    .filter(([kind]) => kind === 'stream')
    .map(([, argv]) => argv.join(' '))
  assert.deepEqual(streams, [
    'disks create h1-boot --size=20GB --type=pd-standard --image-family=realness-halo --labels=app=realness,role=halo',
    'disks create h1-actors --size=50GB --type=pd-standard --labels=app=realness,role=actors',
    'instances attach-disk h1 --disk=h1-actors --device-name=realness-actors'
  ])
  const probes = cloud.asked.filter(
    ([kind, argv]) => kind === 'try' && argv[0] === 'ssh'
  )
  assert.equal(probes.length, 1, 'ssh answers on the first try, so no waiting')
})

it('up --expire gives GCE a deadline that deletes the halo and both disks', async () => {
  const cloud = fake_cloud({
    value: () => 'sda 20G disk',
    stream: argv => {
      if (argv[1] === 'set-disk-auto-delete') throw new Error('stopped here')
    }
  })
  await assert.rejects(
    up(cloud, config, 'h1', { expire: '2h' }),
    /stopped here/
  )
  const create = cloud.asked
    .find(([, argv]) => argv[0] === 'instances' && argv[1] === 'create')[1]
    .join(' ')
  assert.match(
    create,
    /--max-run-duration=2h --instance-termination-action=DELETE/
  )
  assert.equal(
    cloud.asked.at(-1)[1].join(' '),
    'instances set-disk-auto-delete h1 --disk=h1-actors --auto-delete'
  )

  const plain = refused_create()
  await assert.rejects(up(plain, config, 'h1'), /instance create failed/)
  assert.doesNotMatch(plain.asked.flat(2).join(' '), /max-run-duration/)
})

it('down stops the halo and waits for it to report TERMINATED', async () => {
  const cloud = fake_cloud({ value: () => 'TERMINATED' })
  await down(cloud, config, 'h1')
  assert.deepEqual(kinds(cloud), ['stream', 'value', 'value', 'call'])
  assert.match(cloud.asked[3][1].join(' '), /disks list/)
})

it('down --delete removes the instance and shrugs at a missing volume', async () => {
  const cloud = fake_cloud({
    try: () => ({ ok: false, out: '', err: 'not found' })
  })
  await down(cloud, config, 'h1', { mode: 'delete' })
  assert.deepEqual(kinds(cloud), ['stream', 'try', 'call'])
  assert.match(cloud.asked[0][1].join(' '), /instances delete h1/)
  assert.match(cloud.asked[1][1].join(' '), /disks delete h1-actors/)
})

it('a deploy wakes a parked halo and holds it until the work ends', async () => {
  const cloud = fake_cloud({ value: () => 'TERMINATED' })
  await assert.rejects(
    held(cloud, 'h', async () => {
      cloud.asked.push(['work', ''])
      throw new Error('push failed')
    }),
    /push failed/
  )
  const steps = cloud.asked.map(([kind, argv]) =>
    kind === 'stream'
      ? argv.slice(0, 2).join(' ')
      : kind === 'ssh'
        ? argv
        : kind
  )
  assert.deepEqual(
    steps.filter(s => s !== 'try' && s !== 'value'),
    [
      'instances start',
      'h sudo touch /run/realness-hold',
      'work',
      'h sudo rm -f /run/realness-hold'
    ]
  )
})

it('secrets installs both pass secrets and re-serves, with no code push', async () => {
  const cloud = {
    ...fake_cloud({ value: () => 'RUNNING' }),
    sshArgs: (name, command) => [name, command]
  }
  const sent = []
  await secrets(cloud, { ...config, name: 'production' }, 'realness-1', {
    read: async name => `${name}-${'x'.repeat(40)}`,
    send: async (argv, input) => sent.push([argv[1], input.slice(0, 4)])
  })
  assert.deepEqual(
    sent.map(([command]) => command.split(' ').at(-1)),
    ['/etc/realness/halo-pass-secret', '/etc/realness/model-pass-secret']
  )
  const ran = cloud.asked
    .filter(([kind]) => kind === 'ssh')
    .map(([, line]) => line)
  assert.ok(ran.some(line => line.includes('halo-restart.sh')))
  assert.ok(!ran.some(line => line.includes('template-ensure')))
})

it('a deploy to a running halo does not start it again', async () => {
  const cloud = fake_cloud({ value: () => 'RUNNING' })
  assert.equal(await held(cloud, 'h', async () => 'done'), 'done')
  assert.ok(!cloud.asked.some(([kind]) => kind === 'stream'))
})

it('a deploy builds the seed after the template and before it serves', async () => {
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(
    new URL('../../src/control/halo-gcp.js', import.meta.url),
    'utf8'
  )
  const deploys = source
    .split(/\n(?=export const |const )/)
    .filter(part => part.includes('await ensure_template(cloud'))
  assert.equal(deploys.length, 2)
  for (const part of deploys) {
    const template = part.indexOf('await ensure_template(cloud')
    const seed = part.indexOf('await ensure_seed(cloud')
    const serve_at = part.indexOf('await serve(cloud')
    assert.ok(template < seed && seed < serve_at)
  }
  assert.match(source, /main\.js seed --volume/)
})

it('halo-restart fails when the halo never answers health', async () => {
  const { readFile } = await import('node:fs/promises')
  const script = await readFile(
    new URL('../../server/halo/scripts/halo-restart.sh', import.meta.url),
    'utf8'
  )
  assert.match(script, /v1\/health \|\| \{[^}]*exit 1; \}/)
})
