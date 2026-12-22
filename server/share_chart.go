package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"image/color"
	"math"
	"os"
	"slices"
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
	// The rates over time card's series, when the data type has one at this
	// geography level.
	Trends *shareTrendsSpec `json:"trends"`
	// The relative inequity over time card's series, read and drawn as the
	// rates over time card's are.
	Inequity *shareTrendsSpec `json:"inequity"`
	// The population vs. distribution card's bars, when the data type has
	// share figures and a population to compare them with here.
	Shares *shareSharesSpec `json:"shares"`
	// The rate map and unknown demographic map cards, which draw the report's
	// states or counties. National and state reports only.
	Map         *shareMapSpec         `json:"map"`
	UnknownsMap *shareUnknownsMapSpec `json:"unknownsMap"`
}

// sourceLabel is the footer's credit for a data source, e.g. "Source: CDC".
func sourceLabel(acronym string) string {
	if acronym == "" {
		return ""
	}
	return "Source: " + acronym
}

// hasCard reports whether the card has an image of its own for this chart.
func (s shareChartSpec) hasCard(card string) bool {
	switch card {
	case shareCardTrends:
		return s.Trends != nil
	case shareCardShares:
		return s.Shares != nil
	case shareCardMap:
		return s.Map != nil
	case shareCardUnknownsMap:
		return s.UnknownsMap != nil
	case shareCardInequity:
		return s.Inequity != nil
	}
	return false
}

// shareSharesSpec is what the population vs. distribution card reads: each
// group's share of the outcome beside its share of the population.
type shareSharesSpec struct {
	Dataset         string   `json:"dataset"`
	Title           string   `json:"title"`
	Share           string   `json:"share"`
	ShareLabel      string   `json:"shareLabel"`
	Population      string   `json:"population"`
	PopulationLabel string   `json:"populationLabel"`
	Exclude         []string `json:"exclude"`
}

// shareTrendsSpec is what a line chart card reads: a column from the
// historical dataset, without the groups it draws no line for. The rates over
// time card reads the report's rate, the relative inequity over time card each
// group's relative inequity.
type shareTrendsSpec struct {
	Dataset       string   `json:"dataset"`
	Metric        string   `json:"metric"`
	Title         string   `json:"title"` // e.g. "HIV diagnoses per 100k over time"
	Exclude       []string `json:"exclude"`
	ElectionYears bool     `json:"electionYears"`
	// Groups whose line color is keyed by another name, as CAWP's
	// women's labels.
	ColorKeys map[string]string `json:"colorKeys"`
}

type shareBar struct {
	label string
	value float64
	isAll bool
	// The population vs. distribution card only: the group's share of the
	// population, drawn as a light bar above value, and the group as the
	// dataset names it, which the card sorts on.
	population float64
	group      string
}

// shareLine is one group's series on the rates over time card. x is the
// time period in years, with months as twelfths.
type shareLine struct {
	label    string
	colorKey string // the group as the dataset names it, for its line color
	isAll    bool
	points   []sharePoint
}

type sharePoint struct{ x, y float64 }

type shareChartData struct {
	label  string // what the bars measure, e.g. "HIV diagnoses per 100k"
	bars   []shareBar
	source string // e.g. "Source: CDC"
	// A line chart instead of bars, for the rates over time card. maxGap is
	// the longest step in years a line spans without a break.
	lines  []shareLine
	maxGap float64
	// A line where a group's share matches its population share, for the
	// relative inequity over time card.
	zeroLine bool
	// Paired bars instead of single ones, for the population vs.
	// distribution card: what the light and dark bars measure.
	pairLabels *[2]string
	// A map instead of bars, for the map cards: each place filled by the
	// scale, and the scale's colors from lowest to highest for the legend.
	regions []shareRegion
	legend  []color.RGBA
	// Two places side by side instead, for compare reports, and the group
	// each column drew in the URL's form, or empty for All.
	compare           []shareComparePlace
	compareSelections []string
	// The compare columns are two data types in one place, not two places.
	compareTopics bool
	// Every place outlined gray, as the rate map's highest / lowest view draws it.
	grayOutlines bool
	// The groups the link selects that the chart draws, in the URL's form, or
	// empty when it draws the card's default. The image cache keys on this,
	// so a selection naming no group shares the default's image.
	selection string
	// The rates over time card with a selection only: every group's line,
	// since an unmapped group's color depends on all of them.
	allLines []shareLine
}

// groupParam is how the app writes a group in a URL
// (getGroupParamFromDemographicGroup): its short race label where it has one,
// with the characters a URL would mangle swapped out.
// testdata/group_param_parity.json pins it to the app's.
func groupParam(group string, shortLabels map[string]string) string {
	if short, ok := shortLabels[group]; ok {
		group = short
	}
	return groupParamReplacer.Replace(group)
}

var groupParamReplacer = strings.NewReplacer(" (NH)", ".NH", " ", "_", "/", "~", "+", "PLUS")

