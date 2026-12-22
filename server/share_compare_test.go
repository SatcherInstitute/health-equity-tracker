package main

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestShareCompare(t *testing.T) {
	useTestShareObjects(t)
	dir := t.TempDir()
	geoDir := filepath.Join(dir, shareGeoDirname)
	os.MkdirAll(geoDir, 0755)
	os.WriteFile(filepath.Join(geoDir, "states.json"), []byte(`{"box":1000,"shapes":{`+
		`"13":[[0,0,10,0,10,10,0,10]],"06":[[10,0,20,0,20,10,10,10]]}}`), 0644)
	meta := testMeta(t, dir)
	pal := meta.palette
	load := func(q url.Values) (shareReport, *shareChartData) {
		t.Helper()
		q.Set("mlp", "comparegeos")
		q.Set("dt1", "hiv_diagnoses")
		report, ok := meta.describeReport(q)
		if !ok || report.compare == nil {
			t.Fatalf("report = %+v", report)
		}
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || len(chart.compare) != 2 {
			t.Fatalf("chart = %+v, err = %v", chart, err)
		}
		return report, chart
	}

	_, chart := load(url.Values{"mls": {"1.hiv-3.00-5.13"}})
	us, ga := chart.compare[0], chart.compare[1]
	if us.name != "the United States" || us.value != 12.7 || ga.name != "Georgia" || ga.value != 30.2 {
		t.Errorf("places = %+v, %+v", us, ga)
	}
	// One scale from zero to the higher rate: Georgia gets the darkest color,
	// the nation a lighter one.
	if colorHex(ga.fill) != "#185e49" || us.fill == ga.fill || chart.label != "HIV diagnoses per 100k" {
		t.Errorf("fills %s %s, label %q", colorHex(us.fill), colorHex(ga.fill), chart.label)
	}
	if len(us.shapes) != 2 || len(ga.shapes) != 1 {
		t.Errorf("rings: nation %d, Georgia %d", len(us.shapes), len(ga.shapes))
	}

	// Each column's map group; one naming no group draws All and shares the
	// default's cache entry.
	report, chart := load(url.Values{"mls": {"1.hiv-3.00-5.13"}, "group2": {"Black.NH"}})
	if chart.compare[1].value != 61.5 || chart.compare[1].group != "Black (NH)" || chart.compareSelections[1] != "Black.NH" {
		t.Errorf("Georgia = %+v, selections %v", chart.compare[1], chart.compareSelections)
	}
	withGroup := shareImageKey(report, chart, 1)
	report, chart = load(url.Values{"mls": {"1.hiv-3.00-5.13"}, "group2": {"Nobody"}})
	unmatched := shareImageKey(report, chart, 1)
	report, chart = load(url.Values{"mls": {"1.hiv-3.00-5.13"}})
	if plain := shareImageKey(report, chart, 1); unmatched != plain || withGroup == plain {
		t.Errorf("keys: group %q, unmatched %q, plain %q", withGroup, unmatched, plain)
	}

	// A column whose place has no chart keeps the headline card.
	if report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00-5.06"}, "mlp": {"comparegeos"}, "dt1": {"hiv_diagnoses"}, "demo": {"sex"}}); report.compare != nil {
		t.Errorf("compare = %+v", report.compare)
	}
	// And it draws.
	if _, err := renderShareImage(report, chart, pal); err != nil {
		t.Fatal(err)
	}
}

func TestRampColorStartsAtTheLowestColor(t *testing.T) {
	colors := hexColors(t, "#f2e62f", "#185e49")
	if rampColor(colors, 0) != colors[0] || rampColor(colors, 1) != colors[1] {
		t.Errorf("ends = %v, %v", rampColor(colors, 0), rampColor(colors, 1))
	}
}

func TestFormatRate(t *testing.T) {
	for v, want := range map[float64]string{12.74: "12.7", 41: "41", 1234.56: "1,234.6", 1234567: "1,234,567", 0.04: "0", -5.25: "-5.3"} {
		if got := formatRate(v); got != want {
			t.Errorf("formatRate(%v) = %q, want %q", v, got, want)
		}
	}
}
