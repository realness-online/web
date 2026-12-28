<script setup>
  import {
    ref,
    computed,
    onMounted as mounted,
    onUnmounted as unmounted
  } from 'vue'
  import { use_frame_meter, fps_level, STRIP_SECONDS } from '@/use/frame-meter'
  import {
    animate,
    animation_speed,
    aspect_ratio_mode,
    drama_back,
    drama_front
  } from '@/utils/preference'
  import {
    BASE_DURATION,
    ANIMATION_SPEED_MULTIPLIERS
  } from '@/utils/animation-config'

  const FPS_DIGITS = 3
  const FULL = 100
  const MIN_DROP_SHARE = 0.1
  const TALL_FRAMES = 6
  const DEFAULT_TOP = 60
  const MS_PER_SECOND = 1000
  const FULL_SHARE = 0.97
  const CAUSE_SECONDS = 3
  const POSTERS = 'svg[itemtype$="/posters"]'

  const fps_number = ref(null)
  const fps_bar = ref(null)
  const anim_bar = ref(null)
  const strip = ref(null)
  const cause = ref(null)

  const animation_status = computed(() =>
    animate.value ? animation_speed.value : 'off'
  )

  const aspect_ratio = computed(() => aspect_ratio_mode.value || 'auto')

  const fps_style = computed(() => ({
    '--animate': animate.value ? 1 : 0,
    '--slice': aspect_ratio_mode.value !== 'auto' ? 1 : 0,
    '--animate-color': animate.value ? 'var(--accent)' : 'var(--gravel)',
    '--slice-color':
      aspect_ratio_mode.value !== 'auto' ? 'var(--sand)' : 'var(--rocks)'
  }))

  const lights = computed(() => [
    {
      side: 'left',
      on: drama_front.value,
      label: `left light ${drama_front.value ? 'on' : 'off'}`
    },
    {
      side: 'right',
      on: drama_back.value,
      label: `right light ${drama_back.value ? 'on' : 'off'}`
    }
  ])

  const max_cycle_time = computed(() => {
    const multiplier = ANIMATION_SPEED_MULTIPLIERS[animation_speed.value] || 1
    return BASE_DURATION * multiplier
  })

  /** @type {Set<Element>} */
  const visible = new Set()
  const watcher = new IntersectionObserver(entries => {
    for (const entry of entries)
      if (entry.isIntersecting) visible.add(entry.target)
      else visible.delete(entry.target)
  })

  /** @returns {SVGSVGElement | null} */
  const poster_in_view = () => {
    const posters = [...document.querySelectorAll(POSTERS)]
    for (const poster of posters) watcher.observe(poster)
    const shown = posters.filter(poster => visible.has(poster))
    return (
      shown.find(poster => poster.hasAttribute('data-animate')) ||
      shown[0] ||
      posters[0] ||
      null
    )
  }

  /** @type {WeakMap<HTMLElement, string>} */
  const fills = new WeakMap()

  /**
   * @param {Element} element
   * @param {string} text
   */
  const write = (element, text) => {
    if (element.textContent !== text) element.textContent = text
  }

  /**
   * @param {HTMLElement} element
   * @param {number} share 0 to 1
   */
  const fill = (element, share) => {
    const transform = `scaleX(${Math.min(1, Math.max(0, share)).toFixed(2)})`
    if (fills.get(element) === transform) return
    fills.set(element, transform)
    element.style.transform = transform
  }

  /** @type {{ poster: Element | null, cycle: number }} */
  const synced = { poster: null, cycle: 0 }

  const sync_animation = () => {
    const poster = poster_in_view()
    const max = max_cycle_time.value
    const cycle = Number.isFinite(max) && max > 0 ? max : BASE_DURATION
    if (synced.poster === poster && synced.cycle === cycle) return
    synced.poster = poster
    synced.cycle = cycle
    const { style } = anim_bar.value
    if (!(poster instanceof SVGSVGElement)) {
      style.animationName = 'none'
      return
    }
    style.animationName = ''
    style.animationDuration = `${cycle}s`
    style.animationDelay = `-${(poster.getCurrentTime() % cycle).toFixed(2)}s`
  }

  /** @type {{ good: string, drop: string }} */
  const pens = { good: '', drop: '' }
  let pixel_ratio = 1
  let drawn = ''
  /** @type {import('@/use/frame-meter').Meter} */
  let last_meter = { seconds: [], top: 0 }

  /** @param {import('@/use/frame-meter').Meter} meter */
  const draw_strip = meter => {
    const canvas = strip.value
    const pen = canvas.getContext('2d')
    const { width, height } = canvas
    const budget = MS_PER_SECOND / (meter.top || DEFAULT_TOP)
    const bar = width / STRIP_SECONDS
    const empty = STRIP_SECONDS - meter.seconds.length
    const shares = [
      ...Array(empty).fill(0),
      ...meter.seconds.map(second =>
        second.dropped
          ? Math.max(
              MIN_DROP_SHARE,
              Math.min(1, second.worst / (budget * TALL_FRAMES))
            )
          : 0
      )
    ].map(share => share.toFixed(2))
    const look = `${width}x${height}:${shares.join()}`
    if (look === drawn) return
    drawn = look
    pen.clearRect(0, 0, width, height)
    shares.forEach((share, index) => {
      const tall = Math.max(pixel_ratio, Number(share) * height)
      pen.fillStyle = Number(share) ? pens.drop : pens.good
      pen.fillRect(index * bar, height - tall, bar - pixel_ratio, tall)
    })
  }

  /** @param {import('@/use/frame-meter').Meter} meter */
  const describe_drops = meter =>
    meter.seconds
      .map((second, index) => ({
        second,
        ago: meter.seconds.length - 1 - index
      }))
      .filter(({ second }) => second.dropped)
      .map(
        ({ second, ago }) =>
          `${ago} s ago: ${second.dropped} dropped, worst ${Math.round(second.worst)} ms${second.cause ? `, ${second.cause.name}` : ''}`
      )
      .join('\n')

  /** @param {import('@/use/frame-meter').Meter} meter */
  const show = meter => {
    last_meter = meter
    const latest = meter.seconds.at(-1)
    const top = meter.top || DEFAULT_TOP
    const full = latest.fps >= top * FULL_SHARE
    const fps = full ? top : Math.min(top, latest.fps)
    const number = fps_number.value
    write(number, String(Math.round((fps / top) * FULL)).padStart(FPS_DIGITS))
    const level = fps_level(fps)
    if (number.dataset.level !== level) number.dataset.level = level
    fill(fps_bar.value, fps / top)
    draw_strip(meter)
    const blamed = meter.seconds
      .slice(-CAUSE_SECONDS)
      .findLast(second => second.cause)?.cause
    if (cause.value.hidden !== !blamed) cause.value.hidden = !blamed
    write(cause.value, blamed?.name ?? '')
    sync_animation()
  }

  /** @param {PointerEvent} event */
  const explain_rate = event => {
    const latest = last_meter.seconds.at(-1)
    event.currentTarget.title = latest
      ? `${Math.round(latest.fps)} of ${last_meter.top} frames a second`
      : ''
  }

  const explain_drops = () => {
    strip.value.title = describe_drops(last_meter)
  }

  use_frame_meter(show)

  const sizer = new ResizeObserver(([entry]) => {
    pixel_ratio = window.devicePixelRatio || 1
    strip.value.width = Math.round(entry.contentRect.width * pixel_ratio)
    strip.value.height = Math.round(entry.contentRect.height * pixel_ratio)
  })

  mounted(() => {
    const colors = getComputedStyle(strip.value)
    pens.good = colors.getPropertyValue('--gravel').trim()
    pens.drop = colors.getPropertyValue('--emphasis').trim()
    sizer.observe(strip.value)
  })

  unmounted(() => {
    sizer.disconnect()
    watcher.disconnect()
  })
