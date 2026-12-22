package main

import (
	"context"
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

// Mirrors 'createColorScale parity with the share image' in
// frontend/src/charts/choroplethMap/colorSchemes.test.ts: the same values
// take the same colors in the app's map and in the share image. The color
// lists are what mapColorRange writes to share-meta.json for each map.
func TestMapScaleParity(t *testing.T) {
	darkgreenHigherIsWorse := hexColors(t, "#f2e62f", "#b9ce3a", "#7db640", "#3e9b42", "#027e47", "#185e49")
	plasma := hexColors(t, "#5402a3", "#8b0aa5", "#b93389", "#db5b68", "#f48849", "#febc2b")
	viridisAdherence := hexColors(t, "#46327f", "#365c8d", "#267f8e", "#1fa187", "#4bc16c", "#9fda3a", "#f0e525")

	tests := []struct {
		name        string
		colors      []color.RGBA
		breakpoints []float64
		values      []float64
		want        []string
	}{
		{
			name:   "steps at the quantiles of the values above zero",
			colors: darkgreenHigherIsWorse,
			values: []float64{0, 1.5, 2, 2, 3, 7.25, 8, 12, 20, 40.5, 41, 55},
			want:   []string{"#f2e62f", "#b9ce3a", "#b9ce3a", "#b9ce3a", "#7db640", "#3e9b42", "#3e9b42", "#027e47", "#027e47", "#185e49", "#185e49"},
		},
		{
			name:   "gives each value its own step when there are fewer values than colors",
			colors: plasma,
			values: []float64{0, 5, 5, 10, 25},
			want:   []string{"#8b0aa5", "#8b0aa5", "#b93389", "#db5b68"},
		},
		{
			name:        "steps at the adherence breakpoints",
			colors:      viridisAdherence,
			breakpoints: []float64{60, 70, 75, 80, 85, 90},
			values:      []float64{55, 60, 72.5, 85, 90, 97},
			want:        []string{"#46327f", "#365c8d", "#267f8e", "#9fda3a", "#f0e525", "#f0e525"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			scale := steppedMapScale(tc.values, tc.colors, tc.breakpoints)
			var got []string
			for _, v := range tc.values {
				if v != 0 { // zero takes the map's zero color, not the scale's
					got = append(got, colorHex(scale(v)))
				}
			}
			if fmt.Sprint(got) != fmt.Sprint(tc.want) {
				t.Errorf("got %v, want %v", got, tc.want)
			}
		})
	}

	// The unknowns map reads its colors off the app's interpolator, sampled
	// at build time, so what Go owns is each value's place on the scale. These
	// steps are d3's scaleSequentialSymlog over the same values, times 255.
	t.Run("places unknowns on a symlog scale over the data", func(t *testing.T) {
		ramp := make([]color.RGBA, 256)
		for i := range ramp {
			ramp[i] = color.RGBA{uint8(i), 0, 0, 0xff}
		}
		scale := symlogMapScale([]float64{0, 0.5, 3, 12.5, 40, 61}, ramp)
		for v, want := range map[float64]uint8{0.5: 25, 3: 86, 12.5: 161, 40: 229, 61: 255} {
			if got := scale(v).R; got != want {
				t.Errorf("%v: step %d, want %d", v, got, want)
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
		var kinds []shareRegionKind
		fills := map[shareRegionKind][]string{}
		for _, r := range chart.regions {
			kinds = append(kinds, r.kind)
			fills[r.kind] = append(fills[r.kind], colorHex(r.fill))
		}
		if fmt.Sprint(kinds) != fmt.Sprint([]shareRegionKind{shareRegionValue, shareRegionValue, shareRegionNoData, shareRegionSuppressed}) {
			t.Errorf("kinds = %v", kinds)
		}
		if fills[shareRegionNoData][0] != colorHex(pal.altWhite) || fills[shareRegionSuppressed][0] != colorHex(pal.altGray) {
			t.Errorf("no data %v, withheld %v", fills[shareRegionNoData], fills[shareRegionSuppressed])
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
		for fips, rings := range map[string]int{"13": 0, "06": 10} {
			for _, r := range chart.regions {
				if r.rings[0][0] == float32(rings) {
					fill[fips] = colorHex(r.fill)
				}
			}
		}
		if fill["13"] != colorHex(pal.unknownsRamp[len(pal.unknownsRamp)-1]) || fill["06"] != colorHex(pal.unknownsZero) {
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
