package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/vector"
)

// The rate map and unknown demographic map cards' share image: the report's
// states or counties, colored by the scale the app's map uses. Everything that
// could drift from the app comes from the build: build-share-meta.ts records
// each map's dataset, column and colors (from the app's mapColorRange and
// mapColorInterpolator), and shareGeo.ts projects the shapes with the app's
// own map code. What stays here is applying the scale to the rows, which
// depends on the data and so can't be done at build time; TestMapScaleParity
// holds it to createColorScale.

// shareMapSpec is what the rate map card reads (MapCard).
type shareMapSpec struct {
	Dataset string `json:"dataset"`
	Metric  string `json:"metric"`
	Title   string `json:"title"`
	// The stepped scale's colors, lowest values first.
	Colors []string `json:"colors"`
	Zero   string   `json:"zero"`
	// Fixed thresholds between the colors, for Medicare adherence rates,
	// instead of the data's quantiles.
	Breakpoints []float64 `json:"breakpoints"`
	// The column flagging a withheld rate, for sources that suppress.
	Suppressed string `json:"suppressed"`
	// The children's data source, which can differ from the report's own
	// (a state's counties can come from another source than the state).
	Source string `json:"source"`
}

// shareUnknownsMapSpec is what the unknown demographic map card reads
// (UnknownsMapCard): each place's highest share among the unknown groups.
type shareUnknownsMapSpec struct {
	Dataset string   `json:"dataset"`
	Metric  string   `json:"metric"`
	Title   string   `json:"title"`
	Groups  []string `json:"groups"`
	Source  string   `json:"source"`
}

// shareRegion is one state or county on a map card. Its kind sets its
// outline: a place with no data is white, so it needs a gray edge to show.
type shareRegion struct {
	fips  string
	rings [][]float32 // closed rings as x, y pairs in the shapes' box
	fill  color.RGBA
	kind  shareRegionKind
}

type shareRegionKind int

// In drawing order, so a suppressed place's dark outline lands on top of its
// neighbors', as in the app.
const (
	shareRegionValue shareRegionKind = iota
	shareRegionNoData
	shareRegionSuppressed
)

// shareGeo is one file from share-geo/: a map's places, already projected.
type shareGeo struct {
	Shapes map[string][][]float32 `json:"shapes"`
}

var shareGeoCache sync.Map // path -> *shareGeo

// readShareGeo is replaced in tests.
var readShareGeo = os.ReadFile

