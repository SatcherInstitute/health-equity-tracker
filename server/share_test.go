package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/color"
	"image/png"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sort"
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
      "sex|county": {"dataset": "chr_data-sex_county_current", "metric": "diabetes_per_100k", "label": "cases per 100k adults", "exclude": ["Unknown"], "source": "CHR"}
    }},
    "hiv_prevalence": {"name": "HIV prevalence", "topic": "hiv"},
    "hiv_diagnoses": {"name": "New HIV diagnoses", "topic": "hiv", "charts": {
      "race_and_ethnicity|national": {"dataset": "cdc_hiv_data-race_and_ethnicity_national_current", "metric": "hiv_diagnoses_per_100k", "label": "HIV diagnoses per 100k", "exclude": ["Unknown", "Unrepresented race (NH)"], "source": "CDC",
        "trends": {"dataset": "cdc_hiv_data-race_and_ethnicity_national_historical", "metric": "hiv_diagnoses_per_100k", "title": "HIV diagnoses per 100k over time", "exclude": ["Unknown", "Not Hispanic or Latino"], "colorKeys": {"White (NH)": "White W"}},
        "inequity": {"dataset": "cdc_hiv_data-race_and_ethnicity_national_historical", "metric": "hiv_diagnoses_pct_relative_inequity", "title": "Historical relative inequity for new HIV diagnoses", "exclude": ["All", "Unknown", "Not Hispanic or Latino"]},
        "shares": {"dataset": "cdc_hiv_data-race_and_ethnicity_national_current", "title": "Population vs. distribution of total HIV diagnoses", "share": "hiv_diagnoses_pct_share", "shareLabel": "% of HIV diagnoses", "population": "hiv_population_pct", "populationLabel": "% of population", "exclude": ["All", "Unknown", "Not Hispanic or Latino"]},
        "map": {"dataset": "cdc_hiv_data-race_and_ethnicity_state_current", "metric": "hiv_diagnoses_per_100k", "title": "HIV diagnoses", "colors": ["#f2e62f", "#b9ce3a", "#7db640", "#3e9b42", "#027e47", "#185e49"], "zero": "#fff9c1", "suppressed": "hiv_diagnoses_per_100k_is_suppressed", "source": "CDC"},
        "unknownsMap": {"dataset": "cdc_hiv_data-race_and_ethnicity_state_current", "metric": "hiv_diagnoses_pct_share", "title": "Share of total HIV diagnoses with unknown race/ethnicity", "groups": ["Unknown", "Unknown race", "Unknown ethnicity"], "source": "CDC"}},
      "race_and_ethnicity|state": {"dataset": "cdc_hiv_data-race_and_ethnicity_state_current", "metric": "hiv_diagnoses_per_100k", "label": "HIV diagnoses per 100k", "exclude": ["Unknown", "Unknown race", "Unknown ethnicity"], "source": "CDC",
        "map": {"dataset": "cdc_hiv_data-race_and_ethnicity_county_current", "metric": "hiv_diagnoses_per_100k", "title": "HIV diagnoses", "colors": ["#f2e62f", "#185e49"], "zero": "#fff9c1", "source": "CDC"}},
      "sex|county": {"dataset": "cdc_hiv_data-sex_county_current", "metric": "hiv_diagnoses_per_100k", "label": "HIV diagnoses per 100k", "exclude": ["Unknown"], "source": "CDC"}
    }},
    "hiv_prevalence_black_women": {"name": "HIV prevalence for Black (NH) women", "topic": "hiv_black_women",
      "demographics": {"national": ["age"], "state": ["age"]},
      "charts": {
        "age|national": {"dataset": "cdc_hiv_data-black_women_by_age_national_current", "metric": "hiv_prevalence_black_women_per_100k", "label": "prevalence per 100k", "exclude": ["Unknown"], "source": "CDC",
          "allLabel": "All Black Women"}
      }},
    "poverty": {"name": "People below the poverty line", "topic": "poverty",
      "demographics": {"national": ["race_and_ethnicity", "age", "sex"], "state": ["race_and_ethnicity", "age", "sex"], "county": ["race_and_ethnicity"]}}
  },
  "places": {"00": "the United States", "13": "Georgia", "06": "California", "13121": "Fulton County, Georgia"},
  "pages": {"/methodology": {"title": "Methodology", "description": "How the tracker works."}, "/methodology/glossary": {"title": "Glossary", "description": "Definitions of terms."}},
  "childPlaces": {"00": "states/territories", "13": "counties", "06": "counties"},
  "cityRegions": {"atl": {"stateFips": "13", "counties": ["13121"], "label": "1-county Test Region"}},
  "mapExtremesCount": 1,
  "demographics": {"race_and_ethnicity": "race/ethnicity", "age": "age", "sex": "sex", "fips": "FIPS codes"},
  "groupShortLabels": {"Black or African American (NH)": "Black (NH)", "Hispanic or Latino": "Hisp/Lat", "White (NH)": "White (NH)", "Asian (NH)": "Asian (NH)"},
  "groupLabels": {"race_and_ethnicity": "{group}", "age": "Ages {group}", "sex": "{group}"},
  "groupColors": {"All": "#fcb431", "Black or African American (NH)": "#a5cdc0", "Hispanic or Latino": "#b0619d"},
  "fallbackGroupColors": ["#00bcd4", "#547d6b", "#e9628b"],
  "defaultDemographic": "race_and_ethnicity",
  "unknownsMap": {"ramp": ["#d3eece", "#5db9cb", "#0b61a2"], "zero": "#d3eece"},
  "colors": {"altGreen": "#0b5240", "darkGreen": "#083f31", "altBlack": "#383838", "altWhite": "#fefefe", "footerColor": "#edf3f0", "groupGreen": "#7db640", "timePastelGreen": "#547d6b", "altDark": "#5f6368", "altGray": "#bdbdbd", "timeYellow": "#fcb431", "exploreBgColor": "#f1f4f8", "barChartLight": "#91c684", "barChartDark": "#0b5420"}
}`

// testMeta is the fixture meta, as a build in dir would load it.
func testMeta(t *testing.T, dir string) *shareMeta {
	t.Helper()
	meta, err := parseShareMeta([]byte(testShareMeta), dir)
	if err != nil {
		t.Fatal(err)
	}
	return meta
}

// testPalette is the palette the fixture meta carries.
func testPalette(t *testing.T) sharePalette {
	t.Helper()
	return testMeta(t, t.TempDir()).palette
}

// Rows shaped like the exported NDJSON files, keyed by GCS object name.
var testShareObjects = map[string]string{
	"cdc_hiv_data-race_and_ethnicity_national_current.json": `{"state_fips":"00","race_and_ethnicity":"Asian (NH)","hiv_diagnoses_per_100k":5.6,"hiv_diagnoses_pct_share":2.6,"hiv_population_pct":6.1}
{"state_fips":"00","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":40.1,"hiv_diagnoses_pct_share":40.2,"hiv_population_pct":12.4}
{"state_fips":"00","race_and_ethnicity":"Hispanic or Latino","hiv_diagnoses_per_100k":20.4,"hiv_diagnoses_pct_share":29.1,"hiv_population_pct":null}
{"state_fips":"00","race_and_ethnicity":"White (NH)","hiv_diagnoses_per_100k":4.8,"hiv_diagnoses_pct_share":24.6,"hiv_population_pct":59.3}
{"state_fips":"00","race_and_ethnicity":"Native Hawaiian and Pacific Islander (NH)","hiv_diagnoses_per_100k":null,"hiv_diagnoses_per_100k_is_suppressed":true,"hiv_diagnoses_pct_share":null,"hiv_population_pct":0.2}
{"state_fips":"00","race_and_ethnicity":"Unrepresented race (NH)","hiv_diagnoses_per_100k":3.0}
{"state_fips":"00","race_and_ethnicity":"Indigenous (NH)","hiv_diagnoses_per_100k":null}
{"state_fips":"00","race_and_ethnicity":"Unknown","hiv_diagnoses_pct_share":8.1}
{"state_fips":"00","race_and_ethnicity":"All","hiv_diagnoses_per_100k":12.7,"hiv_diagnoses_pct_share":100,"hiv_population_pct":100}
`,
	// 2021 is missing for Hispanic or Latino, so its line breaks there.
	"cdc_hiv_data-race_and_ethnicity_national_historical.json": `{"state_fips":"00","time_period":"2019","race_and_ethnicity":"All","hiv_diagnoses_per_100k":13.2}
{"state_fips":"00","time_period":"2020","race_and_ethnicity":"All","hiv_diagnoses_per_100k":11.1}
{"state_fips":"00","time_period":"2021","race_and_ethnicity":"All","hiv_diagnoses_per_100k":12.7}
{"state_fips":"00","time_period":"2019","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":42.0,"hiv_diagnoses_pct_relative_inequity":312.5}
{"state_fips":"00","time_period":"2021","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":40.1,"hiv_diagnoses_pct_relative_inequity":290.1}
{"state_fips":"00","time_period":"2020","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":36.5,"hiv_diagnoses_pct_relative_inequity":301.0}
{"state_fips":"00","time_period":"2019","race_and_ethnicity":"Hispanic or Latino","hiv_diagnoses_per_100k":21.0,"hiv_diagnoses_pct_relative_inequity":21.4}
{"state_fips":"00","time_period":"2022","race_and_ethnicity":"Hispanic or Latino","hiv_diagnoses_per_100k":20.4,"hiv_diagnoses_pct_relative_inequity":18.9}
{"state_fips":"00","time_period":"2020","race_and_ethnicity":"Hispanic or Latino","hiv_diagnoses_per_100k":null}
{"state_fips":"00","time_period":"2019","race_and_ethnicity":"Unknown","hiv_diagnoses_per_100k":3.0,"hiv_diagnoses_pct_relative_inequity":4.0}
{"state_fips":"00","time_period":"2019","race_and_ethnicity":"White (NH)","hiv_diagnoses_per_100k":5.0,"hiv_diagnoses_pct_relative_inequity":-55.2}
{"state_fips":"00","time_period":"2020","race_and_ethnicity":"White (NH)","hiv_diagnoses_per_100k":4.8,"hiv_diagnoses_pct_relative_inequity":-57.0}
`,
	"cdc_hiv_data-sex_county_current-13.json": `{"county_fips":"13089","sex":"Male","hiv_diagnoses_per_100k":70.0}
{"county_fips":"13121","sex":"Female","hiv_diagnoses_per_100k":19.1}
{"county_fips":"13121","sex":"Male","hiv_diagnoses_per_100k":93.4}
{"county_fips":"13121","sex":"All","hiv_diagnoses_per_100k":54.9}
`,
	"cdc_hiv_data-race_and_ethnicity_state_current.json": `{"state_fips":"13","race_and_ethnicity":"All","hiv_diagnoses_per_100k":30.2}
{"state_fips":"13","race_and_ethnicity":"Black or African American (NH)","hiv_diagnoses_per_100k":61.5}
{"state_fips":"13","race_and_ethnicity":"White (NH)","hiv_diagnoses_per_100k":9.8}
{"state_fips":"13","race_and_ethnicity":"Unknown race","hiv_diagnoses_pct_share":10}
{"state_fips":"13","race_and_ethnicity":"Unknown ethnicity","hiv_diagnoses_pct_share":40}
{"state_fips":"06","race_and_ethnicity":"All","hiv_diagnoses_per_100k":10.4}
{"state_fips":"06","race_and_ethnicity":"Unknown race","hiv_diagnoses_pct_share":0}
{"state_fips":"48","race_and_ethnicity":"All","hiv_diagnoses_per_100k":null,"hiv_diagnoses_per_100k_is_suppressed":true}
`,
	"cdc_hiv_data-race_and_ethnicity_county_current-13.json": `{"county_fips":"13121","race_and_ethnicity":"All","hiv_diagnoses_per_100k":50.0}
{"county_fips":"13089","race_and_ethnicity":"All","hiv_diagnoses_per_100k":20.0}
{"county_fips":"13067","race_and_ethnicity":"All","hiv_diagnoses_per_100k":30.0}
`,
	"cdc_hiv_data-black_women_by_age_national_current.json": `{"state_fips":"00","age":"All","hiv_prevalence_black_women_per_100k":1100.4}
{"state_fips":"00","age":"25-34","hiv_prevalence_black_women_per_100k":950.2}
{"state_fips":"00","age":"13-24","hiv_prevalence_black_women_per_100k":120.6}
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
		imageAlt            string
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
			// The card param names the card a link points to. A card with no
			// share image of its own keeps the rate bar chart's image.
			name:   "card without its own share image keeps the bar chart",
			target: "/exploredata?mls=1.diabetes-3.13&demo=sex&card=rate-map",
			title:  "Diabetes by sex in Georgia",
			imageParams: url.Values{
				"mls": {"1.diabetes-3.13"}, "dt1": {"diabetes"}, "demo": {"sex"}, "v": {shareImageVersion},
			},
		},
		{
			name:   "the rates over time card gets its own image",
			target: "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=rates-over-time",
			title:  "New HIV diagnoses by race/ethnicity in the United States",
			imageParams: url.Values{
				"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "demo": {"race_and_ethnicity"}, "card": {"rates-over-time"}, "v": {shareImageVersion},
			},
			imageAlt: "Health Equity Tracker: New HIV diagnoses by race/ethnicity in the United States, with a chart of HIV diagnoses per 100k by group",
		},
		{
			name:   "the population vs. distribution card gets its own image",
			target: "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=population-vs-distribution",
			title:  "New HIV diagnoses by race/ethnicity in the United States",
			imageParams: url.Values{
				"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "demo": {"race_and_ethnicity"}, "card": {"population-vs-distribution"}, "v": {shareImageVersion},
			},
			imageAlt: "Health Equity Tracker: New HIV diagnoses by race/ethnicity in the United States, with a chart of population vs. distribution of total HIV diagnoses by group",
		},
		{
			name:   "the rate map card names its title, keeping an acronym's case",
			target: "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=rate-map",
			title:  "New HIV diagnoses by race/ethnicity in the United States",
			imageParams: url.Values{
				"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "demo": {"race_and_ethnicity"}, "card": {"rate-map"}, "v": {shareImageVersion},
			},
			imageAlt: "Health Equity Tracker: New HIV diagnoses by race/ethnicity in the United States, with a chart of HIV diagnoses",
		},
		{
			name:   "the population vs. distribution card without shares keeps the bar chart",
			target: "/exploredata?mls=1.diabetes-3.13&demo=sex&card=population-vs-distribution",
			title:  "Diabetes by sex in Georgia",
			imageParams: url.Values{
				"mls": {"1.diabetes-3.13"}, "dt1": {"diabetes"}, "demo": {"sex"}, "v": {shareImageVersion},
			},
		},
		{
			name:   "the rates over time card without a series keeps the bar chart",
			target: "/exploredata?mls=1.diabetes-3.13&demo=sex&card=rates-over-time",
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
			name:   "comparing a state with a county keeps only what the county offers",
			target: "/exploredata?mls=1.poverty-3.13-5.13121&mlp=comparegeos&demo=age",
			title:  "People below the poverty line by race/ethnicity in Georgia and Fulton County, Georgia",
		},
		{
			name:   "comparing two states keeps a demographic both offer",
			target: "/exploredata?mls=1.poverty-3.13-5.06&mlp=comparegeos&demo=age",
			title:  "People below the poverty line by age in Georgia and California",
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
			if tc.imageAlt != "" {
				if got := metaContent(t, page, "og:image:alt"); got != tc.imageAlt {
					t.Errorf("og:image:alt = %q, want %q", got, tc.imageAlt)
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
		"/aboutus",                            // a page with no entry of its own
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

func TestShareImageDrawsTrends(t *testing.T) {
	// Runs drawShareTrends in CI: the sample tests that also draw it skip without env vars.
	useTestShareObjects(t)
	rr := httptest.NewRecorder()
	shareImageHandler(writeShareSite(t, true)).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=rates-over-time", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rr.Code, rr.Body.String())
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
		t.Errorf("Cache-Control %q; the trend data didn't load", cc)
	}
	img, err := png.Decode(bytes.NewReader(rr.Body.Bytes()))
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if b := img.Bounds(); b.Dx() != shareImageWidth || b.Dy() != shareImageHeight {
		t.Errorf("size %dx%d", b.Dx(), b.Dy())
	}
}

func TestShareImageDrawsInequity(t *testing.T) {
	// Draws the relative inequity lines and zero line through the handler, in CI.
	useTestShareObjects(t)
	rr := httptest.NewRecorder()
	shareImageHandler(writeShareSite(t, true)).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=inequities-over-time", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rr.Code, rr.Body.String())
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
		t.Errorf("Cache-Control %q; the inequity data didn't load", cc)
	}
	if _, err := png.Decode(bytes.NewReader(rr.Body.Bytes())); err != nil {
		t.Fatalf("decode: %v", err)
	}
}

func TestShareImageDrawsShares(t *testing.T) {
	// Draws the population vs. distribution pairs through the handler, in CI.
	useTestShareObjects(t)
	rr := httptest.NewRecorder()
	shareImageHandler(writeShareSite(t, true)).ServeHTTP(rr, httptest.NewRequest(http.MethodGet, shareImagePath+"?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=population-vs-distribution", nil))
	if rr.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rr.Code, rr.Body.String())
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
		t.Errorf("Cache-Control %q; the share data didn't load", cc)
	}
	if _, err := png.Decode(bytes.NewReader(rr.Body.Bytes())); err != nil {
		t.Fatalf("decode: %v", err)
	}
}

