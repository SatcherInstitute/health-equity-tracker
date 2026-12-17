package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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
	Dataset         string   `json:"dataset"`
	Metric          string   `json:"metric"`
	MetricType      string   `json:"metricType"`
	Label           string   `json:"label"`
	SuppressionFlag string   `json:"suppressionFlag"`
	Exclude         []string `json:"exclude"`
	Source          string   `json:"source"`
}

type shareBar struct {
	label      string
	value      float64
	suppressed bool
	isAll      bool
}

type shareChartData struct {
	label  string // what the bars measure, e.g. "HIV diagnoses per 100k"
	bars   []shareBar
	source string // e.g. "Source: CDC, 2022"
	format func(float64) string
}

const (
	shareChartMaxBars = 10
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
		if v, ok := row[spec.Metric].(float64); ok && !math.IsNaN(v) {
			bar.value = v
		} else if flag, _ := row[spec.SuppressionFlag].(bool); spec.SuppressionFlag != "" && flag {
			bar.suppressed = true
		} else {
			// No value and not suppressed: the source has nothing for this
			// group, and the report's chart draws no bar for it either.
			continue
		}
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
	if len(bars) > shareChartMaxBars {
		bars = bars[:shareChartMaxBars]
	}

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
// natural order, youngest first; every other breakdown ranks highest first, with
// suppressed groups last since they have no value to rank.
func sortShareBars(bars []shareBar, demo string) {
	sort.SliceStable(bars, func(i, j int) bool {
		a, b := bars[i], bars[j]
		if a.isAll != b.isAll {
			return a.isAll
		}
		if demo == "age" {
			return ageStart(a.label) < ageStart(b.label)
		}
		if a.suppressed != b.suppressed {
			return !a.suppressed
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

func shareValueFormatter(metricType string) func(float64) string {
	switch metricType {
	case "pct_rate":
		return func(v float64) string { return trimZero(fmt.Sprintf("%.1f", v)) + "%" }
	case "per100k":
		return func(v float64) string {
			if v < 10 {
				return trimZero(fmt.Sprintf("%.1f", v))
			}
			return withCommas(int64(math.Round(v)))
		}
	default:
		return func(v float64) string { return trimZero(fmt.Sprintf("%.1f", v)) }
	}
}

func trimZero(s string) string { return strings.TrimSuffix(s, ".0") }

func withCommas(n int64) string {
	s := strconv.FormatInt(n, 10)
	if n < 0 {
		return "-" + withCommas(-n)
	}
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}
