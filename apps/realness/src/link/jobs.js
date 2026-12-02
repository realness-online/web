import { item_html, read_items } from '#root/lib/items.js'

export const JOBS_PAGE = 'can://~/vault/Jobs/jobs.html'

/**
 * One job realness.online asks the Mac halo to run.
 * @typedef {{ id: string, kind: string, name: string, status: string, asked: string, started?: string, ended?: string, said?: string }} Job
 */

/**
 * Every job on a page, in page order.
 * @param {string} html
 * @returns {Job[]}
 */
export const read_jobs = html => /** @type {Job[]} */ (read_items(html, 'job'))

/**
 * The jobs on a page that no halo has taken yet, oldest first.
 * @param {string} html
 */
export const waiting_jobs = html =>
  read_jobs(html)
    .filter(job => job.status === 'waiting')
    .toSorted((a, b) => a.asked.localeCompare(b.asked))

/**
 * The page with one more job at its top, waiting; the link reads it next.
 * @param {string | null} html the page as read, or null when it is missing
 * @param {{ id: string, kind: string, name: string, asked: string }} job
 */
export const with_waiting_job = (html, job) =>
  jobs_page([{ ...job, status: 'waiting' }, ...(html ? read_jobs(html) : [])])

/**
 * The jobs page, one item per job.
 * @param {Job[]} jobs
 */
export const jobs_page = jobs =>
  `<!doctype html>
<html lang="en" itemscope itemtype="https://schema.org/WebPage">
<head><meta charset="utf-8" /><title>Jobs</title></head>
<body><main>
<h1 itemprop="name">Jobs</h1>
${jobs.map(job => item_html('job', job)).join('')}</main></body>
</html>
`