func TestSortSharePairs(t *testing.T) {
	bars := []shareBar{{group: "$75k+"}, {group: "$15k-$25k"}, {group: "Under $15k"}}
	sortSharePairs(bars, "income")
	if got := bars[0].group + ", " + bars[1].group + ", " + bars[2].group; got != "Under $15k, $15k-$25k, $75k+" {
		t.Errorf("income: %s", got)
	}
	bars = []shareBar{{group: "white (NH)"}, {group: "Asian (NH)"}, {group: "Black or African American (NH)"}}
	sortSharePairs(bars, "race_and_ethnicity")
	if got := bars[0].group + ", " + bars[1].group + ", " + bars[2].group; got != "Asian (NH), Black or African American (NH), white (NH)" {
		t.Errorf("race: %s", got)
	}
}

// Mirrors "gives unmapped groups distinct fallback colors" in groupColors.test.ts:
// Female's mapped color is the first fallback color, so the unmapped groups
// take the second and third, in name order.
func TestLineColors(t *testing.T) {
	first, second, third := color.RGBA{0x11, 0x11, 0x11, 0xff}, color.RGBA{0x22, 0x22, 0x22, 0xff}, color.RGBA{0x33, 0x33, 0x33, 0xff}
	neutral, yellow := color.RGBA{0x5f, 0x63, 0x68, 0xff}, color.RGBA{0xfc, 0xb4, 0x31, 0xff}
	pal := sharePalette{
		altDark: neutral, timeYellow: yellow,
		groups:   map[string]color.RGBA{"Female": first},
		fallback: []color.RGBA{first, second, third},
	}
	line := func(key string) shareLine { return shareLine{colorKey: key} }

	got := pal.lineColors([]shareLine{line("Zebra"), line("Female"), line("Apple"), {colorKey: "All", isAll: true}})
	want := []color.RGBA{third, first, second, yellow}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("line %d: got %v, want %v", i, got[i], want[i])
		}
	}

	// The order of the lines doesn't change a group's color.
	flipped := pal.lineColors([]shareLine{line("Apple"), line("Female"), line("Zebra")})
	if flipped[0] != second || flipped[2] != third {
		t.Errorf("flipped order: got %v", flipped)
	}

	// Colors repeat only after the fallbacks run out.
	many := pal.lineColors([]shareLine{line("a"), line("b"), line("c"), line("d"), line("Female")})
	if many[0] != second || many[1] != third || many[2] != second || many[3] != third {
		t.Errorf("past the fallbacks: got %v", many)
	}

	// With no fallback colors an unmapped group is the neutral color.
	pal.fallback = nil
	if c := pal.lineColors([]shareLine{line("Zebra")})[0]; c != neutral {
		t.Errorf("no fallbacks: got %v, want neutral", c)
	}
}

