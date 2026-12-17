package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"
)

// The chart on a report's share image: the same rate, groups and dataset file
// the report's rate chart draws, read through the server's dataset cache.
// build-share-meta.ts records which dataset, column and excluded groups each
// data type, demographic and geography level uses, by calling the frontend's
// own routing, so nothing here re-derives that logic.

// shareChartSpec is one entry of a data type's `charts` in share-meta.json,
// keyed "<demographic>|<geography level>".
type shareChartSpec struct {
	Dataset    string   `json:"dataset"`
	Metric     string   `json:"metric"`
	MetricType string   `json:"metricType"`
	Label      string   `json:"label"`
	Exclude    []string `json:"exclude"`
	Source     string   `json:"source"`
}

type shareBar struct {
	label string
	value float64
	isAll bool
}

type shareChartData struct {
	label  string // what the bars measure, e.g. "HIV diagnoses per 100k"
	bars   []shareBar
	source string // e.g. "Source: CDC, 2022"
	format func(float64) string
}

const (
	// A chart needs at least this many groups besides All to show a breakdown.
	shareChartMinGroups = 2
)

func geoLevel(code string) string {
	switch {
	case code == usaFips:
		return "national"
	case len(code) == 2:
		return "state"
	default:
		return "county"
	}
}

// datasetObjectName is the GCS object the frontend fetches for this place:
// county files are split by state, as appendFipsIfNeeded does in the frontend.
func datasetObjectName(dataset, placeCode string) string {
	if geoLevel(placeCode) == "county" {
		return dataset + "-" + placeCode[:2] + ".json"
	}
	return dataset + ".json"
}

// readShareChartData is replaced in tests.
var readShareChartData = func(ctx context.Context, name string) ([]byte, int64, error) {
	return cachedDownload(ctx, os.Getenv("GCS_BUCKET"), name)
}

// loadShareChart reads and shapes the report's rows. It returns nil data, with
// no error, when there is no breakdown worth drawing, so the card keeps its
// headline layout. The generation is the dataset object's, so a cached image is
// redrawn after a DAG rewrites the file.
func loadShareChart(ctx context.Context, report shareReport, shortLabels map[string]string) (*shareChartData, int64, error) {
	spec := report.chart
	if spec == nil {
		return nil, 0, nil
	}
	raw, gen, err := readShareChartData(ctx, datasetObjectName(spec.Dataset, report.placeCode))
	if err != nil {
		return nil, 0, err
	}

	fipsColumn := "state_fips"
	if geoLevel(report.placeCode) == "county" {
		fipsColumn = "county_fips"
	}
	excluded := map[string]bool{}
	for _, g := range spec.Exclude {
		excluded[g] = true
	}

	var bars []shareBar
	groups := 0
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	scanner.Buffer(make([]byte, 1024*1024), 16*1024*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var row map[string]any
		if json.Unmarshal(line, &row) != nil {
			continue
		}
		// National files carry state_fips "00".
		if fips, _ := row[fipsColumn].(string); fips != report.placeCode {
			continue
		}
		group, _ := row[report.demo].(string)
		if group == "" || excluded[group] {
			continue
		}
		bar := shareBar{label: group, isAll: group == "All"}
		// A group with no value, suppressed or missing, gets no bar, as in
		// the report's rate chart (getValidRowsForField).
		v, ok := row[spec.Metric].(float64)
		if !ok || math.IsNaN(v) {
			continue
		}
		bar.value = v
		if short, ok := shortLabels[group]; ok && !bar.isAll {
			bar.label = short
		}
		if !bar.isAll {
			groups++
		}
		bars = append(bars, bar)
	}
	if err := scanner.Err(); err != nil {
		return nil, 0, err
	}
	if groups < shareChartMinGroups {
		return nil, gen, nil
	}

	sortShareBars(bars, report.demo)

	source := ""
	if spec.Source != "" {
		source = "Source: " + spec.Source
		if years := shareDataYears(ctx, spec.Dataset, spec.Metric); years != "" {
			source += ", " + years
		}
	}

	return &shareChartData{
		label:  spec.Label,
		bars:   bars,
		source: source,
		format: shareValueFormatter(spec.MetricType),
	}, gen, nil
}

