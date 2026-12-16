package main

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testShareMeta = `{
  "topics": {
    "diabetes": {"name": "Diabetes", "defaultDataType": "diabetes", "defaultDemographic": "race_and_ethnicity"},
    "hiv": {"name": "HIV", "defaultDataType": "hiv_prevalence", "defaultDemographic": "race_and_ethnicity"},
    "hiv_black_women": {"name": "HIV (Black Women)", "defaultDataType": "hiv_prevalence_black_women", "defaultDemographic": "age"},
    "poverty": {"name": "Poverty", "defaultDataType": "poverty", "defaultDemographic": "race_and_ethnicity"}
  },
  "dataTypes": {
    "diabetes": {"name": "Diabetes", "topic": "diabetes"},
    "hiv_prevalence": {"name": "HIV prevalence", "topic": "hiv"},
    "hiv_diagnoses": {"name": "New HIV diagnoses", "topic": "hiv"},
    "hiv_prevalence_black_women": {"name": "HIV prevalence for Black (NH) women", "topic": "hiv_black_women"},
    "poverty": {"name": "People below the poverty line", "topic": "poverty"}
  },
  "places": {"00": "United States", "13": "Georgia", "06": "California", "13121": "Fulton County, Georgia"},
  "demographics": {"race_and_ethnicity": "race/ethnicity", "age": "age", "sex": "sex", "fips": "FIPS codes"}
}`

const testIndexHTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <!-- share-meta:start -->
  <meta property="og:title" content="Health Equity Tracker" />
  <meta property="og:description" content="Default
      description &amp; more." />
  <meta property="og:image" content="https://healthequitytracker.org/img/graphics/het-share.png" />
  <meta property="og:image:alt" content="Default alt" />
  <!-- share-meta:end -->
  <title>Health Equity Tracker</title>
</head>
<body><div id="root"></div></body>
</html>`

func writeShareSite(t *testing.T, withMeta bool) string {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte(testIndexHTML), 0644)
	if withMeta {
		os.WriteFile(filepath.Join(dir, shareMetaFilename), []byte(testShareMeta), 0644)
	}
	return dir
}

func getIndex(t *testing.T, dir, target string) string {
	t.Helper()
	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	req.Host = "healthequitytracker.org"
	req.Header.Set("X-Forwarded-Proto", "https")
	staticHandler(dir).ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("GET %s: status %d", target, rr.Code)
	}
	if ct := rr.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Errorf("GET %s: Content-Type %q", target, ct)
	}
	return rr.Body.String()
}

func metaContent(t *testing.T, page, property string) string {
	t.Helper()
	for _, attr := range []string{"property", "name"} {
		marker := `<meta ` + attr + `="` + property + `" content="`
		if i := strings.Index(page, marker); i >= 0 {
			rest := page[i+len(marker):]
			return rest[:strings.Index(rest, `"`)]
		}
	}
	return ""
}

func TestShareTagsDescribeTheReport(t *testing.T) {
	dir := writeShareSite(t, true)

	tests := []struct {
		name, target, title string
		imageParams         url.Values
	}{
		{
			name:   "disparity report",
			target: "/exploredata?mls=1.diabetes-3.13&demo=sex",
			title:  "Diabetes by sex in Georgia",
			imageParams: url.Values{
				"mls": {"1.diabetes-3.13"}, "dt1": {"diabetes"}, "demo": {"sex"}, "v": {shareImageVersion},
			},
		},
		{
			name:   "named data type, default demographic, national",
			target: "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses",
			title:  "New HIV diagnoses by race/ethnicity in the United States",
		},
		{
			name:   "data type from another topic falls back to the topic's first",
			target: "/exploredata?mls=1.hiv-3.13121&dt1=diabetes",
			title:  "HIV prevalence by race/ethnicity in Fulton County, Georgia",
		},
		{
			name:   "unknown place falls back to the mode default",
			target: "/exploredata?mls=1.diabetes-3.99999",
			title:  "Diabetes by race/ethnicity in the United States",
		},
		{
			name:   "unknown demographic falls back to the topic default",
			target: "/exploredata?mls=1.hiv_black_women-3.13&demo=bogus",
			title:  "HIV prevalence for Black (NH) women by age in Georgia",
		},
		{
			name:   "compare places",
			target: "/exploredata?mls=1.poverty-3.13-5.06&mlp=comparegeos",
			title:  "People below the poverty line by race/ethnicity in Georgia and California",
		},
		{
			name:   "compare topics",
			target: "/exploredata?mls=1.diabetes-3.hiv-5.13&mlp=comparevars&dt2=hiv_diagnoses",
			title:  "Diabetes and New HIV diagnoses by race/ethnicity in Georgia",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			page := getIndex(t, dir, tc.target)
			if got := metaContent(t, page, "og:title"); got != tc.title {
				t.Errorf("og:title = %q, want %q", got, tc.title)
			}
			if got := metaContent(t, page, "og:description"); !strings.HasPrefix(got, tc.title+". ") {
				t.Errorf("og:description = %q, want it to open with the title", got)
			}
			wantURL := "https://healthequitytracker.org" + strings.ReplaceAll(tc.target, "&", "&amp;")
			if got := metaContent(t, page, "og:url"); got != wantURL {
				t.Errorf("og:url = %q, want %q", got, wantURL)
			}
			image := metaContent(t, page, "og:image")
			if !strings.HasPrefix(image, "https://healthequitytracker.org"+shareImagePath+"?") {
				t.Fatalf("og:image = %q, want the report's share image", image)
			}
			if tc.imageParams != nil {
				u, _ := url.Parse(strings.ReplaceAll(image, "&amp;", "&"))
				if got, want := u.Query().Encode(), tc.imageParams.Encode(); got != want {
					t.Errorf("og:image params = %q, want %q", got, want)
				}
			}
			if metaContent(t, page, "og:image:width") != "1200" {
				t.Error("og:image:width missing")
			}
			if strings.Count(page, shareMetaStart) != 1 || strings.Count(page, `property="og:title"`) != 1 {
				t.Error("expected exactly one share block and one og:title")
			}
		})
	}
}