</script>

<template>
  <aside id="fps" :style="fps_style">
    <output data-fps @pointerenter="explain_rate"
      ><span ref="fps_number" data-level="good"> 0</span>%</output
    >
    <span data-bar><span ref="fps_bar" data-fill></span></span>
    <div data-lights>
      <output
        v-for="light in lights"
        :key="light.side"
        :data-on="light.on"
        :title="light.label">
        <svg viewBox="0 0 24 16" :data-side="light.side">
          <path d="M4 1h4a7 7 0 0 1 0 14H4z" />
          <line x1="17" y1="3" x2="23" y2="1" />
          <line x1="18" y1="8" x2="24" y2="8" />
          <line x1="17" y1="13" x2="23" y2="15" />
        </svg>
      </output>
    </div>
    <output data-aspect>{{ aspect_ratio }}</output>
    <span data-bar data-animation><span ref="anim_bar" data-fill></span></span>
    <output data-animation>{{ animation_status }}</output>
    <canvas
      ref="strip"
      aria-label="last 30 seconds of frames"
      @pointerenter="explain_drops"></canvas>
    <output ref="cause" data-cause hidden></output>
  </aside>
</template>

<style>
  aside#fps {
    contain: layout paint style;
    margin: 0 var(--base-line);
    padding: 0;
    max-inline-size: 100%;
    color: var(--text);
    font-size: var(--base-line);
    line-height: var(--base-line);
    font-family: monospace;
    font-variant-numeric: tabular-nums;
    opacity: 1;
    transition:
      opacity var(--duration-reveal) var(--ease-exit),
      transform var(--duration-reveal) var(--ease-exit);
    &[data-leaving] {
      opacity: 0;
      transform: translateY(calc(var(--base-line) * 0.5));
      pointer-events: none;
    }
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto minmax(0, 1fr) auto;
    align-items: center;
    gap: calc(var(--base-line) * 0.25);

    > output {
      font-size: 66%;
      white-space: pre;
    }

    > output[data-fps] > span {
      contain: strict;
      display: inline-block;
      inline-size: 3ch;
      block-size: 1lh;
      vertical-align: bottom;
      color: var(--accent);
      &[data-level='warning'] {
        color: var(--warning);
      }
      &[data-level='low'] {
        color: var(--emphasis);
      }
    }

    > span[data-bar] {
      contain: strict;
      block-size: calc(var(--base-line) * 0.5);
      > span[data-fill] {
        display: block;
        block-size: 100%;
        background: var(--accent);
        transform: scaleX(0);
        transform-origin: left;
        will-change: transform;
      }
      &[data-animation] > span[data-fill] {
        transform: none;
        animation: fps-cycle 1s linear infinite;
      }
      &[data-animation] {
        opacity: calc(var(--animate) * 1 + (1 - var(--animate)) * 0.3);
        > span[data-fill] {
          background: var(--emphasis);
        }
      }
    }

    > canvas {
      grid-column: 1 / -1;
      inline-size: 100%;
      block-size: var(--base-line);
      contain: strict;
      will-change: transform;
    }

    > output[data-cause] {
      grid-column: 1 / -1;
      color: var(--emphasis);
      overflow: hidden;
      text-overflow: ellipsis;
    }

    > div[data-lights] {
      display: flex;
      align-items: center;
      gap: calc(var(--base-line) * 0.25);

      svg {
        height: calc(var(--base-line) * 0.5);
        width: auto;
        overflow: visible;
        fill: none;
        stroke: var(--gravel);
        stroke-width: 2;
        stroke-linecap: round;
        transition: stroke 0.2s ease;
        transform: rotate(45deg);
      }
      svg[data-side='left'] {
        transform: scaleX(-1) rotate(45deg);
      }
      output[data-on='true'] svg {
        fill: var(--accent);
        stroke: var(--accent);
      }
    }

    > output[data-animation] {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--emphasis);
      opacity: calc(var(--animate) * 1 + (1 - var(--animate)) * 0.3);
    }

    > output[data-aspect] {
      color: var(--slice-color);
      opacity: calc(var(--slice) * 1 + (1 - var(--slice)) * 0.7);
    }
  }

  @container chat-buffer (height < 9rem) or (width < 20rem) {
    aside#fps {
      margin: 0 var(--base-line);
    }
  }

  @keyframes fps-cycle {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }

  @starting-style {
    aside#fps {
      opacity: 0;
      transform: translateY(calc(var(--base-line) * 0.5));
    }
  }
</style>
