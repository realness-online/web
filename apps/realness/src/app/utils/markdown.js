import documentation_md from '@/content/documentation.md?raw'
import vault_docs_md from '@/content/vault-docs.md?raw'
import changelog_md from '#root/CHANGELOG.md?raw'
import icons_svg from '#root/public/icons.svg?raw'
import { card_html } from '#root/tools/publish/renderer/static/scripts/parts.js'
import { marked } from 'marked'
import { gfmHeadingId as gfm_heading_id } from 'marked-gfm-heading-id'

marked.use(gfm_heading_id())

/** @type {Map<string, string>} */
const icon_symbol_cache = new Map()

/** @param {string} name */
const inline_icon_symbol = name => {
  if (icon_symbol_cache.has(name)) return icon_symbol_cache.get(name)

  const symbol_match = icons_svg.match(
    new RegExp(`<symbol[^>]*id="${name}"[^>]*>[\\s\\S]*?</symbol>`)
  )
  if (!symbol_match) return ''

  const [symbol] = symbol_match
  const viewbox = symbol.match(/viewBox="([^"]*)"/)?.[1] || '0 0 16 16'
  const inner = symbol.replace(/<symbol[^>]*>/, '').replace(/<\/symbol>/, '')
  const icon_class =
    name === 'animation' ? 'inline-icon animation' : 'inline-icon'
  const svg = `<svg class="${icon_class}" viewBox="${viewbox}" aria-hidden="true">${inner}</svg>`
  icon_symbol_cache.set(name, svg)
  return svg
}

/** @param {string} html */
export const inline_documentation_icons = html =>
  html.replace(
    /<svg([^>]*)><use href="\/icons\.svg#([^"]+)"><\/use><\/svg>/g,
    (_, attrs, name) => {
      const inlined = inline_icon_symbol(name)
      if (!inlined)
        return `<svg${attrs}><use href="/icons.svg#${name}"></use></svg>`
      return inlined
    }
  )

/**
 * @param {string} [content]
 * @returns {string}
 */
export const documentation_html = (content = documentation_md) =>
  inline_documentation_icons(String(marked.parse(content)))

/** @returns {string} */
export const vault_docs_html = () => documentation_html(vault_docs_md)

const CARD_BLOCK =
  /<pre><code class="language-cardlink">([\s\S]*?)<\/code><\/pre>/g
const LONE_IMAGE = /<p>(<img\b[^>]*>)<\/p>/g
const YOUTUBE =
  /^https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]+)/

/** The YouTube video id in a saved link, or blank for another address. */
const youtube_id = src => YOUTUBE.exec(src)?.[1] ?? ''

/** A YouTube watch link saved as an image shows its thumbnail. */
const image_src = html =>
  html.replace(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/g, (tag, src) => {
    const id = youtube_id(src)
    return id
      ? tag.replace(src, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`)
      : tag
  })

/** Obsidian cardlink fences become link cards, not code. */
const link_cards = html =>
  html.replace(CARD_BLOCK, (block, code) => card_html(plain(code)) ?? block)

/** A paragraph holding only an image becomes a plate, or a video frame. */
const plates = html =>
  html.replace(LONE_IMAGE, (_, img) => {
    const src = /\bsrc="([^"]*)"/.exec(img)?.[1] ?? ''
    const id = youtube_id(src)
    if (id) {
      const alt = /\balt="([^"]*)"/.exec(img)?.[1]
      const title = alt || 'Video'
      return `<figure class="plate video"><iframe src="https://www.youtube.com/embed/${id}" title="${title}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></figure>`
    }
    const caption = /\btitle="([^"]*)"/.exec(img)?.[1] ?? ''
    const shown = img.replace(/\s+title="[^"]*"/, '')
    return `<figure class="plate">${shown}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`
  })

/**
 * Render our own first-party markdown (legal pages, etc.) to HTML.
 * @param {string} content
 * @returns {string}
 */