// The image checks for a trend on the lines it draws: past the legend's
// limit, the lines it leaves out can't supply the second time period.
func TestAgeStartOrdersUnderBucketsFirst(t *testing.T) {
	labels := []string{"65+", "20-24", "<20", "25-29"}
	sort.SliceStable(labels, func(i, j int) bool { return ageStart(labels[i]) < ageStart(labels[j]) })
	if want := []string{"<20", "20-24", "25-29", "65+"}; !slices.Equal(labels, want) {
		t.Errorf("got %v, want %v", labels, want)
	}
}

func TestDrawableTrends(t *testing.T) {
	line := func(xs ...float64) shareLine {
		l := shareLine{}
		for _, x := range xs {
			l.points = append(l.points, sharePoint{x, 1})
		}
		return l
	}
	if !drawableTrends([]shareLine{line(2020), line(2021)}, shareChartMinGroups) {
		t.Error("two groups across two periods should draw")
	}
	if drawableTrends([]shareLine{line(2020), line(2020)}, shareChartMinGroups) {
		t.Error("one period should not draw")
	}
	if drawableTrends([]shareLine{{isAll: true, points: []sharePoint{{2020, 1}, {2021, 1}}}, line(2020, 2021)}, shareChartMinGroups) {
		t.Error("one group besides All should not draw")
	}

	// A legend past its limit: every drawn line is in 2020, and only the two
	// left out reach 2021.
	var lines []shareLine
	for range shareLegendItems {
		lines = append(lines, line(2020))
	}
	lines = append(lines, line(2020, 2021), line(2020, 2021))
	if drawn, more := drawnShareLines(lines); len(drawn) != shareLegendItems || more != len(lines)-shareLegendFullItems {
		t.Fatalf("drawn %d, more %d", len(drawn), more)
	}
	if drawableTrends(lines, shareChartMinGroups) {
		t.Error("a trend only in the groups left out should not draw")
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
	raceChart := &shareChartData{
		label:  "HIV prevalence per 100k",
		source: "Source: CDC",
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
		source: "Source: CDC",
		bars: []shareBar{
			{label: "All", value: 54.9, isAll: true},
			{label: "Male", value: 93.4},
			{label: "Female", value: 19.1},
		},
	}
	ageChart := &shareChartData{
		label:  "% of adults with diabetes",
		source: "Source: AHR",
		bars: []shareBar{
			{label: "All", value: 11.9, isAll: true},
			{label: "18-44", value: 3.1},
			{label: "45-64", value: 14.5},
			{label: "65+", value: 22.8},
		},
	}
	pairLabels := &[2]string{"% of population", "% of HIV diagnoses"}
	sharesChart := &shareChartData{
		label: "Population vs. distribution of total HIV diagnoses", source: "Source: CDC", pairLabels: pairLabels,
		bars: []shareBar{
			{label: "Indigenous (NH)", population: 0.7, value: 1.1},
			{label: "Asian (NH)", population: 6.1, value: 2.6},
			{label: "Black (NH)", population: 12.4, value: 40.2},
			{label: "Hisp/Lat", population: 18.9, value: 29.1},
			{label: "NHPI (NH)", population: 0.2, value: 0.3},
			{label: "Two+ (NH)", population: 2.8, value: 2.1},
			{label: "White (NH)", population: 59.3, value: 24.6},
		},
	}
	sharesSexChart := &shareChartData{
		label: "Population vs. distribution of total HIV cases", source: "Source: CDC", pairLabels: pairLabels,
		bars: []shareBar{{label: "Female", population: 51.8, value: 21.3}, {label: "Male", population: 48.2, value: 78.7}},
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
		"trends-race":   {shareReport{headline: "HIV prevalence", subhead: "by race/ethnicity in the United States"}, trendsChart(10)},
		"shares-race":   {shareReport{headline: "New HIV diagnoses", subhead: "by race/ethnicity in the United States"}, sharesChart},
		"shares-sex":    {shareReport{headline: "HIV prevalence", subhead: "by sex in Fulton County, Georgia"}, sharesSexChart},
		"shares-long-legend": {shareReport{headline: "Schizophrenia", subhead: "by sex in the United States"}, &shareChartData{
			label: "Population vs. distribution of total schizophrenia cases", source: "Source: CMS",
			pairLabels: &[2]string{"% of beneficiary pop.", "% of beneficiary pop. diagnosed with schizophrenia"},
			bars:       sharesSexChart.bars,
		}},
		"trends-sex": {shareReport{headline: "New HIV diagnoses", subhead: "by sex in Fulton County, Georgia"}, trendsChart(3)},
	}
	for name, sample := range samples {
		pal := testPalette(t)
		pal.groups = parseGroupColors(sampleGroupColors)
		data, err := renderShareImage(sample.report, sample.chart, pal)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(out, name+".png"), data, 0644); err != nil {
			t.Fatal(err)
		}
	}
}