// loadShareGeo reads the shapes for a map of the place, or nil when the build
// has none for it. The build is immutable, so a file is read once.
func loadShareGeo(dir, placeCode string) (*shareGeo, error) {
	name := "states.json"
	if childLevel(placeCode) == "county" {
		name = "counties-" + placeCode + ".json"
	}
	path := filepath.Join(dir, name)
	if v, ok := shareGeoCache.Load(path); ok {
		return v.(*shareGeo), nil
	}
	raw, err := readShareGeo(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var geo shareGeo
	if err := json.Unmarshal(raw, &geo); err != nil {
		return nil, err
	}
	actual, _ := shareGeoCache.LoadOrStore(path, &geo)
	return actual.(*shareGeo), nil
}

// childLevel is the level a map of the place is drawn at.
func childLevel(placeCode string) string {
	if geoLevel(placeCode) == "national" {
		return "state"
	}
	return "county"
}

// eachChildRow calls fn with each row for a place the report's map draws: the
// states on a national map, the state's counties on a state map.
func eachChildRow(ctx context.Context, dataset, placeCode string, fn func(fips string, row map[string]any)) (int64, error) {
	level := childLevel(placeCode)
	raw, gen, err := readShareChartData(ctx, datasetObjectName(dataset, level, placeCode))
	if err != nil {
		return 0, err
	}
	column := fipsColumn(level)
	return gen, eachRow(raw, func(row map[string]any) {
		fips, _ := row[column].(string)
		if fips != placeCode && (placeCode == usaFips || strings.HasPrefix(fips, placeCode)) {
			fn(fips, row)
		}
	})
}

// loadShareRateMap reads each child place's rate for the group the link
// selects, or overall when it selects none, as the rate map card draws it.
func loadShareRateMap(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	spec := report.chart.Map
	type groupRates struct {
		values     map[string]float64
		suppressed map[string]bool
		order      []string // the places with a value, in the dataset's order
	}
	// A city region draws only its counties, as the app's map does, and a
	// county (a compare column) only itself, from its state's county map.
	mapCode := report.placeCode
	var inRegion map[string]bool
	if geoLevel(mapCode) == "county" {
		inRegion = map[string]bool{mapCode: true}
		mapCode = mapCode[:2]
	} else if region, ok := meta.CityRegions[report.cityRegion]; ok {
		inRegion = map[string]bool{}
		for _, fips := range region.Counties {
			inRegion[fips] = true
		}
	}
	geo, err := loadShareGeo(meta.geoDir, mapCode)
	if err != nil || geo == nil {
		return nil, 0, err
	}
	if inRegion != nil {
		shapes := map[string][][]float32{}
		for fips, rings := range geo.Shapes {
			if inRegion[fips] {
				shapes[fips] = rings
			}
		}
		geo = &shareGeo{Shapes: shapes}
	}
	byGroup := map[string]*groupRates{}
	gen, err := eachChildRow(ctx, spec.Dataset, mapCode, func(fips string, row map[string]any) {
		group, _ := row[report.demo].(string)
		if group != "All" && report.selectionIndex(group, meta) < 0 || inRegion != nil && !inRegion[fips] {
			return
		}
		rates := byGroup[group]
		if rates == nil {
			rates = &groupRates{values: map[string]float64{}, suppressed: map[string]bool{}}
			byGroup[group] = rates
		}
		if v, ok := row[spec.Metric].(float64); ok {
			rates.values[fips] = v
			rates.order = append(rates.order, fips)
		} else if spec.Suppressed != "" && row[spec.Suppressed] == true {
			rates.suppressed[fips] = true
		}
	})
	if err != nil {
		return nil, 0, err
	}
	// The selected group, when some place has a rate or a withheld one for
	// it; otherwise the overall map, as a selection naming no group gets.
	chart := &shareChartData{label: spec.Title, source: sourceLabel(spec.Source)}
	if region, ok := meta.CityRegions[report.cityRegion]; ok {
		chart.label += " in the " + region.Label
	}
	shown, shownGroup := byGroup["All"], ""
	for group, rates := range byGroup {
		if group == "All" || len(rates.values) == 0 && len(rates.suppressed) == 0 {
			continue
		}
		// The map shows one group: the first the link names.
		if shownGroup == "" || report.selectionIndex(group, meta) < report.selectionIndex(shownGroup, meta) {
			shown, shownGroup = rates, group
		}
	}
	if shownGroup != "" {
		chart.groupName = meta.groupLabel(report.demo, shownGroup)
		chart.label += ": " + chart.groupName
		chart.selection = groupParam(shownGroup, meta.shortLabels())
	}
	// As the card, which says the map is unavailable when no place has a
	// rate or a withheld one.
	if shown == nil || len(shown.values) == 0 && len(shown.suppressed) == 0 {
		return nil, gen, nil
	}
	values, suppressed := shown.values, shown.suppressed
	// The highest / lowest view keeps only the extreme places, colors them on
	// their own scale, and leaves the rest white, withheld or not, as MapCard
	// does when more than one place has a rate.
	if report.extremes && len(values) > 1 {
		lowest, highest := extremePlaces(shown.order, values, meta.MapExtremesCount)
		values, suppressed = map[string]float64{}, nil
		for _, fips := range slices.Concat(lowest, highest) {
			values[fips] = shown.values[fips]
		}
		chart.label += " (only " + meta.ChildPlaces[report.placeCode] + " with rate extremes)"
		chart.grayOutlines = true
	}
	colors := parseColorList(spec.Colors)
	zero, _ := parseHexColor(spec.Zero)
	scale := steppedMapScale(mapValues(values), colors, spec.Breakpoints)
	chart.regions = mapRegions(geo, values, suppressed, zero, scale, meta.palette)
	chart.legend = colors
	return chart, gen, nil
}

// loadShareUnknownsMap reads each child place's share with an unknown group,
// taking the higher of unknown race and unknown ethnicity where a source
// reports both, as the unknown demographic map card does.
func loadShareUnknownsMap(ctx context.Context, report shareReport, meta *shareMeta) (*shareChartData, int64, error) {
	spec := report.chart.UnknownsMap
	ramp := meta.palette.unknownsRamp
	geo, err := loadShareGeo(meta.geoDir, report.placeCode)
	if err != nil || geo == nil || len(ramp) == 0 {
		return nil, 0, err
	}
	unknown := map[string]bool{}
	for _, g := range spec.Groups {
		unknown[g] = true
	}
	values := map[string]float64{}
	gen, err := eachChildRow(ctx, spec.Dataset, report.placeCode, func(fips string, row map[string]any) {
		group, _ := row[report.demo].(string)
		v, ok := row[spec.Metric].(float64)
		if !unknown[group] || !ok {
			return
		}
		if prev, seen := values[fips]; !seen || v > prev {
			values[fips] = v
		}
	})
	if err != nil {
		return nil, 0, err
	}
	// As the card: no map when no place reports unknowns, or every place
	// reports none.
	allZero := true
	for _, v := range values {
		allZero = allZero && v == 0
	}
	if allZero {
		return nil, gen, nil
	}
	scale := symlogMapScale(mapValues(values), ramp)
	return &shareChartData{
		label:   spec.Title,
		source:  sourceLabel(spec.Source),
		regions: mapRegions(geo, values, nil, meta.palette.unknownsZero, scale, meta.palette),
		legend:  ramp,
	}, gen, nil
}

// extremePlaces mirrors getExtremeValues: the size lowest and highest places,
// or every place tied at an end when more than one is, with no place in
// both. order is the places in the dataset's order, which settles ties.
func extremePlaces(order []string, values map[string]float64, size int) (lowest, highest []string) {
	if len(order) == 0 {
		return nil, nil
	}
	sorted := slices.Clone(order)
	slices.SortStableFunc(sorted, func(a, b string) int { return cmp.Compare(values[a], values[b]) })
	size = min(size, len(sorted))
	tiedAt := func(places []string, v float64) []string {
		var out []string
		for _, fips := range places {
			if values[fips] == v {
				out = append(out, fips)
			}
		}
		return out
	}
	lowest = slices.Clone(sorted[:size])
	if tied := tiedAt(sorted, values[sorted[0]]); len(tied) > 1 {
		lowest = tied
	}
	slices.Reverse(sorted)
	top := sorted[:size]
	if tied := tiedAt(sorted, values[sorted[0]]); len(tied) > 1 {
		top = tied
	}
	for _, fips := range top {
		if !slices.Contains(lowest, fips) {
			highest = append(highest, fips)
		}
	}
	return lowest, highest
}

func mapValues(values map[string]float64) []float64 {
	out := make([]float64, 0, len(values))
	for _, v := range values {
		out = append(out, v)
	}
	sort.Float64s(out)
	return out
}

// mapRegions colors each shape as getFillColor does: zero in the scale's zero
// color, a value by the scale, a withheld value gray, and no data white.
func mapRegions(geo *shareGeo, values map[string]float64, suppressed map[string]bool, zero color.RGBA, scale func(float64) color.RGBA, pal sharePalette) []shareRegion {
	regions := make([]shareRegion, 0, len(geo.Shapes))
	for fips, rings := range geo.Shapes {
		r := shareRegion{fips: fips, rings: rings, fill: pal.altWhite, kind: shareRegionNoData}
		if v, ok := values[fips]; ok {
			r.kind, r.fill = shareRegionValue, scale(v)
			if v == 0 {
				r.fill = zero
			}
		} else if suppressed[fips] {
			r.kind, r.fill = shareRegionSuppressed, pal.altGray
		}
		regions = append(regions, r)
	}
	// A fixed order, so the same data always draws the same image.
	sort.Slice(regions, func(i, j int) bool {
		if regions[i].kind != regions[j].kind {
			return regions[i].kind < regions[j].kind
		}
		return regions[i].fips < regions[j].fips
	})
	return regions
}

// steppedMapScale mirrors createColorScale's stepped scales (d3's
// scaleThreshold and scaleQuantile): fixed breakpoints when given; else, when
// the data has fewer distinct values than colors, one step per value; else
// steps at the quantiles of the values above zero.
func steppedMapScale(sorted []float64, colors []color.RGBA, breakpoints []float64) func(float64) color.RGBA {
	if len(colors) == 0 {
		return func(float64) color.RGBA { return color.RGBA{} }
	}
	thresholds, steps := breakpoints, colors
	if thresholds == nil {
		var domain []float64
		for _, v := range sorted {
			if v > 0 {
				domain = append(domain, v)
			}
		}
		var unique []float64
		for i, v := range domain {
			if i == 0 || v != domain[i-1] {
				unique = append(unique, v)
			}
		}
		if len(unique) > 0 && len(unique) < len(colors) {
			thresholds, steps = unique, colors[:len(unique)+1]
		} else {
			for i := 1; i < len(colors); i++ {
				thresholds = append(thresholds, quantileSorted(domain, float64(i)/float64(len(colors))))
			}
		}
	}
	return func(v float64) color.RGBA {
		// d3's bisectRight: a value equal to a threshold takes the step above it.
		i := sort.Search(len(thresholds), func(i int) bool { return thresholds[i] > v })
		return steps[min(i, len(steps)-1)]
	}
}

// quantileSorted is d3's quantileSorted (the R-7 method) on ascending values.
func quantileSorted(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return math.NaN()
	}
	h := float64(len(sorted)-1) * p
	lo := int(math.Floor(h))
	if lo+1 >= len(sorted) {
		return sorted[len(sorted)-1]
	}
	return sorted[lo] + (sorted[lo+1]-sorted[lo])*(h-float64(lo))
}