func TestShareTagsDefaultCard(t *testing.T) {
	dir := writeShareSite(t, true)

	for _, target := range []string{
		"/",
		"/methodology",
		"/exploredata",                        // no topic chosen yet
		"/exploredata?mls=1.default-3.00",     // the empty madlib
		"/exploredata?mls=1.not_a_topic-3.13", // unknown topic
	} {
		page := getIndex(t, dir, target)
		if got := metaContent(t, page, "og:title"); got != "Health Equity Tracker" {
			t.Errorf("%s: og:title = %q", target, got)
		}
		// Whitespace from the multi-line attribute in index.html is collapsed
		// and entities survive one round of escaping.
		if got := metaContent(t, page, "og:description"); got != "Default description &amp; more." {
			t.Errorf("%s: og:description = %q", target, got)
		}
		if got := metaContent(t, page, "og:image"); got != "https://healthequitytracker.org/img/graphics/het-share.png" {
			t.Errorf("%s: og:image = %q", target, got)
		}
		if got := metaContent(t, page, "og:url"); !strings.HasPrefix(got, "https://healthequitytracker.org/") {
			t.Errorf("%s: og:url = %q, want the page's own URL", target, got)
		}
	}
}

func TestShareTagsWithoutShareMeta(t *testing.T) {
	// A build without share-meta.json still gets a per-page og:url and serves
	// the default card everywhere else.
	dir := writeShareSite(t, false)
	page := getIndex(t, dir, "/exploredata?mls=1.diabetes-3.13")
	if got := metaContent(t, page, "og:title"); got != "Health Equity Tracker" {
		t.Errorf("og:title = %q", got)
	}
	if got := metaContent(t, page, "og:url"); got != "https://healthequitytracker.org/exploredata?mls=1.diabetes-3.13" {
		t.Errorf("og:url = %q", got)
	}
}

func TestShareTagsEscapeTheURL(t *testing.T) {
	dir := writeShareSite(t, true)
	page := getIndex(t, dir, `/exploredata?mls=1.diabetes-3.13&x="><script>alert(1)</script>`)
	if strings.Contains(page, "<script>alert") {
		t.Fatal("query text reached the page unescaped")
	}
}

func TestIndexWithoutMarkersIsServedAsBuilt(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>SPA</html>"), 0644)
	if got := getIndex(t, dir, "/exploredata?mls=1.diabetes-3.13"); got != "<html>SPA</html>" {
		t.Errorf("body = %q", got)
	}
}

func TestShareImage(t *testing.T) {
	dir := writeShareSite(t, true)
	h := shareImageHandler(dir)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.diabetes-3.13121&demo=sex", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rr.Code, rr.Body.String())
	}
	if ct := rr.Header().Get("Content-Type"); ct != "image/png" {
		t.Errorf("Content-Type %q", ct)
	}
	if cc := rr.Header().Get("Cache-Control"); !strings.Contains(cc, "max-age") {
		t.Errorf("Cache-Control %q", cc)
	}
	img, err := png.Decode(bytes.NewReader(rr.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if b := img.Bounds(); b.Dx() != shareImageWidth || b.Dy() != shareImageHeight {
		t.Errorf("size %dx%d", b.Dx(), b.Dy())
	}
	if n := rr.Body.Len(); n > 300*1024 {
		t.Errorf("image is %d bytes; keep it under 300 KB", n)
	}
}

func TestShareImageFallsBackToDefault(t *testing.T) {
	dir := writeShareSite(t, true)
	rr := httptest.NewRecorder()
	shareImageHandler(dir).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.nope-3.13", nil))
	if rr.Code != http.StatusFound {
		t.Fatalf("status %d", rr.Code)
	}
	if loc := rr.Header().Get("Location"); loc != "https://healthequitytracker.org/img/graphics/het-share.png" {
		t.Errorf("Location %q", loc)
	}
}

func TestShareImageRouteIsWired(t *testing.T) {
	dir := writeShareSite(t, true)
	rr := httptest.NewRecorder()
	newRouter(dir).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.diabetes-3.13", nil))
	if rr.Code != http.StatusOK || rr.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("status %d, Content-Type %q", rr.Code, rr.Header().Get("Content-Type"))
	}
}

// SHARE_IMAGE_OUT=/some/dir go test -run TestWriteShareImageSamples writes
// sample cards for eyeballing a design change, including the longest titles.
func TestWriteShareImageSamples(t *testing.T) {
	out := os.Getenv("SHARE_IMAGE_OUT")
	if out == "" {
		t.Skip("set SHARE_IMAGE_OUT to write sample share images")
	}
	samples := map[string]shareReport{
		"short":   {headline: "Diabetes", subhead: "by race/ethnicity in Georgia"},
		"county":  {headline: "HIV prevalence for Black (NH) women", subhead: "by age in Fulton County, Georgia"},
		"compare": {headline: "Asthma and Uninsured people", subhead: "by race/ethnicity in Añasco Municipio, Puerto Rico and the United States"},
		"longest": {headline: "Adherence to beta-blockers post-heart attack and Adherence to renin angiotensin system antagonists", subhead: "by low income subsidy in Southeast Fairbanks Census Area, Alaska and Yellow Medicine County, Minnesota"},
	}
	for name, report := range samples {
		data, err := renderShareImage(report)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(out, name+".png"), data, 0644); err != nil {
			t.Fatal(err)
		}
	}
}