// The app's trends colors for the sample groups.
var sampleGroupColors = map[string]string{
	"All": "#fcb431", "g1": "#a5cdc0", "g2": "#b0619d", "g3": "#00bcd4", "g4": "#547d6b",
	"g5": "#e9628b", "g6": "#ad3d4f", "g7": "#ef7d45", "g8": "#255792", "g9": "#383838",
}

// trendsChart is a sample line chart of n series, All first, with a gap.
func trendsChart(n int) *shareChartData {
	chart := &shareChartData{label: "HIV prevalence per 100k over time", source: "Source: CDC", maxGap: 1}
	var lines []shareLine
	for i := range n {
		line := shareLine{label: fmt.Sprintf("Group %d (NH)", i), colorKey: fmt.Sprintf("g%d", i)}
		if i == 0 {
			line = shareLine{label: "All", colorKey: "All", isAll: true}
		}
		base := 1200.0 / float64(i+1)
		for year := 2008; year <= 2021; year++ {
			if i == 2 && year == 2014 {
				continue
			}
			trend := 1 - 0.02*float64(year-2008)*float64(i%3)
			line.points = append(line.points, sharePoint{float64(year), base*trend + 40*math.Sin(float64(year+i))})
		}
		lines = append(lines, line)
	}
	chart.lines = lines
	return chart
}

