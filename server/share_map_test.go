package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func hexColors(t *testing.T, hexes ...string) []color.RGBA {
	t.Helper()
	out := parseColorList(hexes)
	if len(out) != len(hexes) {
		t.Fatalf("bad color in %v", hexes)
	}
	return out
}

func colorHex(c color.RGBA) string { return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B) }

// mapScaleParity is testdata/map_scale_parity.json, which the app's
// colorSchemes.test.ts reads too, so both sides check one set of colors.
type mapScaleParity struct {
	Stepped []struct {
		Name        string    `json:"name"`
		Colors      []string  `json:"colors"`
		Breakpoints []float64 `json:"breakpoints"`
		Values      []float64 `json:"values"`
		Want        []string  `json:"want"`
	} `json:"stepped"`
	Symlog struct {
		Name   string       `json:"name"`
		Values []float64    `json:"values"`
		Steps  [][2]float64 `json:"steps"`
	} `json:"symlog"`
}

func TestMapScaleParity(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "map_scale_parity.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parity mapScaleParity
	if err := json.Unmarshal(raw, &parity); err != nil {
		t.Fatal(err)
	}
	for _, tc := range parity.Stepped {
		t.Run(tc.Name, func(t *testing.T) {
			scale := steppedMapScale(tc.Values, hexColors(t, tc.Colors...), tc.Breakpoints)
			var got []string
			for _, v := range tc.Values {
				if v != 0 { // zero takes the map's zero color, not the scale's
					got = append(got, colorHex(scale(v)))
				}
			}
			if fmt.Sprint(got) != fmt.Sprint(tc.Want) {
				t.Errorf("got %v, want %v", got, tc.Want)
			}
		})
	}

	// The unknowns map reads its colors off the app's interpolator, sampled
	// at build time, so what Go owns is each value's step on that ramp.
	t.Run(parity.Symlog.Name, func(t *testing.T) {
		ramp := make([]color.RGBA, 256)
		for i := range ramp {
			ramp[i] = color.RGBA{uint8(i), 0, 0, 0xff}
		}
		scale := symlogMapScale(parity.Symlog.Values, ramp)
		for _, step := range parity.Symlog.Steps {
			if got := scale(step[0]).R; float64(got) != step[1] {
				t.Errorf("%v: step %d, want %v", step[0], got, step[1])
			}
		}
	})
}

