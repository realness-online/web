/**
 * remember's session index on the sync server: turns parsed from a person's
 * synced session pages, ranked with FTS5. Small vaults build it whole; large
 * vaults answer from the newest pages first and finish the full index beside
 * the request.
 */
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync as gunzip_sync } from 'node:zlib'

const PREFIX = owner => `people/${owner}/vault/Sessions/`
const SESSION_FILE = /^(?!.*\.writer-)(?!.*\.conflict\.).*\.html(?:\.gz)?$/
const GZIP = 0x1f8b
const RECENT_FILES = 32
const RECENT_BATCH = 8
const FULL_BATCH = 16
const FULL_INLINE = 64
const MAX_TEXT_CHARS = 4000
const SNIPPET = 220
const BEFORE = 80
const AFTER = 140
const LIMIT = 10
const DECISION_LIMIT = 40
const TOKENIZE = `unicode61 remove_diacritics 2 tokenchars '_'`
const OPEN = '\u0001'
const CLOSE = '\u0002'
const STOP_WORDS = new Set(
  `a an and are as at be but by can did do does for from had has have how i if in is it its me my not of on or our so that the their them then there these they this to was we were what when where which who why will with you your`.split(
    ' '
  )
)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
const unescape = text =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name])

const text_of = body =>
  (body.length > 1 && body.readUInt16BE(0) === GZIP
    ? gunzip_sync(body)
    : body
  ).toString('utf8')

const ARTICLE =
  /<article\b[^>]*itemtype="\/sessions\/message"[^>]*>([\s\S]*?)<\/article>/g
const SESSION_ARTICLE =
  /<article\b[^>]*itemtype="\/sessions\/session"[^>]*>([\s\S]*?)<\/article>/
const TIMESTAMP = /<span itemprop="timestamp">([^<]+)<\/span>/
const ROLE = /<span itemprop="role">([^<]+)<\/span>/
const CWD = /<span itemprop="cwd">([^<]+)<\/span>/
const PRE_CONTENT = /<pre itemprop="content">([\s\S]*?)<\/pre>/
const SPAN_CONTENT = /<span itemprop="content">([\s\S]*?)<\/span>/
const PRE_TEXT = /<pre itemprop="text">([\s\S]*?)<\/pre>/g

const terms_of = query => {
  const words = String(query)
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(word => word.length > 1 && !STOP_WORDS.has(word))
  return [...new Set(words)]
}

const match_of = (query, partial = true) => {
  const terms = terms_of(query)
  if (!terms.length) return null
  if (partial) terms[terms.length - 1] += '*'
  return terms.map(term => `"${term.replace(/"/g, '')}"`).join(' OR ')
}

/** Strip the browser chat's saved context JSON from in front of a user turn. */
const user_text = text => {
  if (!text.startsWith('{')) return text
  let depth = 0
  let quoted = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') quoted = true
    else if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) {
        if (text.startsWith('\n\n', i + 1)) return text.slice(i + 3).trim()
        try {
          const context = JSON.parse(text.slice(0, i + 1))
          if (typeof context?.text === 'string') return context.text
        } catch {}
        return text
      }
    }
  }
  return text
}

const content_of = article => {
  const direct =
    article.match(PRE_CONTENT)?.[1] ?? article.match(SPAN_CONTENT)?.[1]
  if (direct) return unescape(direct)
  const parts = [...article.matchAll(PRE_TEXT)].map(match => unescape(match[1]))
  return parts.join('\n')
}

/** One session page's user and assistant messages, paired into turns. */
const session_turns = (name, html) => {
  const session_id = name.replace(/\.html(?:\.gz)?$/, '')
  const header = html.match(SESSION_ARTICLE)?.[1] ?? ''
  const project = unescape(header.match(CWD)?.[1] ?? '')
  const turns = []
  /** @type {{ index: number, ts: string, text: string, answer: string } | null} */
  let pending = null
  let index = 0
  const flush = () => {
    if (!pending) return
    const text = [pending.text, pending.answer]
      .filter(Boolean)
      .join('\n')
      .trim()
    if (text)
      turns.push({
        turn_id: `${session_id}-${pending.index}`,
        session_id,
        session_file: `vault/Sessions/${name}`,
        project,
        ts: pending.ts,
        text: text.slice(0, MAX_TEXT_CHARS)
      })
    pending = null
  }
  for (const match of html.matchAll(ARTICLE)) {
    const [, body] = match
    const ts = body.match(TIMESTAMP)?.[1] ?? ''
    const role = body.match(ROLE)?.[1] ?? ''
    if (!ts || (role !== 'user' && role !== 'assistant')) continue
    const text = content_of(body)
    if (role === 'user') {
      flush()
      pending = {
        index: index++,
        ts,
        text: user_text(text.trim()),
        answer: ''
      }
      continue
    }
    if (!text.trim()) continue
    if (pending) {
      pending.answer = pending.answer
        ? `${pending.answer}\n${text.trim()}`
        : text.trim()
      continue
    }
    turns.push({
      turn_id: `${session_id}-${index++}`,
      session_id,
      session_file: `vault/Sessions/${name}`,
      project,
      ts,
      text: text.trim().slice(0, MAX_TEXT_CHARS)
    })
  }
  flush()
  return turns
}

