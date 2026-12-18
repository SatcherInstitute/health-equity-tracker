import { SHARE_CARD_PARAM } from './urlutils'

// Links from a card's share menu name the card in the `card` param as well as in the
// `#hash`, because browsers never send the hash to the server and the server
// reads the param to pick the link's share image (server/AGENTS.md, Link
// previews). The app scrolls to the card by its hash and has no use for the
// param, so it removes it on load. Left in place, it would ride along on every
// later URL the app writes, and a link copied from the address bar after
// changing cards or reports would preview the card the page was opened on.

// The URL without the param, or null when there is none to remove.
export function withoutShareCardParam(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has(SHARE_CARD_PARAM)) return null
  url.searchParams.delete(SHARE_CARD_PARAM)
  return url.toString()
}

// Runs at module load, imported first by index.tsx, so the param is gone before
// the jotai-location atom first reads the URL.
const stripped = withoutShareCardParam(window.location.href)
if (stripped) window.history.replaceState(window.history.state, '', stripped)