func TestLoadShareMaps(t *testing.T) {
	useTestShareObjects(t)
	dir := t.TempDir()
	geoDir := filepath.Join(dir, shareGeoDirname)
	os.MkdirAll(geoDir, 0755)
	square := func(x float32) string { return fmt.Sprintf("[[%g,0,%g,0,%g,10,%g,10]]", x, x+10, x+10, x) }
	os.WriteFile(filepath.Join(geoDir, "states.json"), []byte(`{"box":1000,"shapes":{`+
		`"13":`+square(0)+`,"06":`+square(10)+`,"48":`+square(20)+`,"36":`+square(30)+`}}`), 0644)
	meta := testMeta(t, dir)
	pal := meta.palette

	t.Run("rate map colors each state as the app's map does", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardMap}})
		if report.card != shareCardMap {
			t.Fatalf("card = %q, want the rate map", report.card)
		}
		chart, gen, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.regions == nil {
			t.Fatalf("chart = %+v, err = %v", chart, err)
		}
		if gen != 7 || chart.label != "HIV diagnoses" || chart.source != "Source: CDC" || len(chart.legend) != 6 {
			t.Errorf("gen %d, label %q, source %q, %d legend colors", gen, chart.label, chart.source, len(chart.legend))
		}
		// Georgia and California have rates, Texas is withheld, New York has
		// no row; regions come in drawing order, withheld last.
		var order []string
		fill := map[string]string{}
		for _, r := range chart.regions {
			order = append(order, r.fips)
			fill[r.fips] = colorHex(r.fill)
		}
		if fmt.Sprint(order) != "[06 13 36 48]" {
			t.Errorf("order = %v", order)
		}
		if fill["36"] != colorHex(pal.altWhite) || fill["48"] != colorHex(pal.altGray) {
			t.Errorf("no data %v, withheld %v", fill["36"], fill["48"])
		}
	})

	t.Run("rate map draws the group the link selects", func(t *testing.T) {
		load := func(group string) *shareChartData {
			t.Helper()
			report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardMap}, "group1": {group}})
			chart, _, err := loadShareChart(context.Background(), report, meta)
			if err != nil || chart == nil || chart.regions == nil {
				t.Fatalf("chart = %+v, err = %v", chart, err)
			}
			return chart
		}
		chart := load("Black.NH")
		if chart.label != "HIV diagnoses: Black (NH)" || chart.selection != "Black.NH" {
			t.Errorf("label %q, selection %q", chart.label, chart.selection)
		}
		// Only Georgia has a rate for the group; California has none.
		fill := map[string]string{}
		for _, r := range chart.regions {
			fill[r.fips] = colorHex(r.fill)
		}
		if fill["06"] != colorHex(pal.altWhite) || fill["13"] == colorHex(pal.altWhite) {
			t.Errorf("fills = %v", fill)
		}
		// A group the dataset doesn't have keeps the overall map.
		if chart := load("Nobody"); chart.label != "HIV diagnoses" || chart.selection != "" {
			t.Errorf("unknown group: label %q, selection %q", chart.label, chart.selection)
		}
	})

	t.Run("unknowns map takes each state's highest unknown share", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardUnknownsMap}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.regions == nil {
			t.Fatalf("chart = %+v, err = %v", chart, err)
		}
		if chart.label != "Share of total HIV diagnoses with unknown race/ethnicity" || len(chart.legend) != len(pal.unknownsRamp) {
			t.Errorf("label %q, %d legend colors", chart.label, len(chart.legend))
		}
		// Georgia's unknown ethnicity (40) beats its unknown race (10), so it
		// is the darkest; California's zero takes the zero color.
		fill := map[string]string{}
		for _, r := range chart.regions {
			fill[r.fips] = colorHex(r.fill)
		}
		if fill["13"] != colorHex(pal.unknownsRamp[len(pal.unknownsRamp)-1]) || fill["06"] != colorHex(pal.unknownsZero) {
			t.Errorf("fills = %v", fill)
		}
	})

	t.Run("highest / lowest view keeps the extreme places, white elsewhere", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardMap}, "extremes": {"true"}})
		if report.params.Get("extremes") != "true" {
			t.Fatalf("params = %v", report.params)
		}
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.regions == nil {
			t.Fatalf("chart = %+v, err = %v", chart, err)
		}
		if chart.label != "HIV diagnoses (only states/territories with rate extremes)" || !chart.grayOutlines {
			t.Errorf("label %q, gray outlines %v", chart.label, chart.grayOutlines)
		}
		// One at each end: California lowest, Georgia highest. Texas's
		// withheld rate is outside the view, so white, not gray.
		fill := map[string]string{}
		for _, r := range chart.regions {
			fill[r.fips] = colorHex(r.fill)
		}
		if fill["13"] == colorHex(pal.altWhite) || fill["06"] == colorHex(pal.altWhite) || fill["48"] != colorHex(pal.altWhite) {
			t.Errorf("fills = %v", fill)
		}
	})

	t.Run("a state map without shapes keeps the bar chart", func(t *testing.T) {
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.13"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardMap}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.regions != nil || len(chart.bars) == 0 {
			t.Errorf("chart = %+v, err = %v", chart, err)
		}
	})
}

func TestShareImageDrawsMap(t *testing.T) {
	pal := testPalette(t)
	pal.unknownsRamp = []color.RGBA{{0, 0, 0xff, 0xff}}
	chart := &shareChartData{label: "HIV diagnoses", source: "Source: CDC", legend: hexColors(t, "#f2e62f", "#185e49"),
		regions: []shareRegion{
			{rings: [][]float32{{0, 0, 100, 0, 100, 100, 0, 100}}, fill: color.RGBA{0xf2, 0xe6, 0x2f, 0xff}},
			{rings: [][]float32{{100, 0, 200, 0, 200, 100, 100, 100}}, fill: pal.altWhite, kind: shareRegionNoData},
		}}
	if _, err := renderShareImage(shareReport{headline: "New HIV diagnoses", subhead: "by race/ethnicity in the United States"}, chart, pal); err != nil {
		t.Fatal(err)
	}
}

