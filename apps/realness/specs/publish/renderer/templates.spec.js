import assert from 'node:assert/strict'
import { it } from 'node:test'
import { create_templates } from '#root/tools/publish/renderer/src/templates.js'

const site = {
  name: 'A & B',
  tagline: 'Notes',
  description: 'A "quoted" <plan>',
  url: 'https://example.com',
  poster: 'example.svg'
}

it('metadata remains text when it contains quotes and HTML', () => {
  const { shell } = create_templates(site, {})
  const html = shell(
    '<script>alert(1)</script>',
    '<p>Trusted rendered body</p>',
    { url: '/blog/note', og_image_path: '/og/example.jpg' }
  )
  assert.match(html, /content="A &quot;quoted&quot; &lt;plan&gt;"/)
  assert.match(
    html,
    /<title>&lt;script&gt;alert\(1\)&lt;\/script&gt;.*A &amp; B<\/title>/
  )
  assert.match(html, /<p>Trusted rendered body<\/p>/)
  assert.doesNotMatch(html, /<script>alert/)
})

it('poster labels and attributes cannot insert new HTML attributes', () => {
  const { poster } = create_templates(
    { ...site, back_label: 'Back "home"' },
    {}
  )
  const html = poster(
    { img: 'portrait" onerror="alert(1).svg', date: '2026-10-05' },
    'Title <img src=x>',
    'h1',
    '/blog/" onclick="alert(1)',
    { close_href: '/' }
  )
  assert.match(html, /Title &lt;img src=x&gt;/)
  assert.match(html, /href="\/blog\/&quot; onclick=&quot;alert\(1\)"/)
  assert.match(html, /aria-label="Back &quot;home&quot;"/)
  assert.doesNotMatch(html, /" onerror="/)
})

it('a body with plate groups loads the focus script', () => {
  const { shell } = create_templates(site, {})
  const plates = '<div class="plates"><figure class="plate">x</figure></div>'
  assert.match(shell('T', plates), /src="\/scripts\/plates.js"/)
  assert.doesNotMatch(shell('T', '<p>plain</p>'), /src="\/scripts\/plates.js"/)
})

it('a page as the header image shows in a frame', () => {
  const { poster } = create_templates(site, {})
  const html = poster({ img: 'engine.html' }, 'Engine', 'h1')
  assert.match(html, /<iframe src="\/engine\.html" title="Engine"/)
  assert.doesNotMatch(html, /<img/)
})

it('an article shows its owner phone from the itemid, not only in attributes', async () => {
  const { article_body } =
    await import('#root/tools/publish/renderer/src/templates/article.js')
  const poster = () => ''
  const html = article_body(poster)(
    { itemid: '/+14155551234/pages/1' },
    'T',
    '<p>x</p>',
    ''
  )
  assert.ok(html.replace(/<[^>]*>/g, ' ').includes('+14155551234'))
  assert.match(html, /<address itemprop="author"/)
  assert.doesNotMatch(article_body(poster)({}, 'T', '', ''), /<address/)
})

it('plans show an area label and a filter built from the areas present', () => {
  const { index_body } = create_templates(
    {
      ...site,
      type: 'plans',
      areas: { alpha: 'Realness', beta: 'SEEQ' }
    },
    {}
  )
  const html = index_body([
    { slug: 'alpha', title: 'A' },
    { slug: 'beta', title: 'B' }
  ])
  assert.match(html, /<nav aria-label="Plans by area">/)
  assert.match(
    html,
    /<button type="button" data-area="" aria-pressed="true">All<\/button>/
  )
  assert.match(
    html,
    /<button type="button" data-area="Realness" aria-pressed="false">Realness<\/button>/
  )
  assert.match(html, /<article data-area="Realness" itemscope/)
  assert.match(html, /<span itemprop="genre">Realness<\/span>/)
})
