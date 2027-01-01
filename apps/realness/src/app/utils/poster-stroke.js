/** @fileoverview How a poster's outlines are drawn, shared by every part that draws or moves them. */

export const STROKE_OPACITY = '0.60'
export const STROKE_WIDTH = '0.5'

/** The dash each shade's outline takes. */
export const STROKE_DASH = {
  light: '8, 16',
  regular: '13, 21',
  medium: '18, 26',
  bold: '4, 32'
}

/** The outline drawn over a base shade. */
export const OUTLINE = '-outline'

/** The shade's copy in the mask that dims the cutouts. */
export const DIM = '-dim'

/** Copies that follow a base shade's shape as it morphs. */
export const FOLLOWERS = [OUTLINE, DIM]