// selectionIndex is where the link's selection names group, or -1 when it
// doesn't.
func (r shareReport) selectionIndex(group string, meta *shareMeta) int {
	if len(r.groups) == 0 {
		return -1
	}
	return slices.Index(r.groups, groupParam(group, meta.shortLabels()))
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

// datasetObjectName is the GCS object the frontend fetches for a dataset's
// rows at level in placeCode's state: county files are split by state, as
// appendFipsIfNeeded does in the frontend.
func datasetObjectName(dataset, level, placeCode string) string {
	if level == "county" {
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
func loadShareChart(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	if report.compare != nil {
		return loadShareCompare(ctx, report, meta)
	}
	spec := report.chart
	if spec == nil {
		return nil, 0, nil
	}
	if load := cardLoaders[report.card]; load != nil {
		chart, gen, err := load(ctx, report, meta)
		if err != nil || chart != nil {
			return chart, gen, err
		}
		// Nothing to draw for the card: the bar chart instead.
	}
	raw, gen, err := readShareChartData(ctx, datasetObjectName(spec.Dataset, geoLevel(report.placeCode), report.placeCode))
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
		if short, ok := meta.shortLabels()[group]; ok && !bar.isAll {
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

	return &shareChartData{label: spec.Label, bars: bars, source: sourceLabel(spec.Source)}, gen, nil
}

// cardLoaders reads the rows for a card with an image of its own. A loader
// returns nil data, with no error, when the card has nothing worth drawing.
var cardLoaders = map[string]func(context.Context, shareReport, *shareMeta) (*shareChartData, int64, error){
	shareCardTrends:      loadShareTrends,
	shareCardShares:      loadShareShares,
	shareCardMap:         loadShareRateMap,
	shareCardUnknownsMap: loadShareUnknownsMap,
	shareCardInequity:    loadShareInequity,
}

// loadShareShares reads each group's share of the outcome and of the
// population, as the population vs. distribution card draws them.
func loadShareShares(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	spec := report.chart
	shares := spec.Shares
	raw, gen, err := readShareChartData(ctx, datasetObjectName(shares.Dataset, geoLevel(report.placeCode), report.placeCode))
	if err != nil {
		return nil, 0, err
	}
	excluded := map[string]bool{}
	for _, g := range shares.Exclude {
		excluded[g] = true
	}

	var bars []shareBar
	err = eachPlaceRow(raw, report.placeCode, func(row map[string]any) {
		group, _ := row[report.demo].(string)
		if group == "" || excluded[group] {
			return
		}
		// The card keeps only groups with a share (getValidRowsForField); a
		// missing population share just draws no light bar, as in the app.
		v, ok := row[shares.Share].(float64)
		if !ok || math.IsNaN(v) {
			return
		}
		bar := shareBar{label: group, value: v, group: group}
		if p, ok := row[shares.Population].(float64); ok && !math.IsNaN(p) {
			bar.population = p
		}
		if short, ok := meta.shortLabels()[group]; ok {
			bar.label = short
		}
		bars = append(bars, bar)
	})
	if err != nil {
		return nil, 0, err
	}
	if len(bars) < shareChartMinGroups {
		return nil, gen, nil
	}
	sortSharePairs(bars, report.demo)

	return &shareChartData{
		label:      shares.Title,
		bars:       bars,
		source:     sourceLabel(spec.Source),
		pairLabels: &[2]string{shares.PopulationLabel, shares.ShareLabel},
	}, gen, nil
}

// loadShareTrends draws the rates over time card's lines.
func loadShareTrends(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	return loadShareLines(ctx, report, meta, report.chart.Trends)
}

// loadShareInequity draws the relative inequity over time card's lines, with
// the zero line its chart is read against.
func loadShareInequity(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	chart, gen, err := loadShareLines(ctx, report, meta, report.chart.Inequity)
	if chart != nil {
		chart.zeroLine = true
	}
	return chart, gen, err
}

// loadShareLines reads the report's historical rows into one line per group,
// as the app's line chart cards draw them.
func loadShareLines(ctx context.Context, report shareReport, meta *shareMeta, trends *shareTrendsSpec) (*shareChartData, int64, error) {
	spec := report.chart
	raw, gen, err := readShareChartData(ctx, datasetObjectName(trends.Dataset, geoLevel(report.placeCode), report.placeCode))
	if err != nil {
		return nil, 0, err
	}
	excluded := map[string]bool{}
	for _, g := range trends.Exclude {
		excluded[g] = true
	}

	byGroup := map[string]*shareLine{}
	var order []string
	err = eachPlaceRow(raw, report.placeCode, func(row map[string]any) {
		group, _ := row[report.demo].(string)
		if group == "" || excluded[group] {
			return
		}
		x, ok := timePeriodYears(row["time_period"])
		if !ok || (trends.ElectionYears && int(x)%4 != 0) {
			return
		}
		v, ok := row[trends.Metric].(float64)
		if !ok || math.IsNaN(v) {
			return
		}
		line := byGroup[group]
		if line == nil {
			line = &shareLine{label: group, colorKey: group, isAll: group == "All"}
			if key, ok := trends.ColorKeys[group]; ok {
				line.colorKey = key
			}
			if short, ok := meta.shortLabels()[group]; ok && !line.isAll {
				line.label = short
			}
			if line.isAll && spec.AllLabel != "" {
				line.label, line.colorKey = spec.AllLabel, spec.AllLabel
			}
			byGroup[group] = line
			order = append(order, group)
		}
		line.points = append(line.points, sharePoint{x, v})
	})
	if err != nil {
		return nil, 0, err
	}

	lines := make([]shareLine, 0, len(order))
	for _, group := range order {
		line := byGroup[group]
		sort.Slice(line.points, func(i, j int) bool { return line.points[i].x < line.points[j].x })
		lines = append(lines, *line)
	}
	sortShareLines(lines, report.demo)

	maxGap := 1.0
	if trends.ElectionYears {
		maxGap = 4
	}
	chart := &shareChartData{label: trends.Title, maxGap: maxGap, source: sourceLabel(spec.Source)}
	// The groups the link selects, as the app draws only those lines; any
	// number of them, All included. A selection naming no group, or none
	// with a trend to draw, keeps the default. The app names a line by its
	// color key: CAWP's women's labels, or an intersectional topic's own total.
	var codes []string
	for _, line := range lines {
		if report.selectionIndex(line.colorKey, meta) >= 0 {
			chart.lines = append(chart.lines, line)
			codes = append(codes, groupParam(line.colorKey, meta.shortLabels()))
		}
	}
	if drawableTrends(chart.lines, 0) {
		chart.allLines = lines
		chart.selection = strings.Join(codes, groupListSeparator)
		return chart, gen, nil
	}
	// Checked on the lines the image draws, which a long legend cuts short.
	if !drawableTrends(lines, shareChartMinGroups) {
		return nil, gen, nil
	}
	chart.lines = lines
	return chart, gen, nil
}

// timePeriodYears reads a time_period ("2019" or "2019-05") as years.
func timePeriodYears(v any) (float64, bool) {
	s, ok := v.(string)
	if !ok {
		if f, ok := v.(float64); ok {
			return f, true
		}
		return 0, false
	}
	yearText, monthText, hasMonth := strings.Cut(s, "-")
	year, err := strconv.Atoi(yearText)
	if err != nil {
		return 0, false
	}
	x := float64(year)
	if hasMonth {
		month, err := strconv.Atoi(monthText)
		if err != nil || month < 1 || month > 12 {
			return 0, false
		}
		x += float64(month-1) / 12
	}
	return x, true
}

// sortShareLines orders the legend as the bars are: All first, age groups
// youngest first, other groups highest latest value first.
func sortShareLines(lines []shareLine, demo string) {
	last := func(l shareLine) float64 { return l.points[len(l.points)-1].y }
	sort.SliceStable(lines, func(i, j int) bool {
		a, b := lines[i], lines[j]
		if a.isAll != b.isAll {
			return a.isAll
		}
		if demo == "age" {
			return ageStart(a.label) < ageStart(b.label)
		}
		return last(a) > last(b)
	})
}

// fipsColumn is the column naming a row's place at a level: national and
// state rows carry state_fips, county rows county_fips.
func fipsColumn(level string) string {
	if level == "county" {
		return "county_fips"
	}
	return "state_fips"
}

// eachPlaceRow calls fn with each NDJSON row for the place. National files
// carry state_fips "00".
func eachPlaceRow(raw []byte, placeCode string, fn func(map[string]any)) error {
	column := fipsColumn(geoLevel(placeCode))
	return eachRow(raw, func(row map[string]any) {
		if fips, _ := row[column].(string); fips == placeCode {
			fn(row)
		}
	})
}

// eachRow calls fn with each NDJSON row, skipping any it can't read.
func eachRow(raw []byte, fn func(map[string]any)) error {
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	scanner.Buffer(make([]byte, 1024*1024), 16*1024*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var row map[string]any
		if json.Unmarshal(line, &row) == nil {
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

// sortSharePairs orders the population vs. distribution card's groups as the
// app's DatasetOrganizer does: age and income groups by their lower bound,
// every other breakdown by name.
func sortSharePairs(bars []shareBar, demo string) {
	sort.SliceStable(bars, func(i, j int) bool {
		a, b := bars[i], bars[j]
		if demo == "age" || demo == "income" {
			return ageStart(a.group) < ageStart(b.group)
		}
		return strings.ToLower(a.group) < strings.ToLower(b.group)
	})
}

// ageStart is the lower bound in an age or income bucket label, for
// ordering. An "under" bucket ("<20", "Under $15k") sorts just below its
// bound, ahead of the bucket that starts there.
func ageStart(label string) int {
	under := strings.HasPrefix(label, "<") || strings.HasPrefix(label, "Under")
	digits := strings.TrimLeftFunc(label, func(r rune) bool { return r < '0' || r > '9' })
	end := strings.IndexFunc(digits, func(r rune) bool { return r < '0' || r > '9' })
	if end >= 0 {
		digits = digits[:end]
	}
	n, err := strconv.Atoi(digits)
	if err != nil {
		return math.MaxInt
	}
	if under {
		return n - 1
	}
	return n
}
