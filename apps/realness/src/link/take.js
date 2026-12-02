import { HTTP } from '#root/lib/http.js'
import { JOBS_PAGE, jobs_page, read_jobs } from './jobs.js'

/* eslint-disable no-await-in-loop -- one scout runs at a time in the one box */
/**
 * Claim one job: while the page is the one just read, and the job there is
 * still waiting, mark it running. A page that moved, or a job another check
 * already took, answers false and the job waits for the next check.
 * @param {any} store
 * @param {string} id
 * @param {() => string} now
 */
const claim = async (store, id, now) => {
  const version = await store.version(JOBS_PAGE)
  const jobs = read_jobs((await store.cat(JOBS_PAGE)).toString('utf8'))
  if (jobs.find(job => job.id === id)?.status !== 'waiting') return false
  const next = jobs.map(job =>
    job.id === id ? { ...job, status: 'running', started: now() } : job
  )
  return write_page(store, next, version)
}

/**
 * Change one job on the page, only while the page is the one just read; a
 * page that moved in between answers false and the job waits for the next
 * check.
 * @param {any} store
 * @param {string} id
 * @param {Partial<import('./jobs.js').Job>} fields
 */
const mark = async (store, id, fields) => {
  const version = await store.version(JOBS_PAGE)
  const jobs = read_jobs((await store.cat(JOBS_PAGE)).toString('utf8'))
  const next = jobs.map(job => (job.id === id ? { ...job, ...fields } : job))
  return write_page(store, next, version)
}

/**
 * Write the page, only while it is still the version read.
 * @param {any} store
 * @param {import('./jobs.js').Job[]} jobs
 * @param {string} version
 */
const write_page = async (store, jobs, version) => {
  try {
    await store.put(JOBS_PAGE, Buffer.from(jobs_page(jobs)), {
      'if-match': `"${version}"`
    })
    return true
  } catch (error) {
    if (error.status === HTTP.PRECONDITION_FAILED) return false
    throw error
  }
}

/**
 * Run each waiting job in turn: mark it running, run it, then mark how it
 * ended. A job another check already took is skipped.
 * @param {{
 *   store: any,
 *   run: (job: import('./jobs.js').Job) => Promise<{ code: number, said: string }>,
 *   now?: () => string
 * }} options
 * @returns {(jobs: import('./jobs.js').Job[]) => Promise<void>}
 */
export const take_jobs =
  ({ store, run, now = () => new Date().toISOString() }) =>
  async jobs => {
    for (const job of jobs) {
      if (!(await claim(store, job.id, now))) continue
      const { code, said } = await run(job).catch(error => ({
        code: 1,
        said: error.message
      }))
      await mark(store, job.id, {
        status: code ? 'failed' : 'done',
        ended: now(),
        said
      })
    }
  }
