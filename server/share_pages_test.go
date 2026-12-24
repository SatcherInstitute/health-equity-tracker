package main

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSharePageTags(t *testing.T) {
	dir := writeShareSite(t, true)
	tests := []struct{ path, title, description, image string }{
		{"/methodology/glossary", "Glossary", "Definitions of terms.", "page=%2Fmethodology%2Fglossary"},
		// A section with no entry of its own previews as its page.
		{"/methodology/topic-categories/hiv/", "Methodology", "How the tracker works.", "page=%2Fmethodology&"},
	}
	for _, tc := range tests {
		page := getIndex(t, dir, tc.path)
		if got := metaContent(t, page, "og:title"); got != tc.title {
			t.Errorf("%s: og:title %q", tc.path, got)
		}
		if got := metaContent(t, page, "og:description"); got != tc.description {
			t.Errorf("%s: og:description %q", tc.path, got)
		}
		if got := metaContent(t, page, "og:image"); !bytes.Contains([]byte(got), []byte(shareImagePath+"?"+tc.image)) {
			t.Errorf("%s: og:image %q", tc.path, got)
		}
	}
	// So does an overlong one, without walking its parents.
	if got := metaContent(t, getIndex(t, dir, "/methodology"+strings.Repeat("/x", 200)), "og:image"); got != "https://healthequitytracker.org/img/graphics/het-share.png" {
		t.Errorf("overlong route og:image %q", got)
	}
	// An unknown route keeps the site's card.
	if got := metaContent(t, getIndex(t, dir, "/nowhere/else"), "og:image"); got != "https://healthequitytracker.org/img/graphics/het-share.png" {
		t.Errorf("unknown route og:image %q", got)
	}
}

func TestSharePageImage(t *testing.T) {
	h := shareImageHandler(writeShareSite(t, true))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?page=%2Fmethodology%2Fglossary", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d", rr.Code)
	}
	if _, err := png.Decode(rr.Body); err != nil {
		t.Fatal(err)
	}
	// A page param naming no listed page falls back to the site's image.
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?page=%2Fnowhere", nil))
	if rr.Code != http.StatusFound {
		t.Errorf("unlisted page: status %d", rr.Code)
	}
}
