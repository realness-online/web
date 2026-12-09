import {
  afterEach as after_each,
  beforeAll as before_all,
  beforeEach as before_each,
  describe,
  expect,
  it
} from 'vite-plus/test'

const PLATES = '#root/tools/publish/renderer/static/scripts/plates.js'
const OPEN = 'data-plate-focus'
const STYLE = 'plate-preview'

/** @type {(root: Document | HTMLElement) => () => void} */
let attach_plates
/** @type {(() => void) | null} */
let detach = null

before_all(async () => {
  Object.defineProperty(document, 'readyState', {
    value: 'loading',
    configurable: true
  })
  ;({ attach_plates } = await import(PLATES))
})

/** A page with plates, enhanced and listening the way a page load does. */
const page = () => {
  document.body.innerHTML = `
    <section class="plates">
      <figure class="plate">
        <img src="one.png" alt="One diagram" />
      </figure>
      <figure class="plate">
        <img src="two.png" />
      </figure>
      <figure class="plate">
        <img src="three.png" alt="Three diagram" />
        <figcaption>Mine</figcaption>
      </figure>
    </section>`
  detach = attach_plates(document)
}

before_each(() => {
  document.body.innerHTML = ''
  document.documentElement.removeAttribute(OPEN)
})
after_each(() => {
  detach?.()
  detach = null
})

describe('plates a reader can enlarge', () => {
  it('makes each titled plate a button that says what it shows', () => {
    page()
    const [one, two, three] = document.querySelectorAll('.plate')
    expect(one.getAttribute('role')).toBe('button')
    expect(one.getAttribute('tabindex')).toBe('0')
    expect(one.getAttribute('aria-expanded')).toBe('false')
    expect(one.getAttribute('aria-label')).toBe('Enlarge One diagram')
    expect(one.querySelector('figcaption').textContent).toBe('One diagram')
    expect(two.getAttribute('role')).toBe('button')
    expect(two.getAttribute('aria-label')).toBe(null)
    expect(two.querySelector('figcaption')).toBe(null)
    expect(three.querySelectorAll('figcaption')).toHaveLength(1)
    expect(three.querySelector('figcaption').textContent).toBe('Mine')
  })

  it('opens a plate, marks the page, and offers Close', () => {
    page()
    const plate = document.querySelector('.plate')
    console.log(
      'ready',
      document.readyState,
      document.querySelectorAll('.plate').length
    )
    plate.click()
    console.log('after', plate.className)
    expect(plate.classList.contains('focused')).toBe(true)
    expect(plate.getAttribute('aria-expanded')).toBe('true')
    expect(document.documentElement.hasAttribute(OPEN)).toBe(true)
    expect(plate.querySelector('.plate-close').textContent).toBe('Close')
  })

  it('closes when the plate is clicked again, and when Close is clicked', () => {
    page()
    const plate = document.querySelector('.plate')
    plate.click()
    plate.click()
    expect(plate.classList.contains('focused')).toBe(false)
    expect(plate.getAttribute('aria-expanded')).toBe('false')
    expect(document.documentElement.hasAttribute(OPEN)).toBe(false)
    expect(plate.querySelector('.plate-close')).toBe(null)

    plate.click()
    plate.querySelector('.plate-close').click()
    expect(plate.classList.contains('focused')).toBe(false)
  })

  it('opens with Enter or Space, and closes with Escape', () => {
    page()
    const plate = document.querySelector('.plate')
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true
    })
    plate.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(plate.classList.contains('focused')).toBe(true)

    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true
    })
    plate.dispatchEvent(escape)
    expect(plate.classList.contains('focused')).toBe(false)

    plate.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true
      })
    )
    expect(plate.classList.contains('focused')).toBe(true)

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', bubbles: true })
    )
    expect(plate.classList.contains('focused')).toBe(true)
  })

  it('ignores a key press on something that is not a plate', () => {
    page()
    const outside = document.createElement('p')
    document.body.append(outside)
    outside.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true
      })
    )
    expect(document.querySelector('.focused')).toBe(null)
  })

  it('shows every frame step while focused, and drops it on close', () => {
    document.body.innerHTML = `
      <section class="plates">
        <figure class="plate">
          <iframe title="Steps"></iframe>
        </figure>
      </section>`
    detach = attach_plates(document)
    const plate = document.querySelector('.plate')
    const frame = plate.querySelector('iframe')
    expect(frame.contentDocument.getElementById(STYLE)).not.toBe(null)

    plate.click()
    expect(frame.contentDocument.getElementById(STYLE)).toBe(null)

    const again = document.createElement('style')
    again.id = STYLE
    frame.contentDocument.head.append(again)
    frame.dispatchEvent(new Event('load'))
    expect(frame.contentDocument.getElementById(STYLE)).not.toBe(null)
  })

  it('detaching stops the page answering a click', () => {
    const root = document.createElement('section')
    root.innerHTML =
      '<figure class="plate"><img src="one.png" alt="One diagram" /></figure>'
    const detach = attach_plates(root)
    detach()
    const plate = root.querySelector('.plate')
    plate.click()
    expect(plate.classList.contains('focused')).toBe(false)
  })
})
