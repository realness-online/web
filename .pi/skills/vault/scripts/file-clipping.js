#!/usr/bin/env node
/**
 * v5: file one clipping by asking Jev for its folder, kind, and tag, then
 * writing the frontmatter and moving the note into `Resources/<folder>/`.
 */
import { mkdir, readdir, readFile as read_file, rename, writeFile as write_file } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath as file_url_to_path, pathToFileURL as path_to_file_url } from 'node:url'

const VAULT_ROOT = resolve(dirname(file_url_to_path(import.meta.url)), '../../..', 'vault')
const JEV_ENDPOINT = 'https://openrouter.ai/api/v1/systemone'
const JEV_MODEL = '~typesafe/jev-latest'
const CONFIDENCE_FLOOR = 0.75

const KINDS = {
  article: 'A written article, essay, or blog post',
  tool: 'A tool, library, or app page',
  product: 'A product or service page',
  media: 'Video, audio, image, or other media',
  discussion: 'A forum thread, chat, or discussion',
  docs: 'Reference documentation or a specification'
}

const AREA_TAGS = {
  AI: 'Artificial intelligence and machine learning',
  Art: 'Visual art and artists',
  Design: 'Design practice and interfaces',
  Engineering: 'Software and hardware engineering',
  Finance: 'Money, markets, and investing',
  Health: 'Health and fitness',
  'Interview Prep': 'Job interviews and study',
  Life: 'Personal life and habits',
  Manufacturing: 'Making physical things',
  Math: 'Mathematics',
  'Mechanical Keyboard': 'Mechanical keyboards',
  Music: 'Music and audio',
  Tutor: 'Tutoring and learning',
  Writing: 'Writing craft and publishing'
}

const split_note = text => {
  const lines = text.split('\n')
  if (lines[0] !== '---') throw new Error('clipping has no frontmatter')
  const end = lines.indexOf('---', 1)
  if (end === -1) throw new Error('clipping frontmatter has no closing ---')
  return { front: lines.slice(1, end), body: lines.slice(end + 1).join('\n') }
}

const front_value = (front, key) => {
  const line = front.find(item => item.startsWith(`${key}:`))
  if (!line) return ''
  return line
    .slice(key.length + 1)
    .trim()
    .replace(/^"|"$/g, '')
}

