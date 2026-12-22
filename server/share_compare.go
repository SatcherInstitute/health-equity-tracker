package main

import (
	"context"
	"image"
	"image/color"
	"math"
	"net/url"
	"strconv"
	"strings"

	"golang.org/x/image/font"
)

// The compare reports' share image: each column's place drawn as a filled
// outline, side by side, with its name and rate underneath. Comparing two
// places fills both on one scale, so the darker place has the higher rate;
// comparing two topics shows one place twice, each in its own topic's colors,
// since their units differ.

// shareCompareColumn is one column of a compare report: the data type and
// place it shows, the chart spec for them, and the map group it selects.
type shareCompareColumn struct {
	dataType    string
	placeCode   string
	spec        shareChartSpec
	groupsParam string // group1 or group2, the column's MAP1/MAP2_GROUP_PARAM
	groups      []string
}

// shareComparePlace is one silhouette on the compare image.
type shareComparePlace struct {
	name   string // "Georgia"
	value  float64
	label  string // what the number measures, under it when the topics differ
	group  string // the selected group, as the card names it, or empty for All
	fill   color.RGBA
	shapes [][][2]float32 // the outline's rings, in the shapes' own box
}

// describeCompare sets the report's columns for a compare link: two places on
// one data type, or two data types in one place. A column with no chart at its
// place's level leaves the report on the headline card.
func (m *shareMeta) describeCompare(q url.Values, mode string, dataTypeIDs, placeCodes []string, report *shareReport) {
	var columns []shareCompareColumn
	for i, param := range []string{"group1", "group2"} {
		col := shareCompareColumn{dataType: dataTypeIDs[0], placeCode: placeCodes[0], groupsParam: param}
		if mode == "comparegeos" {
			col.placeCode = placeCodes[i]
		} else {
			col.dataType = dataTypeIDs[i]
		}
		spec, ok := m.DataTypes[col.dataType].Charts[report.demo+"|"+geoLevel(col.placeCode)]
		if !ok {
			return
		}
		col.spec = spec
		if v := q.Get(param); v != "" && len(v) <= maxGroupsParamLen {
			col.groups = strings.Split(v, groupListSeparator)
			report.params.Set(param, v)
		}
		columns = append(columns, col)
	}
	report.compare = columns
}

