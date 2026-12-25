import * as THREE from 'three'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

export const EDGE_FLOW_SECONDS = 24
export const EDGE_LIFT = 0.02
const DIVISIONS = 6
const EDGE_RENDER_ORDER = 1000
const CHANNEL_MAX = 255
const PERCENT = 100
const DASH_PERIOD = 2

/** @type {CanvasRenderingContext2D | null | undefined} */
let pixel

/**
 * Any CSS color, oklch included, as sRGB through a one-pixel canvas.
 * @param {string} css
 * @returns {THREE.Color}
 */
const css_color = css => {
  if (pixel === undefined)
    pixel =
      typeof document === 'undefined'
        ? null
        : document
            .createElement('canvas')
            .getContext('2d', { willReadFrequently: true })
  if (!pixel) return new THREE.Color(css)
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = css
  pixel.fillRect(0, 0, 1, 1)
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data
  return new THREE.Color().setRGB(
    r / CHANNEL_MAX,
    g / CHANNEL_MAX,
    b / CHANNEL_MAX,
    THREE.SRGBColorSpace
  )
}

/**
 * The color a path's stroke shows at one point. A gradient paint is read
 * from its stops at the point's place across the poster.
 * @param {Element} path
 * @param {number} along_x 0 to 1 across the poster
 * @param {number} along_y 0 to 1 down the poster
 */
