package main

import (
	"net/url"
	"strings"
)

// The previews of the site's other pages: methodology, policy, about and the
// rest. Each page's name and description come from PAGE_META
// (frontend/src/pages/pageMeta.ts) by way of share-meta.json, and its image
// is the headline card with the name over the description.

const maxSharePagePath = 256

// sharePage is one page's name and one-line description.
type sharePage struct {
	Title       string `json:"title"`
	Description string `json:"description"`
}

// page is the page a path previews as, and the path it's listed under: the
// path's own entry, or its nearest listed parent's, so a methodology or
// policy section shares its page's preview.
func (m *shareMeta) page(path string) (string, sharePage, bool) {
	if m == nil {
		return "", sharePage{}, false
	}
	// No listed page is anywhere near this long, so a longer path starts its
	// walk at its first whole segments under the limit.
	if len(path) > maxSharePagePath {
		path = path[:strings.LastIndex(path[:maxSharePagePath], "/")]
	}
	for p := strings.TrimRight(path, "/"); p != ""; p = p[:strings.LastIndex(p, "/")] {
		if pg, ok := m.Pages[p]; ok {
			return p, pg, true
		}
	}
	return "", sharePage{}, false
}

// describePage is the headline card for a `page` param naming a listed page.
func (m *shareMeta) describePage(q url.Values) (shareReport, bool) {
	path := q.Get("page")
	if m == nil || path == "" {
		return shareReport{}, false
	}
	pg, ok := m.Pages[path]
	if !ok {
		return shareReport{}, false
	}
	return shareReport{headline: pg.Title, subhead: pg.Description, params: url.Values{"page": {path}}}, true
}
