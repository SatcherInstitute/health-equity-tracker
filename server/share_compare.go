package main

import (
	"context"
	"image"
	"net/url"
	"strings"

	"golang.org/x/image/font"
)

// The compare reports' share image: each column's rate map side by side, as
// the report shows them, each on its own scale with its own legend, titled
// with its place when comparing places or its topic when comparing topics.
// The headline above names the rest.

// shareCompareColumn is one column of a compare report: the data type and
// place it shows, the chart spec its map reads, and the map group it selects.
type shareCompareColumn struct {
	dataType    string
	name        string // the data type's name, e.g. "Diabetes"
	placeCode   string
	spec        shareChartSpec // at the map's level: a county's is its state's
	groupsParam string         // group1 or group2, the column's MAP1/MAP2_GROUP_PARAM
	groups      []string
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
		m, g, err := loadShareRateMap(ctx, shareReport{chart: &col.spec, placeCode: col.placeCode, demo: report.demo, groups: col.groups}, meta)
		// Either dataset's rewrite changes the key.
		gen += g
		if err != nil || m == nil {
			return nil, gen, err
		}
		title := col.name
		if sameTopic {
			title = upperFirst(strings.TrimPrefix(meta.Places[col.placeCode], "the "))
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

// drawShareCompare draws the two maps side by side across the full-width
// panel, each under a row with its title and legend, with one fade along the
// bottom of both.
func drawShareCompare(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	fillRect(img, panel, pal.exploreBg)
	const pad, gap, stripW = 24, 40, 100
	inner := panel.Inset(pad)
	legendFace := newFace(assets.medium, 16)
	defer legendFace.Close()
	legendW := font.MeasureString(legendFace, "Lower").Ceil() + stripW + font.MeasureString(legendFace, "Higher").Ceil() + 20

	halfW := (inner.Dx() - gap) / 2
	rowMid := inner.Min.Y + 12
	mapTop := rowMid + 28
	for i, col := range chart.compare {
		x0 := inner.Min.X + i*(halfW+gap)
		titleFace, lines, _ := fitText(assets.bold, col.title, []float64{22, 20, 18, 16}, halfW-legendW-16, 1)
		drawText(img, titleFace, pal.altBlack, x0, rowMid+8, lines[0])
		titleFace.Close()
		drawMapLegend(img, legendFace, pal, x0+halfW-legendW, rowMid, stripW, col.chart.legend)
		column := image.Rect(x0, mapTop, x0+halfW, panel.Max.Y)
		drawMapRegions(img, pal, col.chart, column, column)
	}
	fadeMapBottom(img, pal, mapTop, image.Rect(panel.Min.X, 0, panel.Max.X, panel.Max.Y))
}
