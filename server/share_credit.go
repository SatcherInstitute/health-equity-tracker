package main

import (
	"slices"
	"strings"
)

// dataSources is the sources of the charts a report shows first: its rate
// chart's, or each compare column's.
func (r shareReport) dataSources() []string {
	if r.compare != nil {
		var out []string
		for _, col := range r.compare {
			out = append(out, col.spec.Source)
		}
		return out
	}
	if r.chart == nil {
		return nil
	}
	return []string{r.chart.Source}
}

// dataCredit is the description's credit for the report's data, "Data from
// CDC." or, for two sources, "Data from CDC; CHR.", or empty when the report
// names no source.
func (r shareReport) dataCredit() string {
	var parts []string
	for _, s := range r.dataSources() {
		if s != "" && !slices.Contains(parts, s) {
			parts = append(parts, s)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return "Data from " + strings.Join(parts, "; ") + "."
}