func TestFillShapesLeavesHoles(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 30, 30))
	red := color.RGBA{0xff, 0, 0, 0xff}
	// A square with a square hole wound the other way, as geoPath emits a
	// county around an independent city.
	fillShapes(img, img.Bounds(), [][][2]float32{
		{{0, 0}, {30, 0}, {30, 30}, {0, 30}},
		{{10, 10}, {10, 20}, {20, 20}, {20, 10}},
	}, red)
	if img.RGBAAt(5, 5) != red || img.RGBAAt(15, 15) == red {
		t.Errorf("ring %v, hole %v", img.RGBAAt(5, 5), img.RGBAAt(15, 15))
	}
}

func TestMapExtremesParity(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "map_extremes_parity.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parity struct {
		Cases []struct {
			Name            string
			Size            int
			Rows            [][2]any
			Lowest, Highest []string
		}
	}
	if err := json.Unmarshal(raw, &parity); err != nil {
		t.Fatal(err)
	}
	for _, tc := range parity.Cases {
		var order []string
		values := map[string]float64{}
		for _, row := range tc.Rows {
			fips := row[0].(string)
			order = append(order, fips)
			values[fips] = row[1].(float64)
		}
		lowest, highest := extremePlaces(order, values, tc.Size)
		if fmt.Sprint(lowest) != fmt.Sprint(tc.Lowest) || fmt.Sprint(highest) != fmt.Sprint(tc.Highest) {
			t.Errorf("%s: lowest %v highest %v, want %v %v", tc.Name, lowest, highest, tc.Lowest, tc.Highest)
		}
	}
}

func TestShareMapCityRegion(t *testing.T) {
	useTestShareObjects(t)
	dir := t.TempDir()
	geoDir := filepath.Join(dir, shareGeoDirname)
	os.MkdirAll(geoDir, 0755)
	os.WriteFile(filepath.Join(geoDir, "counties-13.json"), []byte(`{"box":1000,"shapes":{`+
		`"13121":[[0,0,10,0,10,10,0,10]],"13089":[[10,0,20,0,20,10,10,10]],"13067":[[20,0,30,0,30,10,20,10]]}}`), 0644)
	meta := testMeta(t, dir)
	describe := func(q url.Values) shareReport {
		t.Helper()
		q.Set("dt1", "hiv_diagnoses")
		q.Set("card", shareCardMap)
		report, _ := meta.describeReport(q)
		return report
	}

	// The legacy atl=true opens the region too, and links name it by id.
	report := describe(url.Values{"mls": {"1.hiv-3.13"}, "atl": {"true"}})
	if report.cityRegion != "atl" || report.params.Get("city") != "atl" || report.params.Has("atl") {
		t.Fatalf("region %q, params %v", report.cityRegion, report.params)
	}
	chart, _, err := loadShareChart(context.Background(), report, meta)
	if err != nil || chart == nil || chart.regions == nil {
		t.Fatalf("chart = %+v, err = %v", chart, err)
	}
	if chart.label != "HIV diagnoses in the 1-county Test Region" || len(chart.regions) != 1 || chart.regions[0].fips != "13121" {
		t.Errorf("label %q, regions %+v", chart.label, chart.regions)
	}

	// A region in another state, or one that doesn't exist, is ignored.
	for _, q := range []url.Values{{"mls": {"1.hiv-3.06"}, "city": {"atl"}}, {"mls": {"1.hiv-3.13"}, "city": {"nowhere"}}} {
		if r := describe(q); r.cityRegion != "" || r.params.Has("city") {
			t.Errorf("%v: region %q, params %v", q, r.cityRegion, r.params)
		}
	}
}

