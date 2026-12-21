/**
 * Give each table cell its column name, so a narrow screen can show a row as
 * a stack of labelled lines.
 * @param {ParentNode} root
 */
export const label_cells = root => {
  for (const table of root.querySelectorAll('table')) {
    const names = [...table.querySelectorAll('thead th')].map(th =>
      th.textContent.trim()
    )
    for (const row of table.querySelectorAll('tbody tr'))
      [...row.children].forEach((cell, at) => {
        if (names[at]) cell.setAttribute('data-label', names[at])
      })
  }
  return root
}