export const markdown_html = content =>
  open_external_links(
    image_src(plates(link_cards(documentation_html(content))))
  )

/**
 * @param {string} html
 * @returns {string}
 */
const open_external_links = html =>
  html.replace(
    /<a (?![^>]*\btarget=)([^>]*\bhref="https?:\/\/[^"]*"[^>]*)>/g,
    '<a $1 target="_blank" rel="noopener">'
  )

const CODE_BLOCK =
  /<pre><code class="language-([\w-]+)">([\s\S]*?)<\/code><\/pre>/g
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

/** The text shiki reads, from the entities marked escaped. */
const plain = code =>
  code.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name])

/**
 * Fenced code keeps its colors: a note's blocks become themed spans, the way
 * the published plans page drew them. Mermaid stays text for diagrams.js.
 * @param {string} html
 * @returns {Promise<string>}
 */
export const highlight_code = async html => {
  const blocks = [...html.matchAll(CODE_BLOCK)].filter(
    ([, language]) => language !== 'mermaid'
  )
  if (!blocks.length) return html
  const { codeToHtml } = await import('shiki')
  const drawn = await Promise.all(
    blocks.map(([, language, code]) =>
      codeToHtml(plain(code), {
        lang: language,
        themes: { light: 'one-light', dark: 'one-dark-pro' },
        defaultColor: false
      })
    )
  )
  return blocks.reduce(
    (out, block, at) => out.replace(block[0], () => drawn[at]),
    html
  )
}

/** @param {string} text */
const humanize_dates = text =>
  text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) =>
    new Date(Number(y), Number(m) - 1, Number(d)).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  )

/**
 * Drop ## Unreleased so /docs#changelog only shows shipped history.
 * WIP notes stay in the repo file for npm version to promote.
 * @param {string} content
 */
export const strip_changelog_unreleased = content => {
  const lines = content.split(/\r?\n/)
  const out = []
  let skipping = false
  for (const line of lines) {
    if (/^##\s+Unreleased\b/i.test(line)) {
      skipping = true
      continue
    }
    if (skipping && line.startsWith('## ')) skipping = false
    if (!skipping) out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n')
}

/**
 * CHANGELOG.md dates its entries in ISO (sorts cleanly as a dev log);
 * humanize them and drop the leading "# Changelog" so it can sit under this
 * page's own "Changelog" heading instead of rendering its own.
 * ## Unreleased is stripped - that section is operator WIP, not public docs.
 * @param {string} [content]
 * @returns {string}
 */
export const changelog_html = (content = changelog_md) =>
  documentation_html(
    humanize_dates(
      strip_changelog_unreleased(content).replace(/^#\s+.+\n+/, '')
    )
  )

export const INSTALL_GUIDE_MARKER = '<!-- install-guide -->'

export const INSTANCE_PROMPT_MARKER = '<!-- instance-prompt -->'

/**
 * @param {string} content
 * @returns {{ after: string, realness: string }}
 */
const split_instance_prompt = content => {
  const marker_index = content.indexOf(INSTANCE_PROMPT_MARKER)
  if (marker_index === -1)
    return { after: documentation_html(content), realness: '' }

  return {
    after: documentation_html(content.slice(0, marker_index)),
    realness: documentation_html(
      content.slice(marker_index + INSTANCE_PROMPT_MARKER.length)
    )
  }
}

/**
 * @param {string} [content]
 * @returns {{ before: string, after: string, realness: string, has_install_guide: boolean }}
 */
export const documentation_html_parts = (content = documentation_md) => {
  const marker_index = content.indexOf(INSTALL_GUIDE_MARKER)
  if (marker_index === -1)
    return {
      before: documentation_html(content),
      after: '',
      realness: '',
      has_install_guide: false
    }

  return {
    before: documentation_html(content.slice(0, marker_index)),
    ...split_instance_prompt(
      content.slice(marker_index + INSTALL_GUIDE_MARKER.length)
    ),
    has_install_guide: true
  }
}