const tags_of = front => {
  const at = front.findIndex(line => /^tags:/.test(line))
  if (at === -1) return []
  const inline = front[at].slice(5).trim()
  if (inline.startsWith('[')) {
    return inline
      .slice(1, -1)
      .split(',')
      .map(item => item.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean)
  }
  const tags = []
  for (let i = at + 1; i < front.length && /^\s+-\s*/.test(front[i]); i++)
    tags.push(front[i].replace(/^\s+-\s*/, '').replace(/^["']|["']$/g, ''))
  return tags
}

const with_filing = (text, kind, tag) => {
  const { front, body } = split_note(text)
  const tags = [...new Set(['clippings', tag, ...tags_of(front)])]
  const tags_at = front.findIndex(line => /^tags:/.test(line))
  const without_tags = front.filter((line, at) => {
    if (tags_at === -1) return true
    if (at === tags_at) return false
    return !(at > tags_at && /^\s+-\s*/.test(line))
  })
  const without_kind = without_tags.filter(line => !line.startsWith('kind:'))
  without_kind.push('tags:', ...tags.map(name => `  - "${name}"`), `kind: ${kind}`)
  return `---\n${without_kind.join('\n')}\n---\n${body}`
}

const walk_folders = async vault => {
  const resources = join(vault, 'Resources')
  const found = []
  const each = async dir => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      if (entry.name === 'GitHub Stars') continue
      const abs = join(dir, entry.name)
      const notes = (await readdir(abs)).some(name => name.endsWith('.md'))
      if (notes) found.push(relative(resources, abs).split('\\').join('/'))
      await each(abs)
    }
  }
  await each(resources)
  if (!found.length) throw new Error('no Resources folders with notes')
  return found.sort()
}

const clip_text = (text, front) => {
  const { body } = split_note(text)
  const title = front_value(front, 'title')
  const source = front_value(front, 'source')
  const clean = body
    .split('\n')
    .filter(line => !/^\s*favicon:/.test(line))
    .join('\n')
  return { title, text: [source, clean].filter(Boolean).join('\n').slice(0, 2500) }
}

/**
 * POST one classification request to Jev and return its answer map.
 * @param {{ state: Record<string, unknown>, questions: Record<string, unknown> }} request
 * @param {{ endpoint?: string, api_key?: string, model?: string, fetcher?: typeof fetch }} [options]
 */
export const ask_jev = async (
  request,
  {
    endpoint = process.env.JEV_URL ?? JEV_ENDPOINT,
    api_key = process.env.OPENROUTER_API_KEY?.trim(),
    model = process.env.JEV_MODEL ?? JEV_MODEL,
    fetcher = fetch
  } = {}
) => {
  if (!api_key) throw new Error('OPENROUTER_API_KEY is not set')
  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${api_key}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ model, ...request }),
    signal: AbortSignal.timeout(60_000)
  })
  if (!response.ok) throw new Error(`Jev HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
  const body = await response.json()
  if (!body.answers) throw new Error('Jev returned no answers')
  return body.answers
}

/**
 * @param {string} file
 * @param {{ vault?: string, ask?: typeof ask_jev }} [options]
 */
export const file_clipping = async (file, { vault = VAULT_ROOT, ask = ask_jev } = {}) => {
  const source = resolve(file)
  const text = await read_file(source, 'utf8')
  const { front } = split_note(text)
  const folders = await walk_folders(vault)
  const tags = Object.keys(AREA_TAGS)
  const { title, text: state_text } = clip_text(text, front)
  const answers = await ask({
    state: { title, text: state_text },
    questions: {
      folder: {
        type: 'choice',
        instructions: 'Which vault folder fits this saved web page best?',
        criteria: Object.fromEntries(folders.map(folder => [folder, `Notes filed under Resources/${folder}`]))
      },
      kind: {
        type: 'choice',
        instructions: 'What kind of page is this?',
        criteria: KINDS
      },
      tag: {
        type: 'choice',
        instructions: 'Which area tag fits this page?',
        criteria: AREA_TAGS
      }
    }
  })
  const folder = answers.folder?.choice
  const kind = answers.kind?.choice
  if (!folders.includes(folder)) throw new Error(`Jev chose unknown folder: ${folder}`)
  if (!Object.hasOwn(KINDS, kind)) throw new Error(`Jev chose unknown kind: ${kind}`)
  const tag = answers.tag?.choice
  if (!tags.includes(tag)) throw new Error(`Jev chose unknown tag: ${tag}`)
  const updated = with_filing(text, kind, tag)
  const moved = (answers.folder?.confidence ?? 0) >= CONFIDENCE_FLOOR
  await write_file(source, updated)
  if (!moved) return { path: relative(vault, source), folder, kind, tag, moved, confidence: answers.folder.confidence }
  const destination = join(vault, 'Resources', folder, source.split('/').pop())
  await mkdir(dirname(destination), { recursive: true })
  await rename(source, destination)
  return {
    path: relative(vault, destination),
    folder,
    kind,
    tag,
    moved,
    confidence: answers.folder.confidence
  }
}

const main = async () => {
  const args = process.argv.slice(2)
  const vault_at = args.indexOf('--vault')
  const vault = vault_at === -1 ? VAULT_ROOT : resolve(args[vault_at + 1])
  const file = args.find(
    (arg, at) => !arg.startsWith('--') && (vault_at === -1 || (at !== vault_at && at !== vault_at + 1))
  )
  if (!file) throw new Error('usage: file-clipping.js <clipping.md> [--vault <vault>]')
  const result = await file_clipping(file, { vault })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

if (process.argv[1] && import.meta.url === path_to_file_url(resolve(process.argv[1])).href)
  main().catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
