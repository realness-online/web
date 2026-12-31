/**
 * Joins the lines a formatter wrapped, so each paragraph and list item reads as one line.
 * @param {string} text
 */
export const unwrap = text =>
  text.trim().replace(/(?<=\S)\n(?!\s*\n|- |#|\d+\. )\s*/g, ' ')
