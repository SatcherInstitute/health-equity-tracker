package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestDataYearsParity(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "data_years_parity.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parity struct {
		Cases []struct {
			Name, Dataset, Metric, Label string
			Topics                       map[string]sharePeriod
		}
	}
	if err := json.Unmarshal(raw, &parity); err != nil {
		t.Fatal(err)
	}
	for _, tc := range parity.Cases {
		if got := dataYearsLabel(tc.Dataset, tc.Topics, tc.Metric); got != tc.Label {
			t.Errorf("%s: %q, want %q", tc.Name, got, tc.Label)
		}
	}
}

func TestDataCredit(t *testing.T) {
	useTestShareObjects(t)
	report := shareReport{chart: &shareChartSpec{Dataset: "cdc_hiv_data-race_and_ethnicity_national_current", Metric: "hiv_diagnoses_per_100k", Source: "CDC"}}
	if got := report.dataCredit(context.Background()); got != "Data from CDC, 2022." {
		t.Errorf("credit = %q", got)
	}
	// A source without a manifest still gets its credit, without years.
	report.chart = &shareChartSpec{Dataset: "chr_data-sex_county_current", Metric: "diabetes_per_100k", Source: "CHR"}
	if got := report.dataCredit(context.Background()); got != "Data from CHR." {
		t.Errorf("credit = %q", got)
	}
	// Two columns from different sources are both credited, once each.
	hiv := shareChartSpec{Dataset: "cdc_hiv_data-race_and_ethnicity_national_current", Metric: "hiv_diagnoses_per_100k", Source: "CDC"}
	report = shareReport{compare: []shareCompareColumn{{spec: hiv}, {spec: hiv}, {spec: *report.chart}}}
	if got := report.dataCredit(context.Background()); got != "Data from CDC, 2022; CHR." {
		t.Errorf("credit = %q", got)
	}
}

func TestShareTagsCreditTheData(t *testing.T) {
	useTestShareObjects(t)
	page := getIndex(t, writeShareSite(t, true), "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses&demo=race_and_ethnicity")
	want := "New HIV diagnoses by race/ethnicity in the United States. Data from CDC, 2022. Free, open data from the Health Equity Tracker."
	if got := metaContent(t, page, "og:description"); got != want {
		t.Errorf("og:description = %q, want %q", got, want)
	}
}
