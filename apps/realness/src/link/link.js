import { MS_PER_MINUTE } from '#root/lib/units.js'
import { waiting_jobs } from './jobs.js'

/**
 * The Mac link: once a minute, while the local halo is up, read the jobs page
 * and hand the waiting jobs on. A halo that is down is left alone; the link
 * never starts or wakes it.
 * @param {{
 *   halo_up: () => Promise<boolean>,
 *   read_page: () => Promise<string | null>,
 *   take: (jobs: import('./jobs.js').Job[]) => Promise<void>,
 *   every?: number
 * }} options
 */
export const make_link = ({
  halo_up,
  read_page,
  take,
  every = MS_PER_MINUTE
}) => {
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null
  const tick = async () => {
    if (!(await halo_up())) return 'halo down'
    const page = await read_page()
    const jobs = page ? waiting_jobs(page) : []
    if (jobs.length) await take(jobs)
    return `${jobs.length} waiting`
  }
  return {
    tick,
    start: (log = console.info) => {
      const run = () => tick().then(log, error => log(`link: ${error.message}`))
      run()
      timer = setInterval(run, every)
    },
    stop: () => {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}
