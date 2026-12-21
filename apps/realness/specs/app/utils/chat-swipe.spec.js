import { describe, expect, it } from 'vite-plus/test'
import { hold_swipes, may_swipe } from '@/utils/chat-swipe'

const panel = ({ top = 0, height = 1000, client = 500 } = {}) => {
  const aside = document.createElement('aside')
  aside.innerHTML =
    '<header><h1>Chat</h1></header><ol data-chat><li>hi</li></ol>'
  const list = aside.querySelector('ol')
  Object.defineProperties(list, {
    scrollTop: { value: top },
    scrollHeight: { value: height },
    clientHeight: { value: client }
  })
  document.body.append(aside)
  return aside
}

const swipe = (element, target, from, to) => {
  element.dispatchEvent(
    Object.assign(new Event('touchstart'), { touches: [{ clientY: from }] })
  )
  const move = new Event('touchmove', { bubbles: true, cancelable: true })
  move.touches = [{ clientY: to }]
  target.dispatchEvent(move)
  return move.defaultPrevented
}

describe('chat swipes on phones', () => {
  it('lets the message list scroll while it has room', () => {
    const aside = panel({ top: 100 })
    const list = aside.querySelector('ol')
    expect(may_swipe(list.firstChild, 20)).toBe(true)
    expect(may_swipe(list.firstChild, -20)).toBe(true)
  })
  it('stops a swipe past either end of the list', () => {
    const list = panel({ top: 0 }).querySelector('ol')
    expect(may_swipe(list, 20)).toBe(false)
    const end = panel({ top: 500 }).querySelector('ol')
    expect(may_swipe(end, -20)).toBe(false)
  })
  it('stops a swipe on the header or a short list', () => {
    const aside = panel({ height: 500 })
    expect(may_swipe(aside.querySelector('h1'), -20)).toBe(false)
    expect(may_swipe(aside.querySelector('li'), -20)).toBe(false)
  })
  it('blocks the page scroll behind chat', () => {
    const aside = panel({ top: 100 })
    const release = hold_swipes(aside)
    expect(swipe(aside, aside.querySelector('h1'), 300, 200)).toBe(true)
    expect(swipe(aside, aside.querySelector('li'), 300, 200)).toBe(false)
    release()
    expect(swipe(aside, aside.querySelector('h1'), 300, 200)).toBe(false)
  })
})
