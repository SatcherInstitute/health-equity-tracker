package main

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGroupParamParity(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "group_param_parity.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parity struct {
		Cases []struct{ Group, ShortLabel, Param string }
	}
	if err := json.Unmarshal(raw, &parity); err != nil {
		t.Fatal(err)
	}
	for _, tc := range parity.Cases {
		labels := map[string]string{}
		if tc.ShortLabel != "" {
			labels[tc.Group] = tc.ShortLabel
		}
		if got := groupParam(tc.Group, labels); got != tc.Param {
			t.Errorf("groupParam(%q) = %q, want %q", tc.Group, got, tc.Param)
		}
	}
}

func TestReportKeepsGroupsForItsCard(t *testing.T) {
	meta := testMeta(t, t.TempDir())
	describe := func(q url.Values) shareReport {
		t.Helper()
		q.Set("mls", "1.hiv-3.00")
		q.Set("dt1", "hiv_diagnoses")
		report, ok := meta.describeReport(q)
		if !ok {
			t.Fatal("no report")
		}
		return report
	}

	if r := describe(url.Values{"card": {shareCardMap}, "group1": {"Black.NH"}}); r.params.Get("group1") != "Black.NH" || len(r.groups) != 1 {
		t.Errorf("rate map: params %v, groups %v", r.params, r.groups)
	}
	if r := describe(url.Values{"card": {shareCardTrends}, "rateGroups1": {"All*Black.NH"}}); r.params.Get("rateGroups1") != "All*Black.NH" || len(r.groups) != 2 {
		t.Errorf("trends: params %v, groups %v", r.params, r.groups)
	}
	if r := describe(url.Values{"card": {shareCardInequity}, "shareGroups1": {"White.NH"}}); r.params.Get("shareGroups1") != "White.NH" || len(r.groups) != 1 {
		t.Errorf("inequity: params %v, groups %v", r.params, r.groups)
	}
	// The small multiples modal's link previews, and caches as, the rate map.
	if r := describe(url.Values{"card": {"multimap-modal"}}); r.card != shareCardMap || r.params.Get("card") != shareCardMap {
		t.Errorf("multimap modal: card %q, params %v", r.card, r.params)
	}
	// Another card's selection, or one past the length limit, is dropped.
	if r := describe(url.Values{"card": {shareCardTrends}, "group1": {"Black.NH"}}); r.params.Has("group1") || r.groups != nil {
		t.Errorf("trends kept the map's group: params %v", r.params)
	}
	if r := describe(url.Values{"card": {shareCardMap}, "group1": {strings.Repeat("a", maxGroupsParamLen+1)}}); r.params.Has("group1") || r.groups != nil {
		t.Errorf("kept an overlong selection")
	}
}

func TestShareTrendsDrawSelectedGroups(t *testing.T) {
	useTestShareObjects(t)
	meta := testMeta(t, t.TempDir())
	load := func(groups string) *shareChartData {
		t.Helper()
		report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardTrends}, "rateGroups1": {groups}})
		chart, _, err := loadShareChart(context.Background(), report, meta)
		if err != nil || chart == nil || chart.lines == nil {
			t.Fatalf("chart = %+v, err = %v", chart, err)
		}
		return chart
	}
	labels := func(lines []shareLine) (out []string) {
		for _, l := range lines {
			out = append(out, l.label)
		}
		return out
	}

	chart := load("Black.NH*All")
	if got := strings.Join(labels(chart.lines), ","); got != "All,Black (NH)" {
		t.Errorf("lines = %s", got)
	}
	if chart.selection != "All*Black.NH" || len(chart.allLines) != 4 {
		t.Errorf("selection %q, %d lines for colors", chart.selection, len(chart.allLines))
	}

	// One group is enough when the link picks it.
	if chart := load("Hisp~Lat"); len(chart.lines) != 1 || chart.selection != "Hisp~Lat" {
		t.Errorf("one group: %v, selection %q", labels(chart.lines), chart.selection)
	}

	// A group the chart renames, as CAWP's women's labels, goes by its new name.
	if chart := load("White_W"); len(chart.lines) != 1 || chart.selection != "White_W" {
		t.Errorf("renamed group: %v, selection %q", labels(chart.lines), chart.selection)
	}

	// A selection naming no group draws every line, keyed as the default.
	if chart := load("Nobody"); len(chart.lines) != 4 || chart.selection != "" || chart.allLines != nil {
		t.Errorf("unknown group: %v, selection %q", labels(chart.lines), chart.selection)
	}

	// The relative inequity over time card reads its own param the same way.
	report, _ := meta.describeReport(url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardInequity}, "shareGroups1": {"White.NH"}})
	if chart, _, err := loadShareChart(context.Background(), report, meta); err != nil || chart == nil || len(chart.lines) != 1 || chart.selection != "White.NH" {
		t.Errorf("inequity selection: chart %+v, err %v", chart, err)
	}
}

func TestShareImageKeyIgnoresUnmatchedGroups(t *testing.T) {
	useTestShareObjects(t)
	meta := testMeta(t, t.TempDir())
	key := func(groups string) string {
		t.Helper()
		q := url.Values{"mls": {"1.hiv-3.00"}, "dt1": {"hiv_diagnoses"}, "card": {shareCardTrends}}
		if groups != "" {
			q.Set("rateGroups1", groups)
		}
		report, _ := meta.describeReport(q)
		chart, gen, err := loadShareChart(context.Background(), report, meta)
		if err != nil {
			t.Fatal(err)
		}
		return shareImageKey(report, chart, gen)
	}
	if key("Nobody") != key("") {
		t.Errorf("an unmatched selection got its own key: %q", key("Nobody"))
	}
	if key("All*Black.NH") == key("") || key("Black.NH*All") != key("All*Black.NH") {
		t.Errorf("selection keys: %q, %q", key("All*Black.NH"), key("Black.NH*All"))
	}
}