// symlogMapScale mirrors the unknowns map's scaleSequentialSymlog over the
// data's range, reading each color off the app's interpolator sampled in ramp.
func symlogMapScale(sorted []float64, ramp []color.RGBA) func(float64) color.RGBA {
	symlog := func(x float64) float64 {
		return math.Copysign(math.Log1p(math.Abs(x)), x)
	}
	t0, t1 := symlog(sorted[0]), symlog(sorted[len(sorted)-1])
	return func(v float64) color.RGBA {
		t := 0.5 // d3's sequential scale on a single value
		if t1 != t0 {
			t = (symlog(v) - t0) / (t1 - t0)
		}
		i := int(math.Round(t * float64(len(ramp)-1)))
		return ramp[min(max(i, 0), len(ramp)-1)]
	}
}

const (
	// shareMapOverflow is how far past the panel's bottom a tall map may run
	// so it can fill the panel's width; the fade hides the cut.
	shareMapOverflow = 1.25
	// shareMapFadeFrom is how far down the visible map the fade starts.
	shareMapFadeFrom = 0.55
	shareMapStroke   = 0.8
)

// drawShareMap draws a map card's teaser: the places filled as in the app,
// under a legend strip from lower to higher with no values, fading out toward
// the bottom so the full map is left to the report.
func drawShareMap(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	inner, titleBase := drawChartPanel(img, assets, pal, panel, chart.label, true)

	face := newFace(assets.medium, 18)
	defer face.Close()
	legendMid := titleBase + 30
	drawMapLegend(img, face, pal, inner.Min.X, legendMid, 180, chart.legend)
	area := image.Rect(inner.Min.X, legendMid+28, inner.Max.X, panel.Max.Y)
	drawn := drawMapRegions(img, pal, chart, area, panel, shareMapOverflow)
	fadeMapBottom(img, pal, area.Min.Y, image.Rect(panel.Min.X, 0, panel.Max.X, min(drawn.Max.Y, panel.Max.Y)))
}

