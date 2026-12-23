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
	os.WriteFile(filepath.Join(geoDir, "counties-13.json"), []byte(`{"box":1000,"shapes":{`+
		`"13121":[[0,0,10,0,10,10,0,10]],"13089":[[10,0,20,0,20,10,10,10]],"13067":[[20,0,30,0,30,10,20,10]]}}`), 0644)
	meta := testMeta(t, dir)
	// A second data type with the first's charts, to compare topics.
	prevalence := meta.DataTypes["hiv_diagnoses"]
	prevalence.Name = "HIV prevalence"
	meta.DataTypes["hiv_prevalence"] = prevalence
	load := func(q url.Values) (shareReport, *shareChartData) {
		t.Helper()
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
	places := func(q url.Values) url.Values {
		q.Set("mlp", "comparegeos")
		q.Set("dt1", "hiv_diagnoses")
		return q
	}

	// Comparing places: each place's own map, titled with the place.
	report, chart := load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}}))
	us, ga := chart.compare[0], chart.compare[1]
	if us.title != "United States" || ga.title != "Georgia" {
		t.Errorf("titles %q, %q", us.title, ga.title)
	}
	if len(us.chart.regions) != 2 || len(ga.chart.regions) != 3 || report.chartSubject() != "HIV diagnoses in each place" {
		t.Errorf("regions: nation %d, Georgia %d; subject %q", len(us.chart.regions), len(ga.chart.regions), report.chartSubject())
	}

	// Comparing topics: each map titled with its topic.
	report, chart = load(url.Values{"mls": {"1.hiv-3.hiv-5.00"}, "mlp": {"comparevars"}, "dt1": {"hiv_diagnoses"}, "dt2": {"hiv_prevalence"}})
	if chart.compare[0].title != "New HIV diagnoses" || chart.compare[1].title != "HIV prevalence" {
		t.Errorf("titles %q, %q", chart.compare[0].title, chart.compare[1].title)
	}
	if got := report.chartSubject(); got != "new HIV diagnoses and HIV prevalence" {
		t.Errorf("subject = %q", got)
	}

	// Each column's map group, named in its title; one naming no group draws
	// All and shares the default's cache entry.
	report, chart = load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}, "group1": {"Black.NH"}}))
	if chart.compare[0].title != "United States: Black (NH)" || chart.compareSelections[0] != "Black.NH" {
		t.Errorf("title %q, selections %v", chart.compare[0].title, chart.compareSelections)
	}
	withGroup := shareImageKey(report, chart, 1)
	report, chart = load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}, "group1": {"Nobody"}}))
	unmatched := shareImageKey(report, chart, 1)
	report, chart = load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}}))
	if plain := shareImageKey(report, chart, 1); unmatched != plain || withGroup == plain {
		t.Errorf("keys: group %q, unmatched %q, plain %q", withGroup, unmatched, plain)
	}

	// The city region zooms the column whose state has it, and each column
	// takes its own highest / lowest view.
	report, chart = load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}, "city": {"atl"}, "extremes": {"true"}}))
	us, ga = chart.compare[0], chart.compare[1]
	if ga.title != "1-county Test Region" || len(ga.chart.regions) != 1 || report.params.Get("city") != "atl" {
		t.Errorf("Georgia: title %q, regions %d, params %v", ga.title, len(ga.chart.regions), report.params)
	}
	if !us.chart.grayOutlines || ga.chart.grayOutlines {
		t.Errorf("gray outlines: nation %v, Georgia %v", us.chart.grayOutlines, ga.chart.grayOutlines)
	}
	_, chart = load(places(url.Values{"mls": {"1.hiv-3.00-5.13"}, "extremes2": {"true"}}))
	if chart.compare[0].chart.grayOutlines || !chart.compare[1].chart.grayOutlines {
		t.Errorf("extremes2 should narrow only the second column")
	}

	// A county draws alone, from its state's county map.
	stateSpec := meta.DataTypes["hiv_diagnoses"].Charts["race_and_ethnicity|state"]
	county, _, err := loadShareRateMap(context.Background(), shareReport{chart: &stateSpec, placeCode: "13121", demo: "race_and_ethnicity"}, meta)
	if err != nil || county == nil || len(county.regions) != 1 || county.regions[0].fips != "13121" {
		t.Errorf("county = %+v, err = %v", county, err)
	}

	// A column whose place has no map keeps the headline card.
	if report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00-5.06"}, "mlp": {"comparegeos"}, "dt1": {"hiv_diagnoses"}, "demo": {"sex"}}); report.compare != nil {
		t.Errorf("compare = %+v", report.compare)
	}
	// And it draws.
	if _, err := renderShareImage(report, chart, meta.palette); err != nil {
		t.Fatal(err)
	}
}
