import { item_html } from '#root/lib/items.js'

const STARTS_PAGE = 'vault/Sessions/terminal-starts.html'

const HEADER =
  '<!doctype html>\n<meta charset="utf-8">\n<title>Terminal starts</title>\n'

/**
 * Times one terminal open, from its first startup event to its first output,
 * stage by stage; `page_ms` counts from page load.
 * A start that saw no halo stage was warm and gives no row.
 * @param {{ clock?: () => number, now?: () => Date }} [options]
 */
export const start_timing = ({
  clock = () => performance.now(),
  now = () => new Date()
} = {}) => {
  /** @type {Record<string, number>} */
  const stages = {}
  let cold = false
  let actor = ''
  /** @type {number | null} */
  let first_output = null
  let at = new Date(0)
  let taken = false
  /** @type {number | null} */
  let opened = null
  return {
    /** @param {{ stage?: string, state?: string, ms?: number, elapsed_ms?: number, actor_id?: string, source?: string }} event */
    stage(event) {
      opened ??= clock()
      if (event.actor_id) actor = event.actor_id
      if (!event.stage || !event.state) return
      if (event.state === 'starting') {
        if (event.source !== 'terminal') cold = true
        return
      }
      const ms = event.ms ?? event.elapsed_ms
      if (typeof ms === 'number')
        stages[event.stage] = Math.round((stages[event.stage] ?? 0) + ms)
    },
    output() {
      if (first_output !== null) return
      first_output = clock()
      at = now()
    },
    /** The row, once: later calls give null. */
    take() {
      if (taken || !cold || first_output === null) return null
      taken = true
      return {
        at: at.toISOString(),
        actor,
        total_ms: Math.round(first_output - (opened ?? 0)),
        page_ms: Math.round(first_output),
        ...stages
      }
    }
  }
}

/** This page load's terminal open. */
export const page_start = start_timing()

/** The starts page with one more row; a missing page starts fresh. */
export const add_start = (page, row) =>
  `${page || HEADER}${item_html('terminal-start', row)}`

/**
 * Append one row to the person's starts page.
 * @param {Record<string, string | number>} row
 * @param {{ owner?: string, store?: { url: Function, fetch_file: Function, upload: Function } | null }} where
 */
export const save_start = async (row, { owner, store }) => {
  if (!owner || !store) return null
  const path = `people/${owner}/${STARTS_PAGE}`
  const page = await store
    .url(path)
    .then(address => store.fetch_file(address))
    .then(response => (response.ok ? response.text() : ''))
    .catch(() => '')
  const html = add_start(page, row)
  await store.upload(path, html, { contentType: 'text/html' })
  return path
}
