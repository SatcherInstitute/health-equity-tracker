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
	Dataset string   `json:"dataset"`
	Metric  string   `json:"metric"`
	Label   string   `json:"label"`
	Exclude []string `json:"exclude"`
	Source  string   `json:"source"`
	// Intersectional topics (HIV among Black women, gun deaths among Black
	// men) only: what the dataset's All row is, e.g. "All Black Men". It is
	// the subgroup's own total, not the general population's.
	AllLabel string `json:"allLabel"`
}

type shareBar struct {
	label string
	value float64
	isAll bool
}

type shareChartData struct {
	label  string // what the bars measure, e.g. "HIV diagnoses per 100k"
	bars   []shareBar
	source string // e.g. "Source: CDC"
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

	excluded := map[string]bool{}
	for _, g := range spec.Exclude {
		excluded[g] = true
	}

	var bars []shareBar
	groups := 0
	err = eachPlaceRow(raw, report.placeCode, func(row map[string]any) {
		group, _ := row[report.demo].(string)
		if group == "" || excluded[group] {
			return
		}
		bar := shareBar{label: group, isAll: group == "All"}
		// A group with no value, suppressed or missing, gets no bar, as in
		// the report's rate chart (getValidRowsForField).
		v, ok := row[spec.Metric].(float64)
		if !ok || math.IsNaN(v) {
			return
		}
		bar.value = v
		if short, ok := shortLabels[group]; ok && !bar.isAll {
			bar.label = short
		}
		if !bar.isAll {
			groups++
		}
		bars = append(bars, bar)
	})
	if err != nil {
		return nil, 0, err
	}
	if groups < shareChartMinGroups {
		return nil, gen, nil
	}

	if spec.AllLabel != "" {
		for i := range bars {
			if bars[i].isAll {
				bars[i].label = spec.AllLabel
			}
		}
	}

	sortShareBars(bars, report.demo)

	source := ""
	if spec.Source != "" {
		source = "Source: " + spec.Source
	}
	return &shareChartData{label: spec.Label, bars: bars, source: source}, gen, nil
}

// eachPlaceRow calls fn with each NDJSON row for the place. National files
// carry state_fips "00"; county rows are matched on county_fips.
func eachPlaceRow(raw []byte, placeCode string, fn func(map[string]any)) error {
	fipsColumn := "state_fips"
	if geoLevel(placeCode) == "county" {
		fipsColumn = "county_fips"
	}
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
		if fips, _ := row[fipsColumn].(string); fips == placeCode {
			fn(row)
		}
	}
	return scanner.Err()
}

// sortShareBars puts All first as the reference bar. Age groups keep their natural order, youngest first;
// every other breakdown ranks highest first.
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
