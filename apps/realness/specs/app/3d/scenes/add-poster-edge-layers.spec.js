import * as THREE from 'three'
import { describe, it, expect } from 'vite-plus/test'
import {
  add_poster_edge_layers,
  edge_segments,
  paint_at,
  EDGE_FLOW_SECONDS,
  EDGE_LIFT
} from '@/3d/scenes/add-poster-edge-layers.js'

const poster = tiers =>
  new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><g data-edges="">${tiers}</g></svg>`,
    'image/svg+xml'
  ).documentElement

const TWO_TIERS = poster(
  '<g id="p-edges-0"><path d="M0 0L100 0" stroke="#ff0000" stroke-opacity="0.4" style="--width: 2;"/></g>' +
    '<g id="p-edges-3"><path d="M0 50L50 50L50 0" stroke="#0000ff" stroke-opacity="0.8" style="--width: 3;"/></g>'
)

const build = poster_root => {
  const root = new THREE.Group()
  const edges = add_poster_edge_layers({
    root,
    poster_root,
    width: 100,
    height: 50,
    scale: 0.1
  })
  return { root, edges }
}

describe('add_poster_edge_layers', () => {
  it('makes one line set per strength group', () => {
    const { root, edges } = build(TWO_TIERS)
    expect(root.children).toContain(edges.group)
    expect(edges.group.children.map(lines => lines.name)).toEqual([
      'p-edges-0',
      'p-edges-3'
    ])
    const [weak, strong] = edges.group.children.map(lines => lines.material)
    expect(weak.linewidth).toBeCloseTo(0.2)
    expect(strong.opacity).toBeCloseTo(0.8)
    expect(weak.dashed).toBe(true)
  })

  it('shows only when turned on and edges exist', () => {
    const { edges } = build(TWO_TIERS)
    expect(edges.group.visible).toBe(false)
    edges.set_visible(true)
    expect(edges.group.visible).toBe(true)
    edges.set_visible(false)
    expect(edges.group.visible).toBe(false)
    const empty = build(poster('')).edges
    empty.set_visible(true)
    expect(empty.group.visible).toBe(false)
  })

  it('picks up edges that arrive after the scene is built', () => {
    const { edges } = build(poster(''))
    edges.set_visible(true)
    expect(edges.group.visible).toBe(false)
    edges.set_source(TWO_TIERS.querySelector('g[data-edges]'))
    expect(edges.group.children).toHaveLength(2)
    expect(edges.group.visible).toBe(true)
    edges.set_source(poster(''))
    expect(edges.group.children).toHaveLength(0)
    expect(edges.group.visible).toBe(false)
  })

  it('lies flat on the poster and draws over every layer', () => {
    const { edges } = build(TWO_TIERS)
    edges.update({ elapsed_s: 0, moving: true })
    expect(edges.group.position.z).toBeCloseTo(EDGE_LIFT)
    expect(edges.group.children[0].material.depthTest).toBe(false)
  })

  it('flows like the poster, and holds still when motion is off', () => {
    const { edges } = build(TWO_TIERS)
    const offsets = () => edges.group.children.map(l => l.material.dashOffset)
    edges.update({
      elapsed_s: EDGE_FLOW_SECONDS / 4,
      moving: true
    })
    expect(offsets()).toEqual([-0.5, -0.5])
    edges.update({
      elapsed_s: EDGE_FLOW_SECONDS / 4,
      moving: false
    })
    expect(offsets()).toEqual([-0, -0])
  })
})

describe('paint_at', () => {
  it('reads a gradient stroke from its stops', () => {
    const svg = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g" x2="100%"><stop offset="0%" stop-color="#000000"/><stop offset="100%" stop-color="#ff0000"/></linearGradient><path stroke="url(#g)"/></svg>',
      'image/svg+xml'
    ).documentElement
    const path = svg.querySelector('path')
    expect(paint_at(path, 0, 0).r).toBeCloseTo(0)
    expect(paint_at(path, 1, 0).r).toBeCloseTo(1)
    expect(paint_at(path, 0.5, 0).r).toBeGreaterThan(0)
  })
})

describe('edge_segments', () => {
  it('runs each edge 0 to 1 and maps poster space to the scene', () => {
    const paths = [...TWO_TIERS.querySelectorAll('#p-edges-3 path')]
    const { positions, distances, colors } = edge_segments(paths, (x, y) => [
      x,
      -y
    ])
    expect(distances[0]).toBe(0)
    expect(distances.at(-1)).toBeCloseTo(1)
    expect(positions.slice(0, 3)).toEqual([0, -50, 0])
    expect(colors.slice(0, 3)).toEqual([0, 0, 1])
  })
})
