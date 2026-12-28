/** @typedef {import('@/types').PersonQuery} PersonQuery */
/** @typedef {import('@/types').Item} Item */
/** @typedef {import('@/types').Statements} Statements */

import { list, list_history_page, as_author } from '@/utils/itemid'
import { hydrate } from '@/utils/item'
import { as_directory } from '@/persistence/Directory'
import { recent_item_first, recent_number_first } from '@/utils/sorting'
import { Statements as statements_storage } from '@/persistence/Storage'
import { ref, inject, onMounted as mounted, nextTick as tick } from 'vue'
const links = ['http://', 'https://']
/** How many of the oldest loaded statements can pull the next page. */
const PAGE_AHEAD_COUNT = 5
const my_statements = ref(/** @type {Item[]} */ ([]))
const statements = ref(/** @type {Item[] | null} */ (null))
/**
 * Authors with a history page in flight. A day of the feed can bring several
 * thoughts into view in the same frame, and each one asks for the next page —
 * all of them read `viewed` before any of them writes it, so all of them fetch
 * the same page and append it again. `statements` and `authors` are shared by
 * every view, so the guard belongs beside them rather than inside `use`.
 * @type {Set<string>}
 */
const loading_pages = new Set()
const authors = ref(
  /** @type {Array<{id: import('@/types').Id, type: string, viewed: Array<string|number>}>} */
  ([])
)
/** @type {Promise<import('@/types').Item[]> | null} */
let loading_promise = null

/**
 * @param {import('@/types').Id} statement_id
 * @param {string} new_content
 * @returns {Promise<boolean>}
 */
const update_single_statement = async (statement_id, new_content) => {
  const storage_key = /** @type {import('@/types').Id} */ (
    `${localStorage.me}/statements`
  )
  const stored = localStorage.getItem(storage_key)
  if (!stored) return false
  const fragment = hydrate(stored)
  if (!fragment) return false
  const statement_el = fragment.querySelector(`[itemid="${statement_id}"]`)
  if (!statement_el) return false
  const p = statement_el.querySelector('[itemprop="statement"]')
  if (!p) return false
  p.textContent = new_content
  const section = fragment.firstElementChild
  if (!section) return false
  await new statements_storage().save(/** @type {Element} */ (section))
  return true
}

/**
 * Remove one of the signed-in person's statements from their current page.
 * @param {import('@/types').Id} statement_id
 * @returns {Promise<boolean>} false when the statement is not on that page
 */
export const remove_statement = async statement_id => {
  const stored = localStorage.getItem(`${localStorage.me}/statements`)
  const fragment = stored ? hydrate(stored) : null
  const statement_el = fragment?.querySelector(`[itemid="${statement_id}"]`)
  const section = fragment?.firstElementChild
  if (!statement_el || !section) return false
  statement_el.remove()
  await new statements_storage().save(section)
  const kept = s => s.id !== statement_id
  my_statements.value = my_statements.value.filter(kept)
  if (statements.value) statements.value = statements.value.filter(kept)
  return true
}

/**
 * A thought is a train of statements, and which end of it arrives first is
 * not something this needs to know. Matching one exact id against one exact
 * id meant a thought could show, be the oldest thing loaded, and still not
 * count — so the history behind it never opened. Anything in the oldest
 * stretch is close enough to ask for the next page.
 * @param {import('@/types').Id} author
 * @param {Statements} thought
 * @returns {boolean}
 */
const is_near_oldest = (author, thought) => {
  const current = statements.value
  if (!current) return false
  const by_recent = current
    .filter(s => author === as_author(s.id))
    .sort(recent_item_first)
  if (!by_recent.length) return false
  const tail = new Set(by_recent.slice(-PAGE_AHEAD_COUNT).map(s => s.id))
  return thought.some(stmt => tail.has(stmt.id))
}

/**
 * @param {import('@/types').Id} author
 */
const load_next_statements_page = async author => {
  const author_obj = authors.value.find(relation => relation.id === author)
  if (!author_obj) return
  if (loading_pages.has(author)) return
  loading_pages.add(author)
  try {
    const dir = await as_directory(
      /** @type {import('@/types').Id} */ (`${author_obj.id}/statements`)
    )
    if (!dir) return
    const next = [...dir.items]
      .filter(page => Number.isFinite(Number(page)))
      .sort(recent_number_first)
      .filter(page => !author_obj.viewed.some(v => String(v) === String(page)))
      .shift()
    if (!next) return
    const next_statements = await list_history_page(
      /** @type {import('@/types').Id} */ (
        `${author_obj.id}/statements/${next}`
      )
    )
    author_obj.viewed.push(next)
    const current = statements.value ?? []
    const seen = new Set(current.map(item => item.id))
    statements.value = [
      ...current,
      ...next_statements.filter(item => !seen.has(item.id))
    ]
  } finally {
    loading_pages.delete(author)
  }
}

/**
 * @param {Statements} thought
 */
