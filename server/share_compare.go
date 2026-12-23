package main

import (
	"context"
	"image"
	"net/url"
	"slices"
	"strings"
)

// The compare reports' share image: each column's rate map side by side, as
// the report shows them, each on its own scale with its own legend, titled
// with its place when comparing places or its topic when comparing topics.

// shareCompareColumn is one column of a compare report: the data type and
// place it shows, the chart spec its map reads, the map group it selects, and
// the map views it opens on.
type shareCompareColumn struct {
	dataType    string
	name        string // the data type's name, e.g. "Diabetes"
	placeCode   string
	spec        shareChartSpec // at the map's level: a county's is its state's
	groupsParam string         // group1 or group2, the column's MAP1/MAP2_GROUP_PARAM
	groups      []string
	cityRegion  string
	extremes    bool
}

// shareCompareMap is one column's map on the compare image.
type shareCompareMap struct {
	title string // the place, or the topic when the panel title names the place
	chart *shareChartData
}

// describeCompare sets the report's columns for a compare link: two places on
// one data type, or two data types in one place. A column with no rate map at
// its place's level leaves the report on the headline card.
func (m *shareMeta) describeCompare(q url.Values, mode string, dataTypeIDs, placeCodes []string, report *shareReport) {
	var columns []shareCompareColumn
	// Each column's highest / lowest view, MapCard's EXTREMES_1/EXTREMES_2_PARAM_KEY.
	extremesParams := []string{"extremes", "extremes2"}
	for i, param := range []string{"group1", "group2"} {
		col := shareCompareColumn{dataType: dataTypeIDs[0], placeCode: placeCodes[0], groupsParam: param}
		if mode == "comparegeos" {
			col.placeCode = placeCodes[i]
		} else {
			col.dataType = dataTypeIDs[i]
		}
		// A county's map is its state's county map, with the county alone.
		level := geoLevel(col.placeCode)
		if level == "county" {
			level = "state"
		}
		spec, ok := m.DataTypes[col.dataType].Charts[report.demo+"|"+level]
		if !ok || spec.Map == nil {
			return
		}
		col.spec = spec
		col.name = m.DataTypes[col.dataType].Name
		if v := q.Get(param); v != "" && len(v) <= maxGroupsParamLen {
			col.groups = strings.Split(v, groupListSeparator)
			report.params.Set(param, v)
		}
		// One `city` param serves both columns, as each card's useCityRegion
		// reads it; it zooms whichever column's state has the region.
		if id := m.cityRegionFor(q, col.placeCode); id != "" {
			col.cityRegion = id
			report.params.Set("city", id)
		}
		if q.Get(extremesParams[i]) == "true" {
			col.extremes = true
			report.params.Set(extremesParams[i], "true")
		}
		columns = append(columns, col)
	}
	report.compare = columns
}

// loadShareCompare reads each column's rate map, for the group it selects or
// overall. It returns nil data when either column has nothing to draw.
func loadShareCompare(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	chart := &shareChartData{}
	sameTopic := report.compare[0].dataType == report.compare[1].dataType
	var gen int64
	for _, col := range report.compare {
		m, g, err := loadShareRateMap(ctx, shareReport{chart: &col.spec, placeCode: col.placeCode, demo: report.demo, groups: col.groups, cityRegion: col.cityRegion, extremes: col.extremes}, meta)
		// Either dataset's rewrite changes the key.
		gen += g
		if err != nil || m == nil {
			return nil, gen, err
		}
		title := col.name
		if sameTopic {
			title = upperFirst(strings.TrimPrefix(meta.Places[col.placeCode], "the "))
			if region, ok := meta.CityRegions[col.cityRegion]; ok {
				title = upperFirst(region.Label)
			}
		}
		if m.groupName != "" {
			title += ": " + m.groupName
		}
		chart.compare = append(chart.compare, shareCompareMap{title: title, chart: m})
		chart.compareSelections = append(chart.compareSelections, m.selection)
		chart.source = joinSources(chart.source, m.source)
	}
	return chart, gen, nil
}

// joinSources credits both columns' sources once each: "Source: CDC, ACS".
func joinSources(a, b string) string {
	if a == "" || a == b {
		return b
	}
	if b == "" {
		return a
	}
	return a + ", " + strings.TrimPrefix(b, "Source: ")
}

// drawShareCompare draws the two maps in rows, each beside its title in bold,
// under one legend when both use the same colors, or one per row when not.
func drawShareCompare(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	fillRect(img, panel, pal.exploreBg)
	const pad, labelW, labelGap, rowGap = 24, 150, 20, 24
	inner := panel.Inset(pad)
	legendFace := newFace(assets.medium, 18)
	defer legendFace.Close()
	first, second := chart.compare[0].chart.legend, chart.compare[1].chart.legend
	shared := slices.Equal(first, second)
	top := inner.Min.Y
	if shared {
		drawMapLegend(img, legendFace, pal, inner.Min.X, top+10, 180, first)
		top += 44
	}

	rowH := (inner.Max.Y - top - rowGap) / 2
	for i, col := range chart.compare {
		row := image.Rect(inner.Min.X, top+i*(rowH+rowGap), inner.Max.X, top+i*(rowH+rowGap)+rowH)
		face, lines, size := fitText(assets.bold, col.title, []float64{26, 24, 22, 20, 18}, labelW, 3)
		lead := int(size * 1.2)
		block := len(lines) * lead
		if !shared {
			block += 32
		}
		y := row.Min.Y + (rowH-block)/2
		for _, line := range lines {
			y += lead
			drawText(img, face, pal.darkGreen, row.Min.X, y-int(size*0.25), line)
		}
		face.Close()
		if !shared {
			drawMapLegend(img, legendFace, pal, row.Min.X, y+20, 40, col.chart.legend)
		}
		area := image.Rect(row.Min.X+labelW+labelGap, row.Min.Y, row.Max.X, row.Max.Y)
		drawMapRegions(img, pal, col.chart, area, area, 1)
	}
}