const open_index = () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE turn (
      turn_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      session_file TEXT NOT NULL,
      project TEXT NOT NULL,
      ts TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX turn_by_file ON turn(session_file);
    CREATE VIRTUAL TABLE turn_fts USING fts5(
      text,
      content = 'turn',
      content_rowid = 'rowid',
      tokenize = "${TOKENIZE}"
    );
    CREATE TRIGGER turn_ai AFTER INSERT ON turn BEGIN
      INSERT INTO turn_fts(rowid, text) VALUES (new.rowid, new.text);
    END;
    CREATE TRIGGER turn_ad AFTER DELETE ON turn BEGIN
      INSERT INTO turn_fts(turn_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
    END;
  `)
  return db
}

const snippet_around = (text, terms) => {
  const lower = text.toLowerCase()
  let at = -1
  let length = 0
  for (const term of terms) {
    const found = lower.indexOf(term)
    if (found >= 0 && (at < 0 || found < at)) {
      at = found
      const { length: term_length } = term
      length = term_length
    }
  }
  if (at < 0) return text.replace(/\s+/g, ' ').slice(0, SNIPPET)
  const start = Math.max(0, at - BEFORE)
  const end = Math.min(text.length, at + length + AFTER)
  const body = text.slice(start, end).replace(/\s+/g, ' ')
  return `${start ? '…' : ''}${body}${end < text.length ? '…' : ''}`
}

/**
 * Ranked turns from the word index.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} query
 * @param {{ limit?: number, project?: string, since?: string, exclude_session?: string }} options */
const query_turns = (db, query, options) => {
  const { limit = LIMIT, project, since, exclude_session } = options
  const match = match_of(query)
  if (!match) return []
  const where = ['turn_fts MATCH ?']
  /** @type {Array<string | number>} */
  const args = [match]
  if (project) {
    where.push('t.project LIKE ?')
    args.push(`%${project}%`)
  }
  if (since) {
    where.push('t.ts >= ?')
    args.push(since)
  }
  if (exclude_session) {
    where.push('t.session_id != ?')
    args.push(exclude_session)
  }
  args.push(limit)
  return db
    .prepare(
      `SELECT t.turn_id, t.session_id, t.session_file, t.project, t.ts,
        snippet(turn_fts, 0, ?, ?, ' ... ', 24) AS snippet
       FROM turn_fts JOIN turn t ON t.rowid = turn_fts.rowid
       WHERE ${where.join(' AND ')}
       ORDER BY bm25(turn_fts), t.ts DESC LIMIT ?`
    )
    .all(OPEN, CLOSE, ...args)
    .map(row => ({
      turn_id: String(row.turn_id),
      session_id: String(row.session_id),
      session_file: String(row.session_file),
      project: String(row.project),
      ts: String(row.ts),
      text: String(row.snippet ?? '')
        .replaceAll(OPEN, '**')
        .replaceAll(CLOSE, '**')
    }))
}

/**
 * A person's session index over sync storage.
 * @param {{ storage: { walk_meta: Function, get: Function }, owner: string }} options
 */
export const session_index = ({ storage, owner }) => {
  const prefix = PREFIX(owner)
  const db = open_index()
  /** @type {Map<string, { version?: string, updated: string }>} */
  let versions = new Map()
  let full = false
  /** @type {Promise<void> | null} */
  let updating = null

  const listing = async () => {
    const listed = await storage.walk_meta(prefix).catch(() => ({}))
    return Object.entries(listed).filter(
      ([name, info]) => SESSION_FILE.test(name) && info?.version
    )
  }

  const read_turns = async name => {
    const page = await storage.get(`${prefix}${name}`).catch(() => null)
    return page ? session_turns(name, text_of(page.body)) : []
  }

  const read_batch = async (names, width) => {
    const out = []
    for (let at = 0; at < names.length; at += width) {
      const batch = names.slice(at, at + width)
      // eslint-disable-next-line no-await-in-loop -- one batch in memory at a time
      const loaded = await Promise.all(batch.map(name => read_turns(name)))
      batch.forEach((name, i) => out.push([name, loaded[i]]))
    }
    return out
  }

  const drop_file = db.prepare('DELETE FROM turn WHERE session_file = ?')
  const insert = db.prepare(
    'INSERT INTO turn(turn_id, session_id, session_file, project, ts, text) VALUES (?, ?, ?, ?, ?, ?)'
  )

  const put_file = (name, turns) => {
    const file = `vault/Sessions/${name}`
    drop_file.run(file)
    for (const turn of turns)
      insert.run(
        turn.turn_id,
        turn.session_id,
        turn.session_file,
        turn.project,
        turn.ts,
        turn.text
      )
  }

  const build_full = async () => {
    const listed = await listing()
    const changed = listed
      .filter(([name, info]) => versions.get(name)?.version !== info.version)
      .map(([name]) => name)
    const removed = [...versions.keys()].filter(
      name => !listed.some(([name_now]) => name_now === name)
    )
    for (const name of removed) {
      drop_file.run(`vault/Sessions/${name}`)
      versions.delete(name)
    }
    const batches = await read_batch(changed, FULL_BATCH)
    for (const [name, turns] of batches) put_file(name, turns)
    versions = new Map(
      listed.map(([name, info]) => [
        name,
        { version: info.version, updated: info.updated }
      ])
    )
    full = true
  }

  const start_full = () => {
    if (!updating)
      updating = build_full().finally(() => {
        updating = null
      })
    return updating
  }

  /** @param {{ limit?: number, project?: string, since?: string, exclude_session?: string }} options */
  const recent_search = async (listing_now, query, options) => {
    const { limit = LIMIT } = options
    const terms = terms_of(query)
    if (!terms.length) return []
    const newest = [...listing_now]
      .sort((a, b) => String(b[1].updated).localeCompare(String(a[1].updated)))
      .slice(0, RECENT_FILES)
      .map(([name]) => name)
    const read = await read_batch(newest, RECENT_BATCH)
    const hits = []
    for (const [, turns] of read)
      for (const turn of turns) {
        if (options.project && !turn.project.includes(options.project)) continue
        if (options.since && turn.ts < options.since) continue
        if (
          options.exclude_session &&
          turn.session_id === options.exclude_session
        )
          continue
        const lower = turn.text.toLowerCase()
        const matched = terms.filter(term => lower.includes(term))
        if (!matched.length) continue
        hits.push({
          ...turn,
          score: matched.length,
          text: snippet_around(turn.text, matched)
        })
      }
    return hits
      .sort(
        (a, b) => b.score - a.score || String(b.ts).localeCompare(String(a.ts))
      )
      .slice(0, Number(limit))
      .map(({ score, ...hit }) => hit)
  }

  return {
    /** @param {{ limit?: number, project?: string, since?: string, exclude_session?: string }} [options] */
    async search(query, options = {}) {
      const limit = Number(options.limit ?? LIMIT)
      const filters = { ...options, limit }
      if (full) {
        await start_full()
        return query_turns(db, query, filters)
      }
      const listed = await listing()
      if (listed.length <= FULL_INLINE) {
        await start_full()
        return query_turns(db, query, filters)
      }
      const recent = await recent_search(listed, query, filters)
      if (recent.length) {
        void start_full().catch(() => {})
        return recent
      }
      await start_full()
      return query_turns(db, query, filters)
    },
    /** Turns from the indexed sessions that mention a plan. */
    async touching(patterns, limit = 5) {
      await start_full()
      const where = patterns.map(() => 't.text LIKE ?').join(' OR ')
      return db
        .prepare(
          `SELECT t.session_file AS file, max(t.ts) AS ts, count(*) AS turns
           FROM turn t WHERE ${where}
           GROUP BY t.session_id ORDER BY ts DESC LIMIT ?`
        )
        .all(...patterns.map(pattern => `%${pattern}%`), limit)
        .map(row => ({
          file: String(row.file),
          ts: String(row.ts),
          turns: Number(row.turns)
        }))
    },
    /** The last turns of one session, newest last. */
    async last_turns(session_file, limit = 3) {
      await start_full()
      return db
        .prepare(
          `SELECT ts, text FROM turn WHERE session_file = ? ORDER BY ts DESC LIMIT ?`
        )
        .all(session_file, limit)
        .map(row => ({ ts: String(row.ts), text: String(row.text) }))
        .reverse()
    },
    /** Decision-like turns from sessions touching a plan. */
    async decision_turns(patterns, words, limit = DECISION_LIMIT) {
      await start_full()
      const where = patterns.map(() => 't.text LIKE ?').join(' OR ')
      return db
        .prepare(
          `SELECT t.ts, t.text, t.session_file AS file FROM turn t
           WHERE ${where} ORDER BY t.ts DESC LIMIT ?`
        )
        .all(...patterns.map(pattern => `%${pattern}%`), limit)
        .map(row => ({
          ts: String(row.ts),
          text: String(row.text),
          file: String(row.file)
        }))
        .filter(row => words.test(row.text.split('\n')[0].trim()))
    },
    async stats() {
      if (!full) await start_full()
      const row = db
        .prepare(
          'SELECT count(*) AS turns, count(DISTINCT session_id) AS sessions FROM turn'
        )
        .get()
      return {
        turns: Number(row?.turns ?? 0),
        sessions: Number(row?.sessions ?? 0)
      }
    }
  }
}
