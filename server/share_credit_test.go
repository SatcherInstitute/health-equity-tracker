package main

import "testing"

func TestDataCredit(t *testing.T) {
	hiv := shareChartSpec{Source: "CDC"}
	chr := shareChartSpec{Source: "CHR"}
	if got := (shareReport{chart: &hiv}).dataCredit(); got != "Data from CDC." {
		t.Errorf("credit = %q", got)
	}
	// Two columns from different sources are both credited, once each.
	report := shareReport{compare: []shareCompareColumn{{spec: hiv}, {spec: hiv}, {spec: chr}}}
	if got := report.dataCredit(); got != "Data from CDC; CHR." {
		t.Errorf("credit = %q", got)
	}
	// A column credits its map's source when the map's places have their own.
	jail := shareChartSpec{Source: "BJS", Map: &shareMapSpec{Source: "Vera"}}
	report = shareReport{compare: []shareCompareColumn{{spec: jail}, {spec: jail}}}
	if got := report.dataCredit(); got != "Data from Vera." {
		t.Errorf("credit = %q", got)
	}
}

func TestShareTagsCreditTheData(t *testing.T) {
	page := getIndex(t, writeShareSite(t, true), "/exploredata?mls=1.hiv-3.00&dt1=hiv_diagnoses&demo=race_and_ethnicity")
	want := "New HIV diagnoses by race/ethnicity in the United States. Data from CDC. Free, open data from the Health Equity Tracker."
	if got := metaContent(t, page, "og:description"); got != want {
		t.Errorf("og:description = %q, want %q", got, want)
	}
}