export const paint_at = (path, along_x, along_y) => {
  const stroke = path.getAttribute('stroke') || 'black'
  const id = stroke.match(/^url\(#(.+)\)$/)?.[1]
  if (!id) return css_color(stroke)
  const gradient = path.ownerDocument.getElementById(id)
  const stops = [...(gradient?.querySelectorAll('stop') ?? [])].map(stop => ({
    at: parseFloat(stop.getAttribute('offset') || '0') / PERCENT,
    color: stop.getAttribute('stop-color') || 'black'
  }))
  if (!stops.length) return new THREE.Color('black')
  const along = gradient?.getAttribute('x2') === '0' ? along_y : along_x
  const after = stops.findIndex(stop => stop.at >= along)
  if (after <= 0)
    return css_color(stops[after < 0 ? stops.length - 1 : 0].color)
  const before = stops[after - 1]
  const next = stops[after]
  const t = (along - before.at) / (next.at - before.at || 1)
  return css_color(before.color).lerp(css_color(next.color), t)
}

/**
 * @param {Element} path
 * @param {string} name
 */
const style_number = (path, name) =>
  Number(
    (path.getAttribute('style') || '').match(
      new RegExp(`--${name}:\\s*([\\d.]+)`)
    )?.[1] ?? 1
  )

/**
 * One poster-space polyline per subpath of a path's `d`.
 * @param {string} d
 * @returns {THREE.Vector2[][]}
 */
const edge_polylines = d =>
  new SVGLoader()
    .parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`)
    .paths.flatMap(shape_path =>
      shape_path.subPaths.map(sub => sub.getPoints(DIVISIONS))
    )
    .filter(points => points.length > 1)

/**
 * Segment positions, colors, and distances for one strength group. Each edge
 * runs 0 to 1 along its length, like `pathLength="1"` in the poster.
 * @param {Element[]} paths
 * @param {(x: number, y: number) => [number, number]} to_world
 * @param {number} [width]
 * @param {number} [height]
 */
export const edge_segments = (paths, to_world, width = 1, height = 1) => {
  const positions = []
  const colors = []
  const distances = []
  const color = new THREE.Color()
  for (const path of paths)
    for (const points of edge_polylines(path.getAttribute('d') || '')) {
      const middle = points[points.length >> 1]
      color.copy(paint_at(path, middle.x / width, middle.y / height))
      const lengths = [0]
      for (let i = 1; i < points.length; i++)
        lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]))
      const total = lengths.at(-1) || 1
      for (let i = 1; i < points.length; i++) {
        positions.push(
          ...to_world(points[i - 1].x, points[i - 1].y),
          0,
          ...to_world(points[i].x, points[i].y),
          0
        )
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
        distances.push(lengths[i - 1] / total, lengths[i] / total)
      }
    }

  return { positions, colors, distances }
}

/**
 * The poster's Edges as dashed lines above the top mosaic layer, one line
 * set per strength group, flowing like `as-edges` in the poster.
 * @param {{
 *   root: THREE.Group,
 *   poster_root: Element,
 *   width: number,
 *   height: number,
 *   scale: number,
 *   is_moving: () => boolean
 * }} options
 */
export const add_poster_edge_layers = ({
  root,
  poster_root,
  width,
  height,
  scale,
  is_moving
}) => {
  const group = new THREE.Group()
  group.name = 'edges'
  /** @type {InstanceType<typeof LineMaterial>[]} */
  const materials = []
  /** @param {number} x @param {number} y @returns {[number, number]} */
  const to_world = (x, y) => [
    (x - width / 2) * scale,
    -(y - height / 2) * scale
  ]

  let wanted = false

  /** @param {Element} poster_or_edges */
  const set_source = poster_or_edges => {
    for (const lines of group.children) {
      lines.geometry.dispose()
      lines.material.dispose()
    }
    group.clear()
    materials.length = 0
    const tiers = poster_or_edges.matches('g[data-edges]')
      ? poster_or_edges.querySelectorAll(':scope > g')
      : poster_or_edges.querySelectorAll('g[data-edges] > g')
    for (const tier of tiers) {
      const paths = [...tier.querySelectorAll('path[d]')]
      const { positions, colors, distances } = edge_segments(
        paths,
        to_world,
        width,
        height
      )
      if (!positions.length) continue
      const geometry = new LineSegmentsGeometry()
      geometry.setPositions(positions)
      geometry.setColors(colors)
      const buffer = new THREE.InstancedInterleavedBuffer(
        new Float32Array(distances),
        2,
        1
      )
      geometry.setAttribute(
        'instanceDistanceStart',
        new THREE.InterleavedBufferAttribute(buffer, 1, 0)
      )
      geometry.setAttribute(
        'instanceDistanceEnd',
        new THREE.InterleavedBufferAttribute(buffer, 1, 1)
      )
      const [first] = paths
      const material = new LineMaterial({
        vertexColors: true,
        worldUnits: true,
        linewidth: style_number(first, 'width') * scale,
        transparent: true,
        opacity: Number(first.getAttribute('stroke-opacity') || 1),
        depthWrite: false,
        depthTest: false,
        dashed: true,
        dashSize: 1,
        gapSize: 1
      })
      const lines = new LineSegments2(geometry, material)
      lines.renderOrder = EDGE_RENDER_ORDER
      lines.name = tier.id || 'edges-tier'
      group.add(lines)
      materials.push(material)
    }
    group.visible = wanted && materials.length > 0
  }

  set_source(poster_root)
  group.position.z = EDGE_LIFT
  root.add(group)

  return {
    group,
    set_source,
    is_moving,
    /** @param {boolean} value */
    set_visible(value) {
      wanted = value
      group.visible = value && materials.length > 0
    },
    /**
     * @param {{ elapsed_s: number, moving: boolean }} frame
     */
    update({ elapsed_s, moving }) {
      const phase = moving ? (elapsed_s / EDGE_FLOW_SECONDS) % 1 : 0
      for (const material of materials)
        material.dashOffset = -DASH_PERIOD * phase
    }
  }
}

/**
 * A scene update that also flows the Edges.
 * @template {(frame_state: { elapsed_s: number }, input_state: any) => void} U
 * @param {U} update
 * @param {ReturnType<typeof add_poster_edge_layers>} edges
 * @returns {U}
 */
export const with_edge_flow = (update, edges) =>
  /** @type {U} */ (
    (frame_state, input_state) => {
      update(frame_state, input_state)
      edges.update({
        elapsed_s: frame_state.elapsed_s,
        moving: edges.is_moving()
      })
    }
  )