// fadeMapBottom fades a map out toward the bottom of r, from partway down
// between top and r's bottom.
func fadeMapBottom(img *image.RGBA, pal sharePalette, top int, r image.Rectangle) {
	r.Min.Y = top + int(float32(r.Max.Y-top)*shareMapFadeFrom)
	fadeDown(img, r, pal.exploreBg)
}

// drawMapLegend draws a strip of a map's colors, stripW wide and centered on
// mid, between "Lower" and "Higher", starting at x.
func drawMapLegend(img *image.RGBA, face font.Face, pal sharePalette, x, mid, stripW int, colors []color.RGBA) {
	const stripH = 14
	stripX := drawText(img, face, pal.altBlack, x, mid+6, "Lower") + 10
	for i, c := range colors {
		x0 := stripX + stripW*i/len(colors)
		x1 := stripX + stripW*(i+1)/len(colors)
		fillRect(img, image.Rect(x0, mid-stripH/2, x1, mid+stripH/2), c)
	}
	drawText(img, face, pal.altBlack, stripX+stripW+10, mid+6, "Higher")
}

// drawMapRegions fills and outlines a map's places in area, clipped to clip,
// and returns where the map lands before clipping. The map fits the area's
// width, or its height times overflow when the map is tall, so an overflow
// above 1 runs it past the bottom rather than shrinking it.
func drawMapRegions(img *image.RGBA, pal sharePalette, chart *shareChartData, area, clip image.Rectangle, overflow float32) image.Rectangle {
	places := make([][][][2]float32, len(chart.regions))
	var all [][][2]float32
	for i, r := range chart.regions {
		for _, ring := range r.rings {
			pts := make([][2]float32, 0, len(ring)/2)
			for j := 0; j+1 < len(ring); j += 2 {
				pts = append(pts, [2]float32{ring[j], ring[j+1]})
			}
			places[i] = append(places[i], pts)
		}
		all = append(all, places[i]...)
	}
	minX, minY, maxX, maxY := shapesBox(all)
	w, h := maxX-minX, maxY-minY
	if w <= 0 || h <= 0 {
		return image.Rectangle{}
	}
	scale := min(float32(area.Dx())/w, float32(area.Dy())*overflow/h)
	left := float32(area.Min.X) + (float32(area.Dx())-w*scale)/2
	top := float32(area.Min.Y)
	for _, pts := range all {
		for j, p := range pts {
			pts[j] = [2]float32{left + (p[0]-minX)*scale, top + (p[1]-minY)*scale}
		}
	}

	outline := map[shareRegionKind]color.RGBA{
		shareRegionValue:      pal.altWhite,
		shareRegionNoData:     pal.altGray,
		shareRegionSuppressed: pal.altDark,
	}
	if chart.grayOutlines {
		outline[shareRegionValue], outline[shareRegionSuppressed] = pal.altGray, pal.altGray
	}
	for i, r := range chart.regions {
		fillShapes(img, clip, places[i], r.fill)
	}
	for i, r := range chart.regions {
		strokeShapes(img, clip, places[i], shareMapStroke, outline[r.kind])
	}

	return image.Rect(int(left), int(top), int(left+w*scale), int(top+h*scale))
}