const statement_shown = async thought => {
  const author = /** @type {import('@/types').Id | null} */ (
    as_author(thought[thought.length - 1]?.id)
  )
  if (!author) return
  if (!is_near_oldest(author, thought)) return
  await load_next_statements_page(author)
}

export const use = () => {
  const sync_element = /** @type {import('vue').Ref<HTMLElement|null>|null} */ (
    inject('sync_element', null)
  )

  /**
   * @param {PersonQuery} query
   */
  const for_person = async query => {
    const statement_id = /** @type {import('@/types').Id} */ (
      `${query.id}/statements`
    )
    const their_statements = await list(statement_id)
    if (statements.value) {
      const existing_ids = new Set(statements.value.map(s => s.id))
      const new_only = their_statements.filter(s => !existing_ids.has(s.id))
      statements.value = [...statements.value, ...new_only]
    } else statements.value = their_statements
    const existing = authors.value.find(a => a.id === query.id)
    if (existing) existing.viewed = ['index']
    else
      authors.value.push({
        id: query.id,
        type: 'person',
        viewed: ['index']
      })
  }

  const save = async statement => {
    if (!statement) return
    const ts = new Date().getTime()
    const post = /** @type {Item & {statement: string}} */ ({
      id: /** @type {import('@/types').Id} */ (
        `${localStorage.me}/statements/${ts}`
      ),
      type: 'thoughts',
      statement: statement.trim()
    })
    if (!statement || links.some(link => statement.includes(link))) return
    my_statements.value.push(post)
    if (statements.value) statements.value = [...statements.value, post]
    await tick()
    const scope = sync_element?.value ?? document
    const section = scope.querySelector(
      `[itemid="${localStorage.me}/statements"]`
    )
    if (section)
      await new statements_storage().save(/** @type {Element} */ (section))
  }

  /**
   * @param {import('@/types').Id} statement_id
   * @param {string} new_content
   */
  const update_statement = async (statement_id, new_content) => {
    const ok = await update_single_statement(statement_id, new_content)
    if (!ok) return
    const patch = s =>
      s.id === statement_id ? { ...s, statement: new_content } : s
    my_statements.value = my_statements.value.map(patch)
    if (statements.value) statements.value = statements.value.map(patch)
  }

  mounted(async () => {
    const statements_id = /** @type {import('@/types').Id} */ (
      `${localStorage.me}/statements`
    )
    const thoughts_id = /** @type {import('@/types').Id} */ (
      `${localStorage.me}/thoughts`
    )
    const promise = loading_promise || list(statements_id)
    if (!loading_promise) loading_promise = promise
    let loaded = await promise
    if (loaded.length === 0) {
      const legacy = await list(thoughts_id)
      if (legacy.length) {
        /** @typedef {Item & { statement?: string, thought?: string }} Legacy_Item */
        const migrated = /** @type {Item[]} */ (
          legacy.map(
            /** @param {Legacy_Item} item */
            item => ({
              ...item,
              id: /** @type {import('@/types').Id} */ (
                String(item.id).replace('/thoughts/', '/statements/')
              ),
              statement: item.statement ?? item.thought ?? ''
            })
          )
        )
        const section = document.createElement('section')
        section.setAttribute('itemscope', '')
        section.setAttribute('itemid', statements_id)
        migrated.forEach(
          /** @param {{id: string, statement?: string}} item */
          item => {
            const div = document.createElement('div')
            div.setAttribute('itemscope', '')
            div.setAttribute('itemid', item.id)
            div.setAttribute('itemprop', 'statements')
            const p = document.createElement('p')
            p.setAttribute('itemprop', 'statement')
            p.textContent = item.statement ?? ''
            div.appendChild(p)
            section.appendChild(div)
          }
        )
        await new statements_storage().save(section)
        loaded = migrated
      }
    }
    my_statements.value = loaded
    if (loading_promise === promise) loading_promise = null
    const existing_me = authors.value.find(a => a.id === localStorage.me)
    if (!existing_me)
      authors.value.push({
        id: /** @type {import('@/types').Id} */ (localStorage.me),
        type: 'person',
        viewed: ['index']
      })
  })

  return {
    authors,
    statements,
    my_statements,
    for_person,
    save,
    statement_shown,
    update_statement
  }
}

import {
  as_thoughts as rulebook_as_thoughts,
  thoughts_sort as rulebook_thoughts_sort,
  slot_key as rulebook_slot_key,
  poster_thought_overlay_pairs as rulebook_poster_thought_overlay_pairs
} from '@realness.online/thoughts'

/** @type {(statements: Item[]) => Statements[]} */
export const as_thoughts = /** @type {any} */ (rulebook_as_thoughts)

/** @type {(first: Statements, second: Statements) => number} */
export const thoughts_sort = rulebook_thoughts_sort

/** @type {(slot: Statements | Item) => string} */
export const slot_key = rulebook_slot_key

/** @type {(day_items: Array<Statements | Item>) => { merged_thought_keys: Set<string>, poster_to_thought: Map<string, Statements> }} */
export const poster_thought_overlay_pairs = /** @type {any} */ (
  rulebook_poster_thought_overlay_pairs
)
