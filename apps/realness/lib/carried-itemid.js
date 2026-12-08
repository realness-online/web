/** The itemid a file carries: a frontmatter line in a note, the root attribute of SVG or HTML.
 * Frontmatter counts only at the very start; a `---` rule in the body is not frontmatter. */
export const carried_itemid = text => {
  const front = text.match(/^---\n([\s\S]*?)\n?---(?:\n|$)/)?.[1] ?? ''
  return (
    front.match(/^itemid: *(["']?)([^"'\n]+?)\1 *$/m)?.[2] ??
    text.match(/<(?:svg|html)\b[^>]*?\sitemid="([^"]+)"/)?.[1] ??
    null
  )
}