func TestLoadShareChart(t *testing.T) {
	useTestShareObjects(t)
	meta := testMeta(t, t.TempDir())

	t.Run("national race breakdown", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}})
		chart, gen, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil {
			t.Fatalf("chart=%v err=%v", chart, err)
		}
		if gen != 7 {
			t.Errorf("gen = %d", gen)
		}
		var got []string
		for _, b := range chart.bars {
			got = append(got, b.label)
		}
		// All first; groups ranked; the excluded group and the groups with no
		// value (suppressed or missing) are gone, as in the report's chart; race
		// labels are the short forms.
		want := "All, Black (NH), Hisp/Lat, Asian (NH), White (NH)"
		if strings.Join(got, ", ") != want {
			t.Errorf("bars:\n got %s\nwant %s", strings.Join(got, ", "), want)
		}
		if chart.source != "Source: CDC" {
			t.Errorf("source = %q", chart.source)
		}
	})

	t.Run("intersectional topic labels its All as the subgroup's total", func(t *testing.T) {
		// The dataset's All row is Black women's own total, not everyone's.
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv_black_women-3.00"}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil {
			t.Fatalf("chart=%v err=%v", chart, err)
		}
		var got []string
		for _, b := range chart.bars {
			got = append(got, b.label)
		}
		want := "All Black Women, 13-24, 25-34"
		if strings.Join(got, ", ") != want {
			t.Errorf("bars:\n got %s\nwant %s", strings.Join(got, ", "), want)
		}
		if !chart.bars[0].isAll {
			t.Error("the subgroup's total should still be drawn as the reference bar")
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
		if chart.source != "Source: CDC" {
			t.Errorf("source = %q", chart.source)
		}
	})

	t.Run("rates over time draws a line per group", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {"rates-over-time"}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.lines == nil {
			t.Fatalf("chart=%+v err=%v", chart, err)
		}
		var got []string
		for _, l := range chart.lines {
			var xs []string
			for _, p := range l.points {
				xs = append(xs, fmt.Sprint(p.x))
			}
			got = append(got, l.label+" "+strings.Join(xs, "/"))
		}
		// All first, then by latest value; points in time order; excluded
		// groups and missing values dropped.
		want := "All 2019/2020/2021, Black (NH) 2019/2020/2021, Hisp/Lat 2019/2022, White (NH) 2019/2020"
		if strings.Join(got, ", ") != want {
			t.Errorf("lines:\n got %s\nwant %s", strings.Join(got, ", "), want)
		}
		if chart.maxGap != 1 {
			t.Errorf("maxGap = %v", chart.maxGap)
		}
	})

	t.Run("relative inequity over time draws each group's inequity", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {"inequities-over-time"}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.lines == nil {
			t.Fatalf("chart=%+v err=%v", chart, err)
		}
		var got []string
		for _, l := range chart.lines {
			got = append(got, fmt.Sprint(l.label, " ", l.points[0].y))
		}
		// No All line, as in the app, and the inequity column, not the rate.
		want := "Black (NH) 312.5, Hisp/Lat 21.4, White (NH) -55.2"
		if strings.Join(got, ", ") != want {
			t.Errorf("lines:\n got %s\nwant %s", strings.Join(got, ", "), want)
		}
		if !chart.zeroLine || chart.label != "Historical relative inequity for new HIV diagnoses" {
			t.Errorf("zeroLine = %v, label = %q", chart.zeroLine, chart.label)
		}
	})

	t.Run("population vs. distribution pairs each group's two shares", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {"population-vs-distribution"}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.pairLabels == nil {
			t.Fatalf("chart=%+v err=%v", chart, err)
		}
		var got []string
		for _, b := range chart.bars {
			got = append(got, fmt.Sprintf("%s %v/%v", b.label, b.population, b.value))
		}
		// By the dataset's group name, as the app sorts them; All, Unknown and
		// groups with no share dropped; a missing population draws no light bar.
		want := "Asian (NH) 6.1/2.6, Black (NH) 12.4/40.2, Hisp/Lat 0/29.1, White (NH) 59.3/24.6"
		if strings.Join(got, ", ") != want {
			t.Errorf("bars:\n got %s\nwant %s", strings.Join(got, ", "), want)
		}
		if chart.label != "Population vs. distribution of total HIV diagnoses" || *chart.pairLabels != [2]string{"% of population", "% of HIV diagnoses"} {
			t.Errorf("label %q, pairLabels %v", chart.label, *chart.pairLabels)
		}
	})

	t.Run("time periods read as years", func(t *testing.T) {
		for in, want := range map[any]float64{"2019": 2019, "2020-07": 2020.5, 2016.0: 2016} {
			if got, ok := timePeriodYears(in); !ok || got != want {
				t.Errorf("timePeriodYears(%v) = %v, %v", in, got, ok)
			}
		}
		for _, in := range []any{"", "20x9", "2020-13", nil} {
			if _, ok := timePeriodYears(in); ok {
				t.Errorf("timePeriodYears(%v) should fail", in)
			}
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
	meta, err := parseShareMeta(raw, filepath.Dir(metaPath))
	if err != nil {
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
		chart, _, err := loadShareChart(context.Background(), report, meta)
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
			t.Logf("%s: %s (%d bars, %d lines, %s)", query, report.title(), len(chart.bars), len(chart.lines), chart.source)
		} else {
			t.Logf("%s: %s (no chart)", query, report.title())
		}
	}
}

func TestShareImageLogsOneLine(t *testing.T) {
	useTestShareObjects(t)
	var logs bytes.Buffer
	orig := shareLogOut
	shareLogOut = &logs
	origCache := shareImageCache
	shareImageCache = newByteCache(32*1024*1024, shareImageMaxAge)
	t.Cleanup(func() { shareLogOut, shareImageCache = orig, origCache })
	h := shareImageHandler(writeShareSite(t, true))

	for _, target := range []string{
		"?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=rate-map", // no map shapes here: the bar chart
		"?mls=1.hiv-3.00&dt1=hiv_diagnoses&card=rate-map", // the same image, from the cache
		"?mls=1.not_a_topic-3.13",                         // no report: the default image
	} {
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, shareImagePath+target, nil))
	}
	var got []shareImageEvent
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var entry struct {
			Severity   string          `json:"severity"`
			ShareImage shareImageEvent `json:"shareImage"`
		}
		if err := json.Unmarshal([]byte(line), &entry); err != nil || entry.Severity != "INFO" {
			t.Fatalf("line %q: %v", line, err)
		}
		got = append(got, entry.ShareImage)
	}
	if len(got) != 3 ||
		got[0].Outcome != shareImageChart || got[0].Card != shareCardMap || got[0].Kind != "bars" || got[0].Cached ||
		!got[1].Cached || got[2].Outcome != shareImageRedirect {
		t.Errorf("events = %+v", got)
	}
}