// loadShareCompare reads each column's own rate, for the group it selects or
// overall, and its outline. It returns nil data when a column has no rate.
func loadShareCompare(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	chart := &shareChartData{}
	var gen int64
	for _, col := range report.compare {
		raw, g, err := readShareChartData(ctx, datasetObjectName(col.spec.Dataset, geoLevel(col.placeCode), col.placeCode))
		if err != nil {
			return nil, 0, err
		}
		// Either dataset's rewrite changes the key.
		gen += g
		values := map[string]float64{}
		err = eachPlaceRow(raw, col.placeCode, func(row map[string]any) {
			group, _ := row[report.demo].(string)
			if v, ok := row[col.spec.Metric].(float64); ok && !math.IsNaN(v) {
				values[group] = v
			}
		})
		if err != nil {
			return nil, 0, err
		}
		// The first group the column names that has a rate, else All.
		place := shareComparePlace{name: meta.Places[col.placeCode], label: col.spec.Label}
		group, selection := "All", ""
		for _, code := range col.groups {
			for g := range values {
				if g != "All" && groupParam(g, meta.shortLabels()) == code {
					group, selection = g, code
				}
			}
			if selection != "" {
				break
			}
		}
		v, ok := values[group]
		if !ok {
			return nil, gen, nil
		}
		place.value = v
		if group != "All" {
			place.group = meta.groupLabel(report.demo, group)
		}
		shapes, err := placeOutline(meta.geoDir, col.placeCode)
		if err != nil || shapes == nil {
			return nil, gen, err
		}
		place.shapes = shapes
		chart.compare = append(chart.compare, place)
		chart.compareSelections = append(chart.compareSelections, selection)
		chart.source = joinSources(chart.source, sourceLabel(col.spec.Source))
	}

	first, second := &chart.compare[0], &chart.compare[1]
	if report.compare[0].dataType == report.compare[1].dataType {
		// One scale for both places, from zero to the higher rate.
		colors := parseColorList(meta.DataTypes[report.compare[0].dataType].MapColors)
		top := max(first.value, second.value)
		for _, p := range []*shareComparePlace{first, second} {
			t := 0.0
			if top > 0 {
				t = p.value / top
			}
			p.fill = rampColor(colors, t)
		}
		chart.label = first.label
	} else {
		// Different units: each place in its own topic's darkest color, and
		// the place named once as the title.
		for i, p := range []*shareComparePlace{first, second} {
			p.fill = rampColor(parseColorList(meta.DataTypes[report.compare[i].dataType].MapColors), 1)
		}
		chart.label = upperFirst(strings.TrimPrefix(first.name, "the "))
		chart.compareTopics = true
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

// placeOutline is a place's shape from share-geo/: every state for the
// nation, a state's own outline (its counties for a territory the states
// map doesn't draw), or one county.
func placeOutline(dir, code string) ([][][2]float32, error) {
	var rings [][]float32
	switch geoLevel(code) {
	case "national":
		geo, err := loadShareGeo(dir, usaFips)
		if err != nil || geo == nil {
			return nil, err
		}
		for _, r := range geo.Shapes {
			rings = append(rings, r...)
		}
	case "state":
		states, err := loadShareGeo(dir, usaFips)
		if err != nil {
			return nil, err
		}
		if states != nil && states.Shapes[code] != nil {
			rings = states.Shapes[code]
			break
		}
		counties, err := loadShareGeo(dir, code)
		if err != nil || counties == nil {
			return nil, err
		}
		for _, r := range counties.Shapes {
			rings = append(rings, r...)
		}
	default:
		counties, err := loadShareGeo(dir, code[:2])
		if err != nil || counties == nil {
			return nil, err
		}
		rings = counties.Shapes[code]
	}
	if len(rings) == 0 {
		return nil, nil
	}
	out := make([][][2]float32, 0, len(rings))
	for _, ring := range rings {
		pts := make([][2]float32, 0, len(ring)/2)
		for j := 0; j+1 < len(ring); j += 2 {
			pts = append(pts, [2]float32{ring[j], ring[j+1]})
		}
		out = append(out, pts)
	}
	return out, nil
}

// rampColor reads t in [0, 1] off colors as one continuous ramp, lowest first.
func rampColor(colors []color.RGBA, t float64) color.RGBA {
	if len(colors) == 0 {
		return color.RGBA{}
	}
	pos := math.Min(math.Max(t, 0), 1) * float64(len(colors)-1)
	i := min(int(pos), len(colors)-2)
	if i < 0 {
		return colors[0]
	}
	f := pos - float64(i)
	mix := func(a, b uint8) uint8 { return uint8(math.Round(float64(a) + (float64(b)-float64(a))*f)) }
	a, b := colors[i], colors[i+1]
	return color.RGBA{mix(a.R, b.R), mix(a.G, b.G), mix(a.B, b.B), 0xff}
}

// formatRate writes a rate as the card shows it, to one decimal place at
// most, with thousands separators.
func formatRate(v float64) string {
	s := strconv.FormatFloat(math.Round(v*10)/10, 'f', -1, 64)
	whole, frac, _ := strings.Cut(s, ".")
	neg := strings.HasPrefix(whole, "-")
	whole = strings.TrimPrefix(whole, "-")
	for i := len(whole) - 3; i > 0; i -= 3 {
		whole = whole[:i] + "," + whole[i:]
	}
	if neg {
		whole = "-" + whole
	}
	if frac != "" {
		return whole + "." + frac
	}
	return whole
}

// drawShareCompare draws the two silhouettes, each fitted to its half of the
// panel, with its place, rate and, where they differ, what the rate measures.
func drawShareCompare(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	inner, titleBase := drawChartPanel(img, assets, pal, panel, chart.label, true)
	valueFace := newFace(assets.bold, 40)
	defer valueFace.Close()
	noteFace := newFace(assets.medium, 16)
	defer noteFace.Close()

	sameTopic := !chart.compareTopics
	const gap = 32
	textH := 96
	if !sameTopic || chart.compare[0].group != "" || chart.compare[1].group != "" {
		textH = 120
	}
	halfW := (inner.Dx() - gap) / 2
	for i, place := range chart.compare {
		x0 := inner.Min.X + i*(halfW+gap)
		area := image.Rect(x0, titleBase+28, x0+halfW, inner.Max.Y-textH)
		fitShapes(place.shapes, area)
		fillShapes(img, panel, place.shapes, place.fill)

		mid := x0 + halfW/2
		centered := func(face font.Face, c color.Color, baseline int, text string) {
			text = truncateToWidth(face, text, halfW)
			drawText(img, face, c, mid-font.MeasureString(face, text).Ceil()/2, baseline, text)
		}
		// The place under each outline, or the topic when the title names the
		// one place, in a smaller size before it's shortened.
		name := place.label
		if sameTopic {
			name = upperFirst(strings.TrimPrefix(place.name, "the "))
		}
		nameFace, _, _ := fitText(assets.medium, name, []float64{22, 20, 18, 16}, halfW, 1)
		y := area.Max.Y + 34
		centered(nameFace, pal.altBlack, y, name)
		nameFace.Close()
		y += 46
		centered(valueFace, pal.darkGreen, y, formatRate(place.value))
		if place.group != "" {
			y += 26
			centered(noteFace, pal.altDark, y, place.group)
		}
	}
}

// fitShapes scales and centers shapes, in place, to fit area.
func fitShapes(shapes [][][2]float32, area image.Rectangle) {
	minX, minY, maxX, maxY := shapesBox(shapes)
	w, h := maxX-minX, maxY-minY
	if w <= 0 || h <= 0 {
		return
	}
	scale := min(float32(area.Dx())/w, float32(area.Dy())/h)
	left := float32(area.Min.X) + (float32(area.Dx())-w*scale)/2
	top := float32(area.Min.Y) + (float32(area.Dy())-h*scale)/2
	for _, pts := range shapes {
		for j, p := range pts {
			pts[j] = [2]float32{left + (p[0]-minX)*scale, top + (p[1]-minY)*scale}
		}
	}
}