// shapesBox is the box around shapes' points.
func shapesBox(shapes [][][2]float32) (minX, minY, maxX, maxY float32) {
	minX, minY = float32(math.Inf(1)), float32(math.Inf(1))
	maxX, maxY = float32(math.Inf(-1)), float32(math.Inf(-1))
	for _, pts := range shapes {
		for _, p := range pts {
			minX, maxX = min(minX, p[0]), max(maxX, p[0])
			minY, maxY = min(minY, p[1]), max(maxY, p[1])
		}
	}
	return minX, minY, maxX, maxY
}

// shapesBounds is the pixel box around shapes, grown by pad, within clip.
func shapesBounds(shapes [][][2]float32, pad float32, clip image.Rectangle) image.Rectangle {
	minX, minY, maxX, maxY := shapesBox(shapes)
	return image.Rect(
		int(math.Floor(float64(minX-pad))), int(math.Floor(float64(minY-pad))),
		int(math.Ceil(float64(maxX+pad))), int(math.Ceil(float64(maxY+pad))),
	).Intersect(clip)
}

// fillShapes fills one place's rings. Its rasterizer covers only the place's
// box, so a map of hundreds of counties stays fast. Rings keep the winding
// geoPath gave them, unlike addPolygon: a hole runs opposite its outer ring,
// so the place it surrounds (an independent city, say) isn't painted over.
func fillShapes(img *image.RGBA, clip image.Rectangle, shapes [][][2]float32, c color.RGBA) {
	b := shapesBounds(shapes, 0, clip)
	if b.Empty() {
		return
	}
	z := vector.NewRasterizer(b.Dx(), b.Dy())
	offset := [2]float32{float32(b.Min.X), float32(b.Min.Y)}
	for _, pts := range shapes {
		z.MoveTo(pts[0][0]-offset[0], pts[0][1]-offset[1])
		for _, p := range pts[1:] {
			z.LineTo(p[0]-offset[0], p[1]-offset[1])
		}
		z.ClosePath()
	}
	z.Draw(img, b, &image.Uniform{c}, image.Point{})
}

// strokeShapes outlines one place's rings, each edge as a thin quad.
func strokeShapes(img *image.RGBA, clip image.Rectangle, shapes [][][2]float32, width float32, c color.RGBA) {
	b := shapesBounds(shapes, width, clip)
	if b.Empty() {
		return
	}
	z := vector.NewRasterizer(b.Dx(), b.Dy())
	offset := [2]float32{float32(b.Min.X), float32(b.Min.Y)}
	r := width / 2
	for _, pts := range shapes {
		for i, p := range pts {
			q := pts[(i+1)%len(pts)]
			dx, dy := q[0]-p[0], q[1]-p[1]
			length := float32(math.Hypot(float64(dx), float64(dy)))
			if length == 0 {
				continue
			}
			nx, ny := -dy/length*r, dx/length*r
			addPolygon(z, [][2]float32{
				{p[0] + nx, p[1] + ny}, {q[0] + nx, q[1] + ny},
				{q[0] - nx, q[1] - ny}, {p[0] - nx, p[1] - ny},
			}, offset)
		}
	}
	z.Draw(img, b, &image.Uniform{c}, image.Point{})
}
