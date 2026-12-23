package main

import (
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
)

// The years a report's data covers, for its link description. They come from
// the source's manifest, which its DAG publishes and the card footers read
// (frontend/src/data/loading/SourceManifest.ts), so a preview names the years
// the report does. testdata/data_years_parity.json pins dataYearsLabel to the
// app's getOwnTopics, getDataYears and formatTimePeriodRange.

// shareDescriptionTimeout bounds the manifest reads that every report page's
// tags wait on. A slow read leaves the years out rather than delay the page.
const shareDescriptionTimeout = 500 * time.Millisecond

type sharePeriod struct {
	Min string `json:"min"`
	Max string `json:"max"`
}

// Topics a source's datasets carry from another source, left out of their
// years (TOPICS_FROM_OTHER_SOURCES).
var shareBorrowedTopics = map[string][]string{
	"geo_context": {"population"},
}

var (
	yearRe      = regexp.MustCompile(`^\d{4}$`)
	yearMonthRe = regexp.MustCompile(`^\d{4}-\d{2}$`)
)

var monthNames = []string{"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December"}

// datasetSourceName is the part of a dataset id before the first hyphen,
// which names its source's manifest (getDatasetName).
func datasetSourceName(dataset string) string {
	return strings.SplitN(dataset, "-", 2)[0]
}

// loadDataYears is the years the metric's topic covers in the dataset, as a
// card footer writes them ("2017-2021"), or empty when the manifest has none.
func loadDataYears(ctx context.Context, dataset, metric string) string {
	raw, _, err := readShareChartData(ctx, datasetSourceName(dataset)+"-manifest.json")
	if err != nil {
		return ""
	}
	label := ""
	eachRow(raw, func(row map[string]any) {
		if id, _ := row["id"].(string); id != dataset || label != "" {
			return
		}
		// Re-read the topics with their types, rather than walk the map.
		b, _ := json.Marshal(row["topics"])
		var topics map[string]sharePeriod
		if json.Unmarshal(b, &topics) == nil {
			label = dataYearsLabel(dataset, topics, metric)
		}
	})
	return label
}

// dataYearsLabel mirrors getDataYears over getOwnTopics, formatted by
// formatTimePeriodRange: the span of the topics the metric belongs to, or
// empty when none match or they mix years with year-months.
func dataYearsLabel(dataset string, topics map[string]sharePeriod, metric string) string {
	borrowed := shareBorrowedTopics[datasetSourceName(dataset)]
	var bounds []string
	for prefix, period := range topics {
		if slices.Contains(borrowed, prefix) || !strings.HasPrefix(metric, prefix) {
			continue
		}
		bounds = append(bounds, period.Min, period.Max)
	}
	if len(bounds) == 0 {
		return ""
	}
	years := 0
	for _, b := range bounds {
		if yearRe.MatchString(b) {
			years++
		}
	}
	if years != 0 && years != len(bounds) {
		return ""
	}
	// Fixed-width YYYY / YYYY-MM strings sort chronologically as text.
	slices.Sort(bounds)
	lo, hi := bounds[0], bounds[len(bounds)-1]
	if lo == hi {
		return formatTimePeriod(lo)
	}
	sep := "-"
	if yearMonthRe.MatchString(lo) {
		sep = " - "
	}
	return formatTimePeriod(lo) + sep + formatTimePeriod(hi)
}

// formatTimePeriod writes a year-month as "January 2020" and anything else as
// it is.
func formatTimePeriod(tp string) string {
	if !yearMonthRe.MatchString(tp) {
		return tp
	}
	month := int(tp[5]-'0')*10 + int(tp[6]-'0')
	if month < 1 || month > 12 {
		return tp
	}
	return monthNames[month-1] + " " + tp[:4]
}

// shareDataSource is one chart a report's description credits.
type shareDataSource struct{ dataset, metric, source string }

// dataSources is the charts a report shows first: its rate chart, or each
// compare column's.
func (r shareReport) dataSources() []shareDataSource {
	if r.compare != nil {
		var out []shareDataSource
		for _, col := range r.compare {
			out = append(out, shareDataSource{col.spec.Dataset, col.spec.Metric, col.spec.Source})
		}
		return out
	}
	if r.chart == nil {
		return nil
	}
	return []shareDataSource{{r.chart.Dataset, r.chart.Metric, r.chart.Source}}
}

// dataCredit is the description's credit for the report's data, "Data from
// CDC, 2022." or, for two sources, "Data from CDC, 2022; CHR, 2023.", or
// empty when the report names no source.
func (r shareReport) dataCredit(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, shareDescriptionTimeout)
	defer cancel()
	var parts []string
	for _, s := range r.dataSources() {
		if s.source == "" {
			continue
		}
		part := s.source
		if years := loadDataYears(ctx, s.dataset, s.metric); years != "" {
			part += ", " + years
		}
		if !slices.Contains(parts, part) {
			parts = append(parts, part)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return "Data from " + strings.Join(parts, "; ") + "."
}
