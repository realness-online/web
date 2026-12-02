import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { readFileSync as read_file_sync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { run_job } from '#root/src/command/job-command.js'
import { read_jobs, waiting_jobs } from '#root/src/link/jobs.js'

const chat_prompt = read_file_sync(
  new URL('../../server/halo/guest/realness-chat.md', import.meta.url),
  'utf8'
)

const quiet = { write: () => true }

it('chat is told to ask for a scout through the command, not by hand', () => {
  assert.match(chat_prompt, /\`realness job "<scout>"\`/)
  assert.doesNotMatch(chat_prompt, /<article itemscope itemtype="\/job">/)
})

it('the job the command writes is one the link reads and runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jobs-'))
  const path = join(dir, 'Jobs', 'jobs.html')
  try {
    await run_job(['Leads/boiler rooms'], {
      stdout: quiet,
      path,
      now: () => 1_796_100_000_000
    })
    const page = await readFile(path, 'utf8')
    const [job] = waiting_jobs(page)
    assert.equal(job.kind, 'scout')
    assert.equal(job.name, 'Leads/boiler rooms')
    assert.equal(job.id, 'job-1796100000000')
    assert.equal(job.asked, new Date(1_796_100_000_000).toISOString())
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('a second job joins the page instead of replacing it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jobs-'))
  const path = join(dir, 'Jobs', 'jobs.html')
  try {
    await run_job(['first'], { stdout: quiet, path, now: () => 1 })
    await run_job(['second'], { stdout: quiet, path, now: () => 2 })
    const jobs = read_jobs(await readFile(path, 'utf8'))
    assert.deepEqual(
      jobs.map(job => job.name),
      ['second', 'first']
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('a job with no name is refused', async () => {
  await assert.rejects(run_job([], { stdout: quiet }), /usage/)
})