// sortShareBars puts All first as the reference bar. Age groups keep their
// natural order, youngest first; every other breakdown ranks highest first.
func sortShareBars(bars []shareBar, demo string) {
	sort.SliceStable(bars, func(i, j int) bool {
		a, b := bars[i], bars[j]
		if a.isAll != b.isAll {
			return a.isAll
		}
		if demo == "age" {
			return ageStart(a.label) < ageStart(b.label)
		}
		return a.value > b.value
	})
}

func ageStart(label string) int {
	digits := strings.TrimLeftFunc(label, func(r rune) bool { return r < '0' || r > '9' })
	end := strings.IndexFunc(digits, func(r rune) bool { return r < '0' || r > '9' })
	if end >= 0 {
		digits = digits[:end]
	}
	n, err := strconv.Atoi(digits)
	if err != nil {
		return math.MaxInt
	}
	return n
}

// shareDataYears mirrors getDataYears in frontend/src/data/loading/SourceManifest.ts:
// the span of the manifest topics the metric belongs to. Best effort; a card
// without years is still correct.
func shareDataYears(ctx context.Context, dataset, metric string) string {
	sourceName, _, _ := strings.Cut(dataset, "-")
	raw, _, err := readShareChartData(ctx, sourceName+"-manifest.json")
	if err != nil {
		return ""
	}
	var lo, hi string
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	scanner.Buffer(make([]byte, 1024*1024), 16*1024*1024)
	for scanner.Scan() {
		var row struct {
			ID     string `json:"id"`
			Topics map[string]struct {
				Min string `json:"min"`
				Max string `json:"max"`
			} `json:"topics"`
		}
		if json.Unmarshal(scanner.Bytes(), &row) != nil || row.ID != dataset {
			continue
		}
		for prefix, span := range row.Topics {
			if !strings.HasPrefix(metric, prefix) {
				continue
			}
			for _, tp := range []string{span.Min, span.Max} {
				if len(tp) != 4 {
					return "" // year-month spans are not summarized on the card
				}
				if lo == "" || tp < lo {
					lo = tp
				}
				if hi == "" || tp > hi {
					hi = tp
				}
			}
		}
	}
	switch {
	case lo == "":
		return ""
	case lo == hi:
		return lo
	default:
		return lo + "–" + hi
	}
}

// shareValueFormatter is a copy of formatValue in
// frontend/src/charts/sharedBarChartPieces/helpers.ts, without the " per 100k"
// suffix (the chart's title names the unit). Both sides check the samples in
// testdata/share_format/samples.json, which the frontend test
// shareFormatParity.test.ts rewrites from formatValue.
func shareValueFormatter(metricType string) func(float64) string {
	return func(v float64) string {
		maxFrac := 1
		if metricType == "pct_rate" || metricType == "per100k" || metricType == "index" {
			switch {
			case v > 10:
				maxFrac = 0
			case v > 1:
				maxFrac = 1
			case v > 0.1:
				maxFrac = 2
			}
		}
		switch metricType {
		case "per100k":
			return localeString(math.Floor(v+0.5), maxFrac) // Math.round
		case "pct_rate", "pct_share", "pct_relative_inequity":
			return localeString(v, maxFrac) + "%"
		default:
			return localeString(v, 3) // toLocaleString's default
		}
	}
}

// localeString formats v the way toLocaleString('en-US') does: rounded half
// away from zero, at most maxFrac decimals with trailing zeros dropped, and
// commas between thousands.
func localeString(v float64, maxFrac int) string {
	sign := ""
	if v < 0 {
		sign, v = "-", -v
	}
	// V8 (ICU) rounds the shortest decimal that reads back as v, so 9.95 is
	// a tie that rounds up, though its binary value is just below 9.95.
	shortest := strconv.FormatFloat(v, 'f', -1, 64)
	intPart, frac, _ := strings.Cut(shortest, ".")
	frac += strings.Repeat("0", maxFrac+1)
	digits := []byte(intPart + frac[:maxFrac])
	if frac[maxFrac] >= '5' {
		i := len(digits) - 1
		for ; i >= 0 && digits[i] == '9'; i-- {
			digits[i] = '0'
		}
		if i < 0 {
			digits = append([]byte{'1'}, digits...)
		} else {
			digits[i]++
		}
	}
	n := len(digits) - maxFrac
	whole, decimals := string(digits[:n]), strings.TrimRight(string(digits[n:]), "0")
	out := sign + withCommasString(whole)
	if decimals != "" {
		out += "." + decimals
	}
	if out == "-0" {
		return "0"
	}
	return out
}

func withCommasString(s string) string {
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}
