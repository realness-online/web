import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import {
  posters_beside,
  vault_file_path,
  poster_svg,
  save_poster_beside
} from '@/utils/poster-plan'
import { upload } from '@/utils/serverless'

vi.mock('@/utils/serverless', () => ({
  upload: vi.fn(() => Promise.resolve())
}))

const NOTE = 'people/+16282281824/vault/Projects/Haight/index.md'

after_each(() => vi.mocked(upload).mockClear())

describe('posters beside a plan', () => {
  it('names the svg beside the note and the path it saves to', () => {
    const html = '<p><img src="poster.svg" /><img src="photo.jpg" /></p>'
    expect(posters_beside(html, NOTE)).toEqual([
      {
        name: 'poster.svg',
        path: 'people/+16282281824/vault/Projects/Haight/poster.svg'
      }
    ])
  })

  it('leaves a poster loaded from elsewhere alone', () => {
    const html =
      '<img src="https://example.com/a.svg" /><img src="/icons.svg" /><img src="#x.svg" />'
    expect(posters_beside(html, NOTE)).toEqual([])
  })

  it('finds nothing without a note path', () => {
    expect(posters_beside('<img src="poster.svg" />', '')).toEqual([])
  })
})

describe('saving a poster beside its plan', () => {
  it('writes the poster element as an svg file at the plan path', async () => {
    const element = document.createElementNS(
      'http://www.w3.org/2000/svg',
      'svg'
    )
    element.setAttribute('itemid', '/+1/posters/1')
    element.innerHTML = '<g><path d="M0 0h1v1z" /></g>'
    await save_poster_beside({
      path: 'people/+1/vault/Projects/X/poster.svg',
      svg: poster_svg(element)
    })
    expect(upload).toHaveBeenCalledOnce()
    const [path, blob] = vi.mocked(upload).mock.calls[0]
    expect(path).toBe('people/+1/vault/Projects/X/poster.svg')
    expect(await /** @type {Blob} */ (blob).text()).toContain(
      'itemid="/+1/posters/1"'
    )
  })
})

it("puts a note path inside the person's vault", () => {
  expect(vault_file_path('/+1', 'Projects/X/index.md')).toBe(
    'people/+1/vault/Projects/X/index.md'
  )
  expect(vault_file_path('/+1', 'people/+1/vault/A.md')).toBe(
    'people/+1/vault/A.md'
  )
})
