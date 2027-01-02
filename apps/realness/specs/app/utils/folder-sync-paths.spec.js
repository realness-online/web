import { describe, it, expect } from 'vite-plus/test'
import {
  as_iso_day,
  as_month_day,
  sanitize_path_segment,
  thought_snippet,
  thought_folder_name,
  thought_folder_path,
  thought_file_name,
  poster_file_name
} from '@/utils/folder-sync-paths'

const author = '/+14151234356'

describe('@/utils/folder-sync-paths', () => {
  it('formats a local ISO day', () => {
    expect(as_iso_day(new Date(2026, 6, 18, 15))).toBe('2026-07-18')
  })

  it('formats a local month and day', () => {
    expect(as_month_day(new Date(2026, 6, 18, 15))).toBe('07-18')
  })

  it('sanitizes path-hostile characters', () => {
    expect(sanitize_path_segment('a/b:c*d')).toBe('a b c d')
  })

  it('builds a short snippet from the first statement line', () => {
    expect(
      thought_snippet([
        {
          id: `${author}/statements/1`,
          statement: 'walking to the café\nmore'
        }
      ])
    ).toBe('walking to the café')
  })

  it('names a thought folder with month day, weekday, period, and snippet', () => {
    const started = new Date(2026, 6, 18, 9, 30).getTime()
    const name = thought_folder_name({
      author_id: author,
      started_at: started,
      posters: [],
      statements: [
        {
          id: `${author}/statements/${started}`,
          statement: 'walking to the café'
        }
      ]
    })
    expect(name).toBe('07-18 Saturday morning — walking to the café')
  })

  it('names the thought note after the thought, as markdown', () => {
    const started = new Date(2026, 6, 18, 9, 30).getTime()
    expect(
      thought_file_name({
        author_id: author,
        started_at: started,
        posters: [],
        statements: [
          {
            id: `${author}/statements/${started}`,
            statement: 'walking to the café'
          }
        ]
      })
    ).toBe('07-18 Saturday morning — walking to the café.md')
  })

  it('omits the em dash when there is no snippet', () => {
    const started = new Date(2026, 6, 18, 21, 0).getTime()
    const name = thought_folder_name({
      author_id: author,
      started_at: started,
      posters: [{ id: `${author}/posters/${started}`, type: 'posters' }],
      statements: []
    })
    expect(name).toBe('07-18 Saturday evening')
  })

  describe('thought_folder_path', () => {
    const thought_at = started => ({
      author_id: author,
      started_at: started,
      posters: [],
      statements: []
    })
    it('files this year under its own year folder', () => {
      const started = new Date(2026, 0, 4, 9).getTime()
      expect(thought_folder_path(thought_at(started))).toBe(
        '2026/01-04 Sunday morning'
      )
    })

    it('files every older year under its own folder', () => {
      const started = new Date(2019, 11, 8, 8).getTime()
      expect(thought_folder_path(thought_at(started))).toBe(
        '2019/12-08 Sunday morning'
      )
    })

    it('keeps a late Dec 31 thought in that year by local time', () => {
      const started = new Date(2026, 11, 31, 23, 30).getTime()
      expect(thought_folder_path(thought_at(started))).toMatch(/^2026\/12-31 /)
    })
  })

  it('names poster files by day, period, and clock time to the millisecond', () => {
    const created = new Date(2026, 6, 18, 9, 30, 5, 7).getTime()
    expect(poster_file_name(`${author}/posters/${created}`)).toBe(
      '2026-07-18 morning 093005.007.html'
    )
  })

  it('gives two batch posters in one second different names', () => {
    const first = new Date(2026, 1, 14, 12, 52, 3, 411).getTime()
    expect(poster_file_name(`${author}/posters/${first}`)).not.toBe(
      poster_file_name(`${author}/posters/${first + 452}`)
    )
  })

  it('gives two posters in one minute different names', () => {
    const first = new Date(2026, 6, 18, 9, 30, 5).getTime()
    const second = new Date(2026, 6, 18, 9, 30, 40).getTime()
    expect(poster_file_name(`${author}/posters/${first}`)).not.toBe(
      poster_file_name(`${author}/posters/${second}`)
    )
  })
})
