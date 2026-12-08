/**
 * A paid checkout returns to the account page with `?paid=1`. Drop it from the
 * URL once read, so a later Back does not land on the paid page again.
 * @param {{ href: string, pathname: string, search: string, hash: string }} location
 * @param {{ state: unknown, replaceState: (state: unknown, unused: string, url?: string | null) => void }} history
 * @returns {boolean} whether `paid` was there
 */
export const clear_paid = (
  location = window.location,
  history = window.history
) => {
  const url = new URL(location.href)
  if (!url.searchParams.has('paid')) return false
  url.searchParams.delete('paid')
  history.replaceState(
    history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`
  )
  return true
}
