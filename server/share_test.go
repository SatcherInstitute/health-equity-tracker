package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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
    "diabetes": {"name": "Diabetes", "topic": "diabetes", "charts": {
      "sex|county": {"dataset": "chr_data-sex_county_current", "metric": "diabetes_per_100k", "metricType": "per100k", "label": "cases per 100k adults", "exclude": ["Unknown"], "source": "CHR"}
    }},
    "hiv_prevalence": {"name": "HIV prevalence", "topic": "hiv"},
    "hiv_diagnoses": {"name": "New HIV diagnoses", "topic": "hiv", "charts": {
      "race_and_ethnicity|national": {"dataset": "cdc_hiv_data-race_and_ethnicity_national_current", "metric": "hiv_diagnoses_per_100k", "metricType": "per100k", "label": "HIV diagnoses per 100k", "exclude": ["Unknown", "Unrepresented race (NH)"], "source": "CDC"},
      "sex|county": {"dataset": "cdc_hiv_data-sex_county_current", "metric": "hiv_diagnoses_per_100k", "metricType": "per100k", "label": "HIV diagnoses per 100k", "exclude": ["Unknown"], "source": "CDC"}
    }},
    "hiv_prevalence_black_women": {"name": "HIV prevalence for Black (NH) women", "topic": "hiv_black_women",
      "demographics": {"national": ["age"], "state": ["age"]},
      "charts": {
        "age|national": {"dataset": "cdc_hiv_data-black_women_by_age_national_current", "metric": "hiv_prevalence_black_women_per_100k", "metricType": "per100k", "label": "prevalence per 100k", "exclude": ["Unknown"], "source": "CDC",
          "comparisonLabel": "All Black Women Ages 13+", "comparisonDataset": "cdc_hiv_data-sex_national_current", "comparisonMetric": "hiv_prevalence_per_100k"}
      }},
    "poverty": {"name": "People below the poverty line", "topic": "poverty"}
  },
  "places": {"00": "the United States", "13": "Georgia", "06": "California", "13121": "Fulton County, Georgia"},
  "demographics": {"race_and_ethnicity": "race/ethnicity", "age": "age", "sex": "sex", "fips": "FIPS codes"},
  "groupShortLabels": {"Black or African American (NH)": "Black (NH)", "Hispanic or Latino": "Hisp/Lat", "White (NH)": "White (NH)", "Asian (NH)": "Asian (NH)"},
  "defaultDemographic": "race_and_ethnicity",
  "colors": {"altGreen": "#0b5240", "darkGreen": "#083f31", "altBlack": "#383838", "altWhite": "#fefefe", "footerColor": "#edf3f0", "groupGreen": "#7db640", "timePastelGreen": "#547d6b", "altDark": "#5f6368", "timeYellow": "#fcb431", "exploreBgColor": "#f1f4f8"}
}`

// testPalette is the palette the fixture meta carries.
func testPalette(t *testing.T) sharePalette {
	t.Helper()
	var meta shareMeta
	if err := json.Unmarshal([]byte(testShareMeta), &meta); err != nil {
		t.Fatal(err)
	}
	pal, err := newSharePalette(meta.Colors)
	if err != nil {
		t.Fatal(err)
	}
	return pal
}

// Rows shaped like the exported NDJSON files, keyed by GCS object name.
var testShareObjects = map[string]string{
	"cdc_hiv_data-race_and_ethnicity_national_current.json": `{"state_fips":"00","race_and_ethnicity":"Asian (NH)","hiv_diagnoses_per_100k":5.6}
{"state_fips":"00","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":40.1}
{"state_fips":"00","race_and_ethnicity":"Hispanic or Latino","hiv_diagnoses_per_100k":20.4}
{"state_fips":"00","race_and_ethnicity":"White (NH)","hiv_diagnoses_per_100k":4.8}
{"state_fips":"00","race_and_ethnicity":"Native Hawaiian and Pacific Islander (NH)","hiv_diagnoses_per_100k":null,"hiv_diagnoses_per_100k_is_suppressed":true}
{"state_fips":"00","race_and_ethnicity":"Unrepresented race (NH)","hiv_diagnoses_per_100k":3.0}
{"state_fips":"00","race_and_ethnicity":"Indigenous (NH)","hiv_diagnoses_per_100k":null}
{"state_fips":"00","race_and_ethnicity":"All","hiv_diagnoses_per_100k":12.7}
`,
	"cdc_hiv_data-sex_county_current-13.json": `{"county_fips":"13089","sex":"Male","hiv_diagnoses_per_100k":70.0}
{"county_fips":"13121","sex":"Female","hiv_diagnoses_per_100k":19.1}
{"county_fips":"13121","sex":"Male","hiv_diagnoses_per_100k":93.4}
{"county_fips":"13121","sex":"All","hiv_diagnoses_per_100k":54.9}
`,
	"cdc_hiv_data-black_women_by_age_national_current.json": `{"state_fips":"00","age":"All","hiv_prevalence_black_women_per_100k":1100.4}
{"state_fips":"00","age":"25-34","hiv_prevalence_black_women_per_100k":950.2}
{"state_fips":"00","age":"13-24","hiv_prevalence_black_women_per_100k":120.6}
`,
	"cdc_hiv_data-sex_national_current.json": `{"state_fips":"00","sex":"Female","hiv_prevalence_per_100k":201.3}
{"state_fips":"00","sex":"All","hiv_prevalence_per_100k":386.1}
`,
	"cdc_hiv_data-manifest.json": `{"id":"cdc_hiv_data-race_and_ethnicity_national_current","topics":{"hiv_diagnoses":{"min":"2022","max":"2022"},"hiv_prep":{"min":"2017","max":"2022"}}}
{"id":"cdc_hiv_data-sex_county_current","topics":{"hiv_diagnoses":{"min":"2021","max":"2022"}}}
`,
}

// useTestShareObjects serves share chart reads from testShareObjects, with a
// fixed generation, and fails reads of anything else.
func useTestShareObjects(t *testing.T) {
	t.Helper()
	orig := readShareChartData
	readShareChartData = func(_ context.Context, name string) ([]byte, int64, error) {
		if data, ok := testShareObjects[name]; ok {
			return []byte(data), 7, nil
		}
		return nil, 0, fmt.Errorf("no such object %q", name)
	}
	t.Cleanup(func() { readShareChartData = orig })
}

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
		{
			name:   "a demographic the topic doesn't offer switches to one it does",
			target: "/exploredata?mls=1.hiv_black_women-3.13&demo=race_and_ethnicity",
			title:  "HIV prevalence for Black (NH) women by age in Georgia",
		},
		{
			name:   "compare topics opens on the second topic's own default",
			target: "/exploredata?mls=1.diabetes-3.hiv_black_women-5.13&mlp=comparevars",
			title:  "Diabetes and HIV prevalence for Black (NH) women by age in Georgia",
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

func TestShareMetaWithoutColorsIsIgnored(t *testing.T) {
	// A share-meta.json the card cannot be drawn from (here, no color tokens)
	// leaves the site on the default card rather than drawing a broken one.
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte(testIndexHTML), 0644)
	os.WriteFile(filepath.Join(dir, shareMetaFilename), []byte(`{"topics": {}, "places": {}}`), 0644)
	page := getIndex(t, dir, "/exploredata?mls=1.diabetes-3.13")
	if got := metaContent(t, page, "og:title"); got != "Health Equity Tracker" {
		t.Errorf("og:title = %q", got)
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
	useTestShareObjects(t)
	dir := writeShareSite(t, true)
	h := shareImageHandler(dir)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.hiv-3.13121&dt1=hiv_diagnoses&demo=sex", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rr.Code, rr.Body.String())
	}
	if ct := rr.Header().Get("Content-Type"); ct != "image/png" {
		t.Errorf("Content-Type %q", ct)
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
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

func TestShareImageWithoutItsDataIsNotCached(t *testing.T) {
	// The diabetes county file isn't in the fixtures, so the chart read fails.
	// The headline card is served, but nobody downstream may keep it.
	useTestShareObjects(t)
	rr := httptest.NewRecorder()
	shareImageHandler(writeShareSite(t, true)).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.diabetes-3.13121&demo=sex", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d", rr.Code)
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control %q, want no-store", cc)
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
	useTestShareObjects(t)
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
	per100k := shareValueFormatter("per100k")
	raceChart := &shareChartData{
		label:  "HIV prevalence per 100k",
		source: "Source: CDC, 2022",
		format: per100k,
		bars: []shareBar{
			{label: "All", value: 386.2, isAll: true},
			{label: "Black (NH)", value: 1229.7},
			{label: "Two+ (NH)", value: 1142.4},
			{label: "Hisp/Lat", value: 538.2},
			{label: "White (NH)", value: 177.3},
			{label: "NHPI (NH)", value: 175.3},
			{label: "Indigenous (NH)", value: 154.8},
			{label: "Asian (NH)", value: 98.3},
		},
	}
	sexChart := &shareChartData{
		label:  "HIV diagnoses per 100k",
		source: "Source: CDC, 2022",
		format: per100k,
		bars: []shareBar{
			{label: "All", value: 54.9, isAll: true},
			{label: "Male", value: 93.4},
			{label: "Female", value: 19.1},
		},
	}
	ageChart := &shareChartData{
		label:  "% of adults with diabetes",
		source: "Source: AHR, 2021–2022",
		format: shareValueFormatter("pct_rate"),
		bars: []shareBar{
			{label: "All", value: 11.9, isAll: true},
			{label: "18-44", value: 3.1},
			{label: "45-64", value: 14.5},
			{label: "65+", value: 22.8},
		},
	}
	samples := map[string]struct {
		report shareReport
		chart  *shareChartData
	}{
		"short":         {shareReport{headline: "Diabetes", subhead: "by race/ethnicity in Georgia"}, nil},
		"compare":       {shareReport{headline: "Asthma and Uninsured people", subhead: "by race/ethnicity in Añasco Municipio, Puerto Rico and the United States"}, nil},
		"longest":       {shareReport{headline: "Adherence to beta-blockers post-heart attack and Adherence to renin angiotensin system antagonists", subhead: "by low income subsidy in Southeast Fairbanks Census Area, Alaska and Yellow Medicine County, Minnesota"}, nil},
		"chart-race":    {shareReport{headline: "HIV prevalence", subhead: "by race/ethnicity in the United States"}, raceChart},
		"chart-sex":     {shareReport{headline: "New HIV diagnoses", subhead: "by sex in Fulton County, Georgia"}, sexChart},
		"chart-age":     {shareReport{headline: "Diabetes", subhead: "by age in Georgia"}, ageChart},
		"chart-longest": {shareReport{headline: "Adherence to renin angiotensin system antagonists", subhead: "by race/ethnicity in Southeast Fairbanks Census Area, Alaska"}, raceChart},
	}
	for name, sample := range samples {
		data, err := renderShareImage(sample.report, sample.chart, testPalette(t))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(out, name+".png"), data, 0644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLoadShareChart(t *testing.T) {
	useTestShareObjects(t)
	var meta shareMeta
	if err := json.Unmarshal([]byte(testShareMeta), &meta); err != nil {
		t.Fatal(err)
	}

	t.Run("national race breakdown", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}})
		chart, gen, err := loadShareChart(context.Background(), report, meta.GroupShortLabels)
		if err != nil || chart == nil {
			t.Fatalf("chart=%v err=%v", chart, err)
		}
		if gen != 7 {
			t.Errorf("gen = %d", gen)
		}
		var got []string
		for _, b := range chart.bars {
			got = append(got, b.label+"="+chart.format(b.value))
		}
		// All first; groups ranked; the excluded group and the groups with no
		// value (suppressed or missing) are gone, as in the report's chart; race
		// labels are the short forms; values are formatted as formatValue does.
		want := "All=13 Black (NH)=40 Hisp/Lat=20 Asian (NH)=6 White (NH)=5"
		if strings.Join(got, " ") != want {
			t.Errorf("bars:\n got %s\nwant %s", strings.Join(got, " "), want)
		}
		if chart.source != "Source: CDC, 2022" {
			t.Errorf("source = %q", chart.source)
		}
	})

	t.Run("intersectional topic draws the general population as All", func(t *testing.T) {
		// As RateBarChartCard does: the dataset's All row is the subgroup's own
		// total and takes its label, and All is the general population's rate.
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv_black_women-3.00"}})
		chart, _, err := loadShareChart(context.Background(), report, meta.GroupShortLabels)
		if err != nil || chart == nil {
			t.Fatalf("chart=%v err=%v", chart, err)
		}
		var got []string
		for _, b := range chart.bars {
			got = append(got, b.label+"="+chart.format(b.value))
		}
		want := "All=386 All Black Women Ages 13+=1,100 13-24=121 25-34=950"
		if strings.Join(got, " ") != want {
			t.Errorf("bars:\n got %s\nwant %s", strings.Join(got, " "), want)
		}
		if !chart.bars[0].isAll || chart.bars[1].isAll {
			t.Error("only the general population's bar should be drawn as All")
		}
	})

	t.Run("county rows come from the state's file and only that county", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.13121"}, "dt1": {"hiv_diagnoses"}, "demo": {"sex"}})
		chart, _, err := loadShareChart(context.Background(), report, nil)
		if err != nil || chart == nil {
			t.Fatalf("chart=%v err=%v", chart, err)
		}
		if len(chart.bars) != 3 || chart.bars[1].label != "Male" || chart.bars[1].value != 93.4 {
			t.Errorf("bars = %+v", chart.bars)
		}
		if chart.source != "Source: CDC, 2021–2022" {
			t.Errorf("source = %q", chart.source)
		}
	})

	t.Run("compare reports and unrecorded breakdowns draw no chart", func(t *testing.T) {
		for _, q := range []url.Values{
			{"mls": {"1.hiv-3.13-5.06"}, "mlp": {"comparegeos"}, "dt1": {"hiv_diagnoses"}},
			{"mls": {"1.hiv-3.13"}, "dt1": {"hiv_diagnoses"}, "demo": {"age"}},
		} {
			report, _ := meta.describeReport(q)
			if report.chart != nil {
				t.Errorf("%v: expected no chart spec", q)
			}
		}
	})

	t.Run("a missing file is an error, so the card is not cached without its chart", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.diabetes-3.13121"}, "demo": {"sex"}})
		if _, _, err := loadShareChart(context.Background(), report, nil); err == nil {
			t.Error("expected an error")
		}
	})
}

// TestShareValueFormatter checks the Go copy of formatValue against samples
// the frontend's shareFormatParity.test.ts checks formatValue against.
func TestShareValueFormatter(t *testing.T) {
	raw, err := os.ReadFile("testdata/share_format/samples.json")
	if err != nil {
		t.Fatal(err)
	}
	var samples []struct {
		MetricType string  `json:"metricType"`
		Value      float64 `json:"value"`
		Expected   string  `json:"expected"`
	}
	if err := json.Unmarshal(raw, &samples); err != nil {
		t.Fatal(err)
	}
	if len(samples) == 0 {
		t.Fatal("no samples")
	}
	for _, c := range samples {
		if got := shareValueFormatter(c.MetricType)(c.Value); got != c.Expected {
			t.Errorf("%s(%v) = %q, want %q (formatValue)", c.MetricType, c.Value, got, c.Expected)
		}
	}
}

// SHARE_IMAGE_OUT=/some/dir SHARE_IMAGE_LIVE=https://dev.healthequitytracker.org \
// SHARE_META=../frontend/build/share-meta.json \
// SHARE_IMAGE_QUERIES="mls=1.hiv-3.13121&demo=sex mls=1.poverty-3.00" \
// go test -run TestWriteLiveShareImages draws real reports from a deployed site's data, through the same routing the
// handler uses, for checking a design or routing change against real files.
func TestWriteLiveShareImages(t *testing.T) {
	out, base, metaPath := os.Getenv("SHARE_IMAGE_OUT"), os.Getenv("SHARE_IMAGE_LIVE"), os.Getenv("SHARE_META")
	if out == "" || base == "" || metaPath == "" {
		t.Skip("set SHARE_IMAGE_OUT, SHARE_IMAGE_LIVE and SHARE_META to draw live share images")
	}
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatal(err)
	}
	var meta shareMeta
	if err := json.Unmarshal(raw, &meta); err != nil {
		t.Fatal(err)
	}
	if meta.palette, err = newSharePalette(meta.Colors); err != nil {
		t.Fatal(err)
	}
	orig := readShareChartData
	t.Cleanup(func() { readShareChartData = orig })
	readShareChartData = func(ctx context.Context, name string) ([]byte, int64, error) {
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/dataset?name="+url.QueryEscape(name), nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			return nil, 0, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, 0, fmt.Errorf("%s: %s", name, resp.Status)
		}
		// The API serves a JSON array; the bucket holds NDJSON.
		var rows []json.RawMessage
		if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
			return nil, 0, err
		}
		var nd bytes.Buffer
		for _, row := range rows {
			nd.Write(row)
			nd.WriteByte('\n')
		}
		return nd.Bytes(), 1, nil
	}
	queries := strings.Fields(os.Getenv("SHARE_IMAGE_QUERIES"))
	if len(queries) == 0 {
		t.Fatal("set SHARE_IMAGE_QUERIES to the report queries to draw, separated by spaces")
	}
	for _, query := range queries {
		q, _ := url.ParseQuery(query)
		report, ok := meta.describeReport(q)
		if !ok {
			t.Errorf("%s: no report", query)
			continue
		}
		chart, _, err := loadShareChart(context.Background(), report, meta.GroupShortLabels)
		if err != nil {
			t.Errorf("%s: %v", query, err)
		}
		data, err := renderShareImage(report, chart, meta.palette)
		if err != nil {
			t.Fatal(err)
		}
		name := strings.NewReplacer("&", "_", "=", "-", ".", "", "|", "").Replace(query)
		if err := os.WriteFile(filepath.Join(out, name+".png"), data, 0644); err != nil {
			t.Fatal(err)
		}
		if chart != nil {
			t.Logf("%s: %s (%d bars, %s)", query, report.title(), len(chart.bars), chart.source)
		} else {
			t.Logf("%s: %s (no chart)", query, report.title())
		}
	}
}
