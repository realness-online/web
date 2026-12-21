import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
  utimes
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'

const author = '/+15550001111'

/** Make a vault file an item, the way the apps command does. */
const add = async (vault, path, type = 'articles') => ({
  id: await mint_item(vault, path, { author, type })
})
import { mint_item } from '../../src/publish/sources.js'
import { write_app, read_app } from '../../src/publish/sources.js'
import {
  build_app,
  engine,
  renderer_path as example
} from '../../src/publish/view.js'

const scratch = new URL('../../../../artifacts/realness/apps/', import.meta.url)
  .pathname

/** A harness root: a vault of one note, one app, and the example checkout. */
async function harness(name, note, app) {
  await mkdir(scratch, { recursive: true })
  const root = await mkdtemp(join(scratch, `view-${name}-`))
  const vault = join(root, 'vault')
  await mkdir(vault, { recursive: true })
  await writeFile(join(vault, 'note.md'), note)
  const source = await add(vault, 'note.md')
  await write_app(join(root, 'apps', app.type), {
    id: 'a-0123456789ab',
    ...app,
    vault: '../../vault',
    sources: [{ id: source.id, slug: 'note' }]
  })
  await writeFile(
    join(root, 'apps', app.type, 'site.json'),
    `${JSON.stringify({ name: 'Test', tagline: '', url: '', description: '', poster: 'example.svg' }, null, 2)}\n`
  )
  await mkdir(join(root, 'node_modules'), { recursive: true })
  return root
}

it('an outdated renderer is refused instead of silently rendering plans as a blog', async () => {
  const root = await harness('old-engine', '# Hello\n', { type: 'projects' })
  try {
    const old = join(root, 'old-engine')
    await mkdir(old)
    await writeFile(join(old, 'build.js'), '')
    await assert.rejects(engine(root, old), /outdated renderer/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a blog app renders a selected vault note with its own microdata', async () => {
  const root = await harness('blog', '# Hello\n\nBody text.\n', {
    type: 'blog'
  })
  try {
    const built = await build_app(root, 'blog', { example })
    const page = await readFile(join(built.dist, 'blog/note.html'), 'utf8')
    assert.match(page, /<article itemscope/)
    assert.match(page, /Body text\./)
    const { id } = built.sources[0]
    assert.ok(page.includes(`itemid="${id}"`))
    assert.equal(
      await readFile(join(built.dist, id.slice(1), 'index.html'), 'utf8'),
      page
    )
    const source = await readFile(join(root, 'vault/note.md'), 'utf8')
    assert.ok(source.includes(`itemid: "${id}"`))
    assert.doesNotMatch(
      page,
      /data-diagrams/,
      'a page without a diagram is never held back'
    )
    assert.ok(existsSync(join(built.dist, 'sitemap.xml')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a blog builds with a custom poster supplied by its static overlay', async () => {
  const root = await harness('poster', '# Hello\n', { type: 'blog' })
  try {
    const app = join(root, 'apps/blog')
    await mkdir(join(app, 'static/posters'), { recursive: true })
    const poster =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><title>Custom portrait</title><rect width="100" height="100" fill="red"/></svg>'
    await writeFile(join(app, 'static/posters/custom.svg'), poster)
    await writeFile(
      join(app, 'site.json'),
      JSON.stringify({ name: 'Test', url: '', poster: 'custom.svg' })
    )
    const built = await build_app(root, 'blog', { example })
    assert.equal(
      await readFile(join(built.dist, 'posters/custom.svg'), 'utf8'),
      poster
    )
    assert.match(
      await readFile(join(built.dist, 'index.html'), 'utf8'),
      /\/og\/custom\.jpg/
    )
    assert.ok(existsSync(join(built.dist, 'og/custom.jpg')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('an explicitly selected asset overrides an example asset with the same path', async () => {
  const root = await harness('asset-overlay', '# Hello\n', { type: 'blog' })
  try {
    const poster =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="blue"/></svg>'
    await writeFile(join(root, 'vault/portrait.svg'), poster)
    const asset = await add(join(root, 'vault'), 'portrait.svg', 'diagrams')
    const app_dir = join(root, 'apps/blog')
    const app = await read_app(app_dir)
    await write_app(app_dir, {
      ...app,
      assets: [{ id: asset.id, path: 'posters/example.svg' }]
    })
    const built = await build_app(root, 'blog', { example })
    assert.equal(
      await readFile(join(built.dist, 'posters/example.svg'), 'utf8'),
      await readFile(join(root, 'vault/portrait.svg'), 'utf8')
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('an Obsidian cardlink fences renders as one link card, not source text', async () => {
  const note = [
    '# Card',
    '',
    '```cardlink',
    'url: https://example.com/a-post',
    'title: "A Post & More"',
    'description: "What it says"',
    'halo: example.com',
    'favicon: https://example.com/favicon.svg',
    'image: https://example.com/og.png',
    '```',
    '',
    'After the card.',
    ''
  ].join('\n')
  const root = await harness('card', note, { type: 'blog' })
  try {
    const built = await build_app(root, 'blog', { example })
    const page = await readFile(join(built.dist, 'blog/note.html'), 'utf8')
    assert.match(
      page,
      /<a itemprop="url" href="https:\/\/example\.com\/a-post">/
    )
    assert.match(page, /<strong itemprop="name">A Post &amp; More<\/strong>/)
    assert.match(page, /<span itemprop="provider">example\.com<\/span>/)
    assert.match(page, /itemprop="image" src="https:\/\/example\.com\/og\.png"/)
    assert.doesNotMatch(
      page,
      /cardlink/,
      'the fence itself never reaches the page'
    )
    assert.match(page, /After the card\./)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a plans app renders a plan with its diagram rules and covers', async () => {
  const plan =
    '# P\n\n```mermaid\nflowchart LR\n  a["a"] --> b["b"]\n```\n\n## Notes\n'
  const root = await harness('plans', plan, { type: 'projects' })
  try {
    const built = await build_app(root, 'projects', { example })
    const page = await readFile(join(built.dist, 'blog/note.html'), 'utf8')
    const css = await readFile(join(built.dist, 'plans.css'), 'utf8')
    const covers = await readFile(
      join(built.dist, 'scripts/plan-covers.js'),
      'utf8'
    )
    assert.match(page, /<pre class="mermaid">/)
    assert.match(page, /\/scripts\/plan-covers\.js/)
    assert.match(css, /figure:has\(> pre\.mermaid\)/)
    assert.match(css, /tr:has\(del\)/)
    assert.match(covers, /cloneNode\(true\)/)
    assert.match(page, /data-site="projects"/)
    assert.match(page, /href="\/plans\.css"/)
    assert.match(
      page,
      /<html lang="en" data-site="projects" data-diagrams="pending">/,
      'the body hides until the diagram is drawn'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('plans index orders sources by modification time, not selection order', async () => {
  const root = await harness('sort', '# Older\n', { type: 'projects' })
  try {
    const vault = join(root, 'vault')
    const older = (await read_app(join(root, 'apps/projects'))).sources[0]
    await writeFile(join(vault, 'new.md'), '# Newer\n')
    const newer = await add(vault, 'new.md')
    await utimes(join(vault, 'note.md'), 1000, 1000)
    await utimes(join(vault, 'new.md'), 2000, 2000)
    await write_app(join(root, 'apps/projects'), {
      id: 'a-0123456789ab',
      type: 'projects',
      vault: '../../vault',
      sources: [
        { id: older.id, slug: 'older' },
        { id: newer.id, slug: 'newer' }
      ]
    })
    const built = await build_app(root, 'projects', { example })
    const index = await readFile(join(built.dist, 'index.html'), 'utf8')
    assert.ok(
      index.indexOf('href="/blog/newer"') < index.indexOf('href="/blog/older"')
    )
    assert.doesNotMatch(index, /<details>/)
    assert.match(index, /<template>/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('vault pages keep public and itemid routes, selected files, and survive moves', async () => {
  const root = await harness('pages', '# Note\n', { type: 'projects' })
  try {
    const vault = join(root, 'vault')
    const app_dir = join(root, 'apps/projects')
    await writeFile(
      join(vault, 'map.html'),
      '<!doctype html><html lang="en" itemscope itemtype="https://schema.org/WebPage"><head><title>Map</title><link rel="stylesheet" href="/maps/map.css"></head><body><h1>Map</h1><pre class="mermaid">flowchart LR\n a --> b</pre></body></html>'
    )
    await writeFile(join(vault, 'map.css'), 'h1 { color: var(--accent) }')
    const { id } = await add(vault, 'map.html', 'pages')
    const app = await read_app(app_dir)
    const pages = [
      {
        id,
        path: 'maps/map.html',
        files: [{ from: 'map.css', path: 'maps/map.css' }]
      }
    ]
    await write_app(app_dir, { ...app, pages })
    const built = await build_app(root, 'projects', { example })
    assert.deepEqual(
      built.sources.find(source => source.id === id),
      { id, route: '/maps/map.html' }
    )
    const html = await readFile(join(built.dist, 'maps/map.html'), 'utf8')
    assert.ok(html.includes(`itemid="${id}"`))
    assert.ok(
      existsSync(join(built.dist, 'scripts/pele.global.js')),
      'a vault-only diagram also ships Pele'
    )
    assert.equal(
      await readFile(join(built.dist, id.slice(1), 'index.html'), 'utf8'),
      html
    )
    assert.match(
      await readFile(join(built.dist, 'maps/map.css'), 'utf8'),
      /var\(--accent\)/
    )
    assert.match(
      await readFile(join(built.dist, 'sitemap.xml'), 'utf8'),
      /\/maps\/map.html/
    )
    const { rename } = await import('node:fs/promises')
    await rename(join(vault, 'map.html'), join(vault, 'moved.html'))
    assert.equal(
      await readFile(
        join(
          (await build_app(root, 'projects', { example })).dist,
          'maps/map.html'
        ),
        'utf8'
      ),
      html
    )
    await write_app(app_dir, { ...app, pages: [] })
    const dropped = await build_app(root, 'projects', { example })
    assert.equal(existsSync(join(dropped.dist, 'maps/map.html')), false)
    assert.equal(
      existsSync(join(dropped.dist, id.slice(1), 'index.html')),
      false
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('vault page files refuse traversal and public route collisions', async () => {
  const root = await harness('page-boundary', '# Note\n', { type: 'projects' })
  try {
    const vault = join(root, 'vault')
    await writeFile(
      join(vault, 'map.html'),
      '<html itemscope itemtype="https://schema.org/WebPage"></html>'
    )
    const { id } = await add(vault, 'map.html', 'pages')
    const app_dir = join(root, 'apps/projects')
    const app = await read_app(app_dir)
    for (const path of ['../map.html', 'blog/note.html', 'index.html']) {
      await write_app(app_dir, { ...app, pages: [{ id, path }] })
      await assert.rejects(
        build_app(root, 'projects', { example }),
        /unsafe path|route already used/
      )
    }
    await write_app(app_dir, {
      ...app,
      pages: [
        {
          id,
          path: 'map.html',
          files: [{ from: '../private.css', path: 'map.css' }]
        }
      ]
    })
    await assert.rejects(
      build_app(root, 'projects', { example }),
      /unsafe path/
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('a build starts from an empty tree, so a dropped source leaves no page', async () => {
  const root = await harness('empty', '# Hello\n', { type: 'blog' })
  try {
    const first = await build_app(root, 'blog', { example })
    assert.ok(existsSync(join(first.dist, 'blog/note.html')))
    await write_app(join(root, 'apps', 'blog'), {
      id: 'a-0123456789ab',
      type: 'blog',
      vault: '../../vault',
      sources: []
    })
    const second = await build_app(root, 'blog', { example })
    assert.equal(existsSync(join(second.dist, 'blog/note.html')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('e8: an app that names a palette ships that palette; the frames link it', async () => {
  const root = await harness('palette', '# Hello\n', {
    type: 'blog',
    palette: 'share-more-stories'
  })
  try {
    const built = await build_app(root, 'blog', { example })
    const palette = await readFile(join(built.dist, 'palette.css'), 'utf8')
    const color = await readFile(join(built.dist, 'color.css'), 'utf8')
    assert.match(palette, /--sky: oklch\(0\.72 0\.098 217\)/)
    assert.match(color, /--accent: var\(--sky\)/)
    const page = await readFile(join(built.dist, 'blog/note.html'), 'utf8')
    assert.match(page, /href="\/palette\.css"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('e8: an app with no palette keeps Realness', async () => {
  const root = await harness('no-palette', '# Hello\n', { type: 'blog' })
  try {
    const built = await build_app(root, 'blog', { example })
    const palette = await readFile(join(built.dist, 'palette.css'), 'utf8')
    assert.match(palette, /--chalk:/)
    assert.doesNotMatch(palette, /--sky:/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
