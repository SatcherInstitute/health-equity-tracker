package main

import (
	"bytes"
	"context"
	"embed"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"maps"
	"math"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
)

// The share image for a report link: a 1200x630 card naming the report's topic,
// demographic and place, with the tracker and Satcher Health Leadership
// Institute marks. 1200x630 is the size every major platform crops from; text
// stays inside a centered safe area because X, LinkedIn and iMessage each crop
// the edges differently, and Slack shows a thumbnail where only the headline
// survives.
//
// share_assets holds DM Sans (the site's heading face, Open Font License, converted to
// TTF from @fontsource/dm-sans because Go reads no WOFF) and copies of the two
// logos the site itself shows.

//go:embed share_assets
var shareAssets embed.FS

const (
	shareImageWidth  = 1200
	shareImageHeight = 630
	shareMarginX     = 72
	shareImageMaxAge = 24 * time.Hour
)

// sharePalette is the card's colors, read by token name from the colors
// share-meta.json carries (the frontend's generated design tokens), so the
// card follows any change to the site's palette.
type sharePalette struct {
	altGreen, darkGreen, altBlack, altWhite, footer, groupGreen,
	timePastel, altDark, altGray, timeYellow, exploreBg, barLight, barDark color.RGBA
	// The trends chart's line colors, by group.
	groups map[string]color.RGBA
	// The colors for a group with none of its own, in the order the app hands them out.
	fallback []color.RGBA
	// The unknown demographic map's continuous scale, lowest share first,
	// and its color for a share of zero.
	unknownsRamp []color.RGBA
	unknownsZero color.RGBA
}

func parseHexColor(s string) (color.RGBA, bool) {
	hex := strings.TrimPrefix(s, "#")
	v, err := strconv.ParseUint(hex, 16, 32)
	if len(hex) != 6 || err != nil {
		return color.RGBA{}, false
	}
	return color.RGBA{uint8(v >> 16), uint8(v >> 8), uint8(v), 0xff}, true
}

// parseGroupColors skips a color it can't read; that group's line falls back
// to a neutral color.
func parseGroupColors(hexes map[string]string) map[string]color.RGBA {
	out := map[string]color.RGBA{}
	for group, hex := range hexes {
		if c, ok := parseHexColor(hex); ok {
			out[group] = c
		}
	}
	return out
}

// parseColorList skips a color it can't read.
func parseColorList(hexes []string) []color.RGBA {
	var out []color.RGBA
	for _, hex := range hexes {
		if c, ok := parseHexColor(hex); ok {
			out = append(out, c)
		}
	}
	return out
}

// lineColors is each line's color in the app's trends chart, in the order of
// lines, which must be every line the chart has: an unmapped group's color
// depends on the others. A mapped group keeps its color. The unmapped groups,
// in name order, take the fallback colors the mapped groups aren't using, so
// no two lines share a color until the fallbacks run out. This is
// assignGroupColors in frontend/src/charts/trendsChart/groupColors.ts; keep
// the two in step (TestLineColors and groupColors.test.ts share a scenario).
// With no fallback colors, an unmapped group is the neutral color.
func (p sharePalette) lineColors(lines []shareLine) []color.RGBA {
	assigned := map[string]color.RGBA{}
	used := map[color.RGBA]bool{}
	var unmapped []string
	for _, line := range lines {
		c, ok := p.groups[line.colorKey]
		if !ok && line.isAll {
			c, ok = p.timeYellow, true
		}
		if ok {
			assigned[line.colorKey], used[c] = c, true
		} else if !slices.Contains(unmapped, line.colorKey) {
			unmapped = append(unmapped, line.colorKey)
		}
	}

	var pool []color.RGBA
	for _, c := range p.fallback {
		if !used[c] {
			pool = append(pool, c)
		}
	}
	if len(pool) == 0 {
		pool = p.fallback
	}
	sort.Strings(unmapped)
	for i, key := range unmapped {
		assigned[key] = p.altDark
		if len(pool) > 0 {
			assigned[key] = pool[i%len(pool)]
		}
	}

	out := make([]color.RGBA, len(lines))
	for i, line := range lines {
		out[i] = assigned[line.colorKey]
	}
	return out
}

func newSharePalette(tokens map[string]string) (sharePalette, error) {
	var p sharePalette
	for name, dst := range map[string]*color.RGBA{
		"altGreen":        &p.altGreen,
		"darkGreen":       &p.darkGreen,
		"altBlack":        &p.altBlack,
		"altWhite":        &p.altWhite,
		"footerColor":     &p.footer,
		"groupGreen":      &p.groupGreen,
		"timePastelGreen": &p.timePastel,
		"altDark":         &p.altDark,
		"altGray":         &p.altGray,
		"timeYellow":      &p.timeYellow,
		"exploreBgColor":  &p.exploreBg,
		"barChartLight":   &p.barLight,
		"barChartDark":    &p.barDark,
	} {
		c, ok := parseHexColor(tokens[name])
		if !ok {
			return p, fmt.Errorf("color token %s: %q is not a 6-digit hex color", name, tokens[name])
		}
		*dst = c
	}
	return p, nil
}

type shareAssetSet struct {
	medium, bold *opentype.Font
	hetLogo      image.Image
	partnerLogo  image.Image
}

var (
	shareAssetsOnce sync.Once
	shareAssetsVal  *shareAssetSet
	shareAssetsErr  error
)

func loadShareAssets() (*shareAssetSet, error) {
	shareAssetsOnce.Do(func() {
		set := &shareAssetSet{}
		readFont := func(name string) *opentype.Font {
			if shareAssetsErr != nil {
				return nil
			}
			raw, err := shareAssets.ReadFile("share_assets/" + name)
			if err != nil {
				shareAssetsErr = err
				return nil
			}
			f, err := opentype.Parse(raw)
			if err != nil {
				shareAssetsErr = err
			}
			return f
		}
		readPNG := func(name string) image.Image {
			if shareAssetsErr != nil {
				return nil
			}
			raw, err := shareAssets.ReadFile("share_assets/" + name)
			if err != nil {
				shareAssetsErr = err
				return nil
			}
			img, err := png.Decode(bytes.NewReader(raw))
			if err != nil {
				shareAssetsErr = err
			}
			return img
		}
		set.medium = readFont("DMSans-500.ttf")
		set.bold = readFont("DMSans-700.ttf")
		set.hetLogo = readPNG("het-logo-400.png")
		set.partnerLogo = readPNG("PartnerSatcher.png")
		shareAssetsVal = set
	})
	return shareAssetsVal, shareAssetsErr
}

func newFace(f *opentype.Font, size float64) font.Face {
	face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72, Hinting: font.HintingFull})
	if err != nil {
		// Only fails on a nil font or a non-positive size, both programmer errors.
		panic(err)
	}
	return face
}

// wrapText breaks text into lines no wider than maxWidth. A single word wider
// than the line stays on a line of its own rather than being cut.
func wrapText(face font.Face, text string, maxWidth int) []string {
	var lines []string
	var line string
	for _, word := range strings.Fields(text) {
		candidate := word
		if line != "" {
			candidate = line + " " + word
		}
		if line != "" && font.MeasureString(face, candidate).Ceil() > maxWidth {
			lines = append(lines, line)
			line = word
			continue
		}
		line = candidate
	}
	if line != "" {
		lines = append(lines, line)
	}
	return lines
}

// fitText picks the largest size from sizes at which text wraps to at most
// maxLines, falling back to the smallest size with its lines truncated.
func fitText(f *opentype.Font, text string, sizes []float64, maxWidth, maxLines int) (font.Face, []string, float64) {
	for _, size := range sizes {
		face := newFace(f, size)
		if lines := wrapText(face, text, maxWidth); len(lines) <= maxLines {
			return face, lines, size
		}
		face.Close()
	}
	size := sizes[len(sizes)-1]
	face := newFace(f, size)
	lines := wrapText(face, text, maxWidth)
	if len(lines) > maxLines {
		lines = lines[:maxLines]
		last := lines[maxLines-1]
		for last != "" && font.MeasureString(face, last+"…").Ceil() > maxWidth {
			last = last[:strings.LastIndex(last, " ")+1]
			last = strings.TrimRight(last, " ")
			if !strings.Contains(last, " ") {
				break
			}
		}
		lines[maxLines-1] = last + "…"
	}
	return face, lines, size
}

func fillRect(dst *image.RGBA, r image.Rectangle, c color.Color) {
	draw.Draw(dst, r, &image.Uniform{c}, image.Point{}, draw.Src)
}

// fillBar draws a bar with its right end rounded and its left end square,
// the shape the app's rate bar chart draws (buildRoundedBarString).
func fillBar(dst *image.RGBA, r image.Rectangle, radius float32, c color.Color) {
	w, h := float32(r.Dx()), float32(r.Dy())
	radius = min(radius, w/2, h/2)
	z := vector.NewRasterizer(r.Dx(), r.Dy())
	z.MoveTo(0, 0)
	z.LineTo(w-radius, 0)
	z.QuadTo(w, 0, w, radius)
	z.LineTo(w, h-radius)
	z.QuadTo(w, h, w-radius, h)
	z.LineTo(0, h)
	z.ClosePath()
	z.Draw(dst, r, &image.Uniform{c}, image.Point{})
}

// fillCircle draws a filled circle of radius r centered at (x, y).
func fillCircle(dst *image.RGBA, x, y int, r float32, c color.Color) {
	bounds := image.Rect(x-int(r)-1, y-int(r)-1, x+int(r)+1, y+int(r)+1)
	z := vector.NewRasterizer(bounds.Dx(), bounds.Dy())
	addPolygon(z, circle([2]float32{float32(x), float32(y)}, r), [2]float32{float32(bounds.Min.X), float32(bounds.Min.Y)})
	z.Draw(dst, bounds, &image.Uniform{c}, image.Point{})
}

// fadeDown blends the rectangle into c from top to bottom, clear at the top
// and solid at the bottom.
func fadeDown(dst *image.RGBA, r image.Rectangle, c color.RGBA) {
	for y := r.Min.Y; y < r.Max.Y; y++ {
		t := float64(y-r.Min.Y+1) / float64(r.Dy())
		a := uint8(255 * t * t * (3 - 2*t)) // smoothstep
		row := image.Rect(r.Min.X, y, r.Max.X, y+1)
		draw.Draw(dst, row, &image.Uniform{color.NRGBA{c.R, c.G, c.B, a}}, image.Point{}, draw.Over)
	}
}

// drawScaled draws src scaled to the given height, top-left at (x, y), and
// returns the width it took.
func drawScaled(dst *image.RGBA, src image.Image, x, y, height int) int {
	b := src.Bounds()
	width := b.Dx() * height / b.Dy()
	draw.CatmullRom.Scale(dst, image.Rect(x, y, x+width, y+height), src, b, draw.Over, nil)
	return width
}

func drawText(dst *image.RGBA, face font.Face, c color.Color, x, baseline int, text string) int {
	d := &font.Drawer{Dst: dst, Src: &image.Uniform{c}, Face: face, Dot: fixed.P(x, baseline)}
	d.DrawString(text)
	return d.Dot.X.Ceil()
}

func renderShareImage(report shareReport, chart *shareChartData, pal sharePalette) ([]byte, error) {
	assets, err := loadShareAssets()
	if err != nil {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, shareImageWidth, shareImageHeight))
	fillRect(img, img.Bounds(), pal.altWhite)

	// Brand stripe across the top.
	fillRect(img, image.Rect(0, 0, shareImageWidth, 14), pal.altGreen)
	fillRect(img, image.Rect(0, 14, shareImageWidth, 20), pal.groupGreen)

	// Header: logo and wordmark.
	logoSize := 64
	logoW := drawScaled(img, assets.hetLogo, shareMarginX, 58, logoSize)
	wordmark := newFace(assets.medium, 34)
	defer wordmark.Close()
	drawText(img, wordmark, pal.altGreen, shareMarginX+logoW+20, 58+logoSize/2+12, "Health Equity Tracker")

	footerTop := 510

	if chart != nil && chart.compare != nil {
		// Two maps need the full width: the headline and subhead move up
		// beside the wordmark, a line each, and the panel spans the image.
		x := shareMarginX + logoW + 20 + font.MeasureString(wordmark, "Health Equity Tracker").Ceil() + 48
		width := shareImageWidth - 40 - x
		headFace, headLines, _ := fitText(assets.bold, report.headline, []float64{40, 36, 32, 28}, width, 1)
		defer headFace.Close()
		subFace, subLines, _ := fitText(assets.medium, report.subhead, []float64{24, 22, 20, 18}, width, 1)
		defer subFace.Close()
		drawText(img, headFace, pal.darkGreen, x, 92, headLines[0])
		drawText(img, subFace, pal.altBlack, x, 128, subLines[0])
		drawShareChart(img, assets, pal, chart, image.Rect(40, 150, shareImageWidth-40, footerTop-18))
	} else {
		// Headline, then the subhead directly beneath it, vertically centered in
		// the space between the header and the footer. With a chart, the text
		// takes the left column and the chart the right.
		textWidth := shareImageWidth - 2*shareMarginX
		headSizes := []float64{80, 72, 64, 56, 50}
		subSizes := []float64{44, 40, 36, 32}
		headMax, subMax := 2, 2
		if chart != nil {
			textWidth = shareChartLeft - 40 - shareMarginX
			headSizes = []float64{60, 54, 48, 42, 38}
			subSizes = []float64{30, 28, 26, 24}
			headMax, subMax = 4, 3
		}
		headFace, headLines, headSize := fitText(assets.bold, report.headline, headSizes, textWidth, headMax)
		defer headFace.Close()
		subFace, subLines, subSize := fitText(assets.medium, report.subhead, subSizes, textWidth, subMax)
		defer subFace.Close()

		headLead := int(headSize * 1.1)
		subLead := int(subSize * 1.25)
		gap := 18
		blockHeight := len(headLines)*headLead + gap + len(subLines)*subLead
		top := 150 + (footerTop-150-blockHeight)/2

		y := top
		for _, line := range headLines {
			y += headLead
			drawText(img, headFace, pal.darkGreen, shareMarginX, y-int(headSize*0.22), line)
		}
		y += gap
		for _, line := range subLines {
			y += subLead
			drawText(img, subFace, pal.altBlack, shareMarginX, y-int(subSize*0.3), line)
		}

		if chart != nil {
			panel := image.Rect(shareChartLeft, 44, shareImageWidth-40, footerTop-18)
			drawShareChart(img, assets, pal, chart, panel)
		}
	}

	// Footer: domain on the left, partner mark on the right.
	fillRect(img, image.Rect(0, footerTop, shareImageWidth, shareImageHeight), pal.footer)
	domain := newFace(assets.medium, 30)
	defer domain.Close()
	footerMid := footerTop + (shareImageHeight-footerTop)/2
	if chart != nil && chart.source != "" {
		// The chart's source sits under the domain, out of the chart panel.
		drawText(img, domain, pal.timePastel, shareMarginX, footerMid-4, "healthequitytracker.org")
		sourceFace := newFace(assets.medium, 20)
		defer sourceFace.Close()
		drawText(img, sourceFace, pal.altDark, shareMarginX, footerMid+28, truncateToWidth(sourceFace, chart.source, 560))
	} else {
		drawText(img, domain, pal.timePastel, shareMarginX, footerMid+11, "healthequitytracker.org")
	}
	partnerH := 72
	pb := assets.partnerLogo.Bounds()
	partnerW := pb.Dx() * partnerH / pb.Dy()
	drawScaled(img, assets.partnerLogo, shareImageWidth-shareMarginX-partnerW, footerMid-partnerH/2, partnerH)

	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

const shareChartLeft = 600

// truncateToWidth shortens text with an ellipsis until it fits.
func truncateToWidth(face font.Face, text string, maxWidth int) string {
	if font.MeasureString(face, text).Ceil() <= maxWidth {
		return text
	}
	runes := []rune(text)
	for len(runes) > 1 {
		runes = runes[:len(runes)-1]
		candidate := strings.TrimRight(string(runes), " ") + "…"
		if font.MeasureString(face, candidate).Ceil() <= maxWidth {
			return candidate
		}
	}
	return "…"
}

const (
	// shareChartFullRows is how many bars a long chart shows in full before
	// the faded one.
	shareChartFullRows = 4
	// shareBarRadius rounds the bar ends. The app uses 4px on bars about 48px
	// tall; previews show this image at about half size, so it is a little
	// larger here to read the same.
	shareBarRadius = 6
)

// drawShareChart draws the chart panel for the chart's kind.
func drawShareChart(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	switch {
	case chart.compare != nil:
		drawShareCompare(img, assets, pal, chart, panel)
	case chart.lines != nil:
		drawShareTrends(img, assets, pal, chart, panel)
	case chart.regions != nil:
		drawShareMap(img, assets, pal, chart, panel)
	default:
		drawShareBars(img, assets, pal, chart, panel)
	}
}

// drawChartPanel fills the panel and draws the chart's title across its top,
// shortened to one line, or with wrap to two lines in a smaller size when one
// would cut it short. It returns the padded area inside the panel and the
// title's last baseline.
func drawChartPanel(img *image.RGBA, assets *shareAssetSet, pal sharePalette, panel image.Rectangle, title string, wrap bool) (inner image.Rectangle, titleBase int) {
	fillRect(img, panel, pal.exploreBg)
	const pad = 24
	inner = image.Rect(panel.Min.X+pad, panel.Min.Y+pad, panel.Max.X-pad, panel.Max.Y-pad)

	sizes := []float64{24, 22, 20}
	face, lines, size := fitText(assets.bold, upperFirst(title), sizes, inner.Dx(), 1)
	if wrap && strings.HasSuffix(lines[0], "…") {
		face.Close()
		face, lines, size = fitText(assets.bold, upperFirst(title), sizes[1:], inner.Dx(), 2)
	}
	defer face.Close()
	titleBase = inner.Min.Y + int(size*0.8)
	for i, line := range lines {
		if i > 0 {
			titleBase += int(size * 1.25)
		}
		drawText(img, face, pal.altBlack, inner.Min.X, titleBase, line)
	}
	return inner, titleBase
}

// drawMoreGroups notes, centered along the bottom of inner, how many groups
// the app's chart shows beyond the ones drawn in full. It returns the bottom
// of the space left for the chart above the note.
func drawMoreGroups(img *image.RGBA, assets *shareAssetSet, pal sharePalette, inner image.Rectangle, more int) int {
	if more <= 0 {
		return inner.Max.Y
	}
	face := newFace(assets.bold, 20)
	defer face.Close()
	text := "+" + strconv.Itoa(more) + " more groups"
	w := font.MeasureString(face, text).Ceil()
	drawText(img, face, pal.altGreen, inner.Min.X+(inner.Dx()-w)/2, inner.Max.Y-2, text)
	return inner.Max.Y - 30
}

// drawShareBars draws a horizontal bar chart in a panel: what the bars
// measure on top, then one row per group with its label and bar. It is a
// teaser for the report's chart, so it shows the shape of the gaps and leaves
// the numbers to the report. Colors match the app's rate bar chart: groups in
// altGreen, All in timeYellow as the reference. A chart with pairLabels is the
// population vs. distribution card instead: each row pairs the group's share
// of the population (light) with its share of the outcome (dark), under a
// legend naming the two.
func drawShareBars(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	// The population vs. distribution card's title runs long ("Population vs.
	// distribution of total COVID-19 deaths"), so rather than cut it short it
	// wraps to a second line.
	inner, titleBase := drawChartPanel(img, assets, pal, panel, chart.label, chart.pairLabels != nil)

	rowsTop := titleBase + 18
	if chart.pairLabels != nil {
		legendFace := newFace(assets.medium, 18)
		defer legendFace.Close()
		const swatchW, itemGap, legendRowH = 20, 24, 26
		// Side by side when both fit, as the app's legend reads; otherwise
		// one per row, each shortened to the panel.
		oneRow := swatchW*2 + itemGap
		for _, label := range chart.pairLabels {
			oneRow += font.MeasureString(legendFace, label).Ceil()
		}
		mid := titleBase + 30
		x := inner.Min.X
		for i, label := range chart.pairLabels {
			if i > 0 && oneRow > inner.Dx() {
				mid += legendRowH
				x = inner.Min.X
			}
			swatch := []color.RGBA{pal.barLight, pal.barDark}[i]
			// Circles, as the app's legend draws them.
			fillCircle(img, x+7, mid, 7, swatch)
			label = truncateToWidth(legendFace, label, inner.Dx()-swatchW)
			x = drawText(img, legendFace, pal.altBlack, x+swatchW, mid+6, label) + itemGap
		}
		rowsTop = mid + 18
	}

	// A long chart shows its first rows and fades out the last one, and says
	// how many groups the full chart in the app has beyond what is legible.
	bars := chart.bars
	more := 0
	if len(bars) > shareChartFullRows+1 {
		bars = bars[:shareChartFullRows+1]
		more = len(chart.bars) - shareChartFullRows
	}

	rowsBottom := drawMoreGroups(img, assets, pal, inner, more)

	n := len(bars)
	rowH := (rowsBottom - rowsTop) / n
	maxRowH, maxBarH := 46, 26
	if n <= 4 {
		// Few groups: bigger rows so the chart still reads as one.
		maxRowH, maxBarH = 64, 36
	}
	if more > 0 {
		// A faded chart runs to the bottom of the panel, so the fade leads
		// into the note about the groups it leaves out.
		maxRowH = rowsBottom - rowsTop
	}
	rowH = min(rowH, maxRowH)
	// A short chart sits in the middle of the space rather than at its top.
	rowsTop += (rowsBottom - rowsTop - n*rowH) / 2
	labelSize := 20.0
	if rowH < 34 {
		labelSize = 18
	}
	labelFace := newFace(assets.medium, labelSize)
	defer labelFace.Close()

	// The label column fits the longest label, within limits; a longer label
	// is shortened with an ellipsis.
	longest := 0
	for _, bar := range bars {
		longest = max(longest, font.MeasureString(labelFace, bar.label).Ceil())
	}
	const minLabelW, maxLabelW = 60, 250
	labelW := min(max(longest, minLabelW), maxLabelW)
	barLeft := inner.Min.X + labelW + 12
	maxValue := 0.0
	for _, bar := range chart.bars {
		maxValue = max(maxValue, bar.value, bar.population)
	}
	barMax := inner.Max.X - barLeft
	if chart.pairLabels != nil {
		// Two bars a row, each a little thinner than a single bar.
		maxBarH = maxBarH * 3 / 2
	}
	barH := min(rowH*6/10, maxBarH)
	// barWidth is a value's length; any value above zero stays visible.
	barWidth := func(v float64) int {
		if maxValue <= 0 {
			return 3
		}
		return max(3, int(float64(barMax)*v/maxValue))
	}

	for i, bar := range bars {
		rowTop := rowsTop + i*rowH
		mid := rowTop + rowH/2
		baseline := mid + int(labelSize*0.35)

		label := truncateToWidth(labelFace, bar.label, labelW)
		lw := font.MeasureString(labelFace, label).Ceil()
		drawText(img, labelFace, pal.altBlack, barLeft-12-lw, baseline, label)

		if chart.pairLabels != nil {
			// As in the app, a share of zero or none draws no bar.
			const gap = 3
			half := (barH - gap) / 2
			if bar.population > 0 {
				fillBar(img, image.Rect(barLeft, mid-gap/2-half, barLeft+barWidth(bar.population), mid-gap/2), shareBarRadius, pal.barLight)
			}
			if bar.value > 0 {
				fillBar(img, image.Rect(barLeft, mid+gap-gap/2, barLeft+barWidth(bar.value), mid+gap-gap/2+half), shareBarRadius, pal.barDark)
			}
			continue
		}
		barColor := pal.altGreen
		if bar.isAll {
			barColor = pal.timeYellow
		}
		fillBar(img, image.Rect(barLeft, mid-barH/2, barLeft+barWidth(bar.value), mid+barH/2), shareBarRadius, barColor)
	}
	if more > 0 {
		fadeTop := rowsTop + shareChartFullRows*rowH - rowH/2
		fadeDown(img, image.Rect(panel.Min.X, fadeTop, panel.Max.X, rowsTop+n*rowH), pal.exploreBg)
	}
}

const (
	// shareLegendItems is how many groups the line chart's legend names; a
	// longer chart names shareLegendFullItems in full, fades out the next row,
	// and notes the rest.
	shareLegendItems     = 6
	shareLegendFullItems = 4
	shareLineWidth       = 4
	shareLineDot         = 6
)

// drawnShareLines is the lines the trends image draws: every line when the
// legend holds them all, else the first shareLegendItems, with how many the
// app shows beyond the ones named in full.
func drawnShareLines(lines []shareLine) (drawn []shareLine, more int) {
	if len(lines) <= shareLegendItems {
		return lines, 0
	}
	return lines[:shareLegendItems], len(lines) - shareLegendFullItems
}

// drawableTrends reports whether the lines the image draws show a trend: at
// least minGroups groups besides All, across at least two time periods.
func drawableTrends(lines []shareLine, minGroups int) bool {
	drawn, _ := drawnShareLines(lines)
	groups, times := 0, map[float64]bool{}
	for _, line := range drawn {
		if !line.isAll {
			groups++
		}
		for _, p := range line.points {
			times[p.x] = true
		}
	}
	return groups >= minGroups && len(times) >= 2
}

// drawShareTrends draws a line chart card's teaser: one line per
// group in the app's trends chart colors, with no axes or values, and a
// legend naming each line. All is drawn last so the reference line sits on
// top. A chart with more groups than the legend holds draws the first ones,
// fades out the legend's last row, and notes how many more the app shows.
func drawShareTrends(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	inner, titleBase := drawChartPanel(img, assets, pal, panel, chart.label, true)

	// Colors come from every line, since an unmapped group's color depends on
	// the others, even those the image leaves out or the link didn't select.
	everyLine := chart.lines
	if chart.allLines != nil {
		everyLine = chart.allLines
	}
	colorOf := map[string]color.RGBA{}
	for i, c := range pal.lineColors(everyLine) {
		colorOf[everyLine[i].colorKey] = c
	}
	lines, more := drawnShareLines(chart.lines)

	// Legend: two columns under the plot. A long one fades out its last row
	// into a note of how many groups the app shows beyond it, as the bar
	// chart does.
	labelFace := newFace(assets.medium, 20)
	defer labelFace.Close()
	legendRowH := 30
	legendRows := (len(lines) + 1) / 2
	legendBottom := drawMoreGroups(img, assets, pal, inner, more)
	legendTop := legendBottom - legendRows*legendRowH
	colW := inner.Dx() / 2
	swatchW := 22
	for i, line := range lines {
		x := inner.Min.X + (i%2)*colW
		mid := legendTop + (i/2)*legendRowH + legendRowH/2
		fillRect(img, image.Rect(x, mid-2, x+swatchW, mid+2), colorOf[line.colorKey])
		label := truncateToWidth(labelFace, line.label, colW-swatchW-20)
		drawText(img, labelFace, pal.altBlack, x+swatchW+8, mid+7, label)
	}
	if more > 0 {
		fadeTop := legendTop + shareLegendFullItems/2*legendRowH
		fadeDown(img, image.Rect(panel.Min.X, fadeTop, panel.Max.X, legendBottom), pal.exploreBg)
	}

	// Plot: the time span across, and the app's y range (from zero, or just
	// under the lowest value when that is well above zero).
	plot := image.Rect(inner.Min.X+shareLineDot, titleBase+24, inner.Max.X-shareLineDot, legendTop-20)
	minX, maxX := math.Inf(1), math.Inf(-1)
	minY, maxY := math.Inf(1), math.Inf(-1)
	for _, line := range lines {
		for _, p := range line.points {
			minX, maxX = min(minX, p.x), max(maxX, p.x)
			minY, maxY = min(minY, p.y), max(maxY, p.y)
		}
	}
	yMin := min(minY, 0)
	if minY > shareTrendsBaselineThreshold {
		yMin = minY - shareTrendsBaselineBuffer
	}
	if maxX == minX {
		return
	}
	if maxY == yMin {
		// Every value is the same (often all zero): flat lines along the bottom.
		maxY = yMin + 1
	}
	at := func(p sharePoint) [2]float32 {
		x := float64(plot.Min.X) + (p.x-minX)/(maxX-minX)*float64(plot.Dx())
		y := float64(plot.Max.Y) - (p.y-yMin)/(maxY-yMin)*float64(plot.Dy())
		return [2]float32{float32(x), float32(y)}
	}
	if chart.zeroLine && yMin <= 0 && maxY >= 0 {
		y := int(at(sharePoint{minX, 0})[1])
		fillRect(img, image.Rect(inner.Min.X, y-1, inner.Max.X, y+1), pal.altGray)
	}

	ordered := make([]int, 0, len(lines))
	for i, line := range lines {
		if !line.isAll {
			ordered = append(ordered, i)
		}
	}
	for i, line := range lines {
		if line.isAll {
			ordered = append(ordered, i)
		}
	}
	for _, idx := range ordered {
		line := lines[idx]
		z := vector.NewRasterizer(panel.Dx(), panel.Dy())
		offset := [2]float32{float32(panel.Min.X), float32(panel.Min.Y)}
		var run [][2]float32
		flush := func() {
			strokePolyline(z, run, shareLineWidth, offset)
			run = run[:0]
		}
		for i, p := range line.points {
			// A gap in the series breaks the line, as in the app.
			if i > 0 && p.x-line.points[i-1].x > chart.maxGap+1e-9 {
				flush()
			}
			run = append(run, at(p))
		}
		flush()
		end := at(line.points[len(line.points)-1])
		addPolygon(z, circle(end, shareLineDot), offset)
		z.Draw(img, panel, &image.Uniform{colorOf[line.colorKey]}, image.Point{})
	}
}

// The trends chart's y range starts just under the lowest value when that
// value is well above zero (BASELINE_THRESHOLD_Y_AXIS_ZERO in the app).
const (
	shareTrendsBaselineThreshold = 5
	shareTrendsBaselineBuffer    = 2
)

// strokePolyline adds a round-jointed line through pts to z. Every shape is
// added with the same winding, so overlaps fill rather than cancel.
func strokePolyline(z *vector.Rasterizer, pts [][2]float32, width float32, offset [2]float32) {
	r := width / 2
	for i, p := range pts {
		addPolygon(z, circle(p, r), offset)
		if i == 0 {
			continue
		}
		q := pts[i-1]
		dx, dy := p[0]-q[0], p[1]-q[1]
		length := float32(math.Hypot(float64(dx), float64(dy)))
		if length == 0 {
			continue
		}
		nx, ny := -dy/length*r, dx/length*r
		addPolygon(z, [][2]float32{
			{q[0] + nx, q[1] + ny}, {p[0] + nx, p[1] + ny},
			{p[0] - nx, p[1] - ny}, {q[0] - nx, q[1] - ny},
		}, offset)
	}
}

func circle(c [2]float32, r float32) [][2]float32 {
	const sides = 24
	pts := make([][2]float32, sides)
	for i := range pts {
		a := 2 * math.Pi * float64(i) / sides
		pts[i] = [2]float32{c[0] + r*float32(math.Cos(a)), c[1] + r*float32(math.Sin(a))}
	}
	return pts
}

// addPolygon adds pts to z, relative to offset, always clockwise on screen.
func addPolygon(z *vector.Rasterizer, pts [][2]float32, offset [2]float32) {
	area := float32(0)
	for i, p := range pts {
		q := pts[(i+1)%len(pts)]
		area += p[0]*q[1] - q[0]*p[1]
	}
	at := func(i int) (float32, float32) {
		if area < 0 {
			i = len(pts) - 1 - i
		}
		return pts[i][0] - offset[0], pts[i][1] - offset[1]
	}
	z.MoveTo(at(0))
	for i := 1; i < len(pts); i++ {
		z.LineTo(at(i))
	}
	z.ClosePath()
}

var shareImageCache = newByteCache(32*1024*1024, shareImageMaxAge)

// shareImageKey is the cache key for a report's image: its canonical params,
// with a group selection only as far as the chart drew one, so selections
// naming no group share the default's entry. A report with a chart adds its
// dataset's generation, so a DAG rewrite redraws it.
func shareImageKey(report shareReport, chart *shareChartData, gen int64) string {
	params := maps.Clone(report.params)
	if report.groupsParam != "" {
		params.Del(report.groupsParam)
		if chart != nil && chart.selection != "" {
			params.Set(report.groupsParam, chart.selection)
		}
	}
	for i, col := range report.compare {
		params.Del(col.groupsParam)
		if chart != nil && chart.compareSelections[i] != "" {
			params.Set(col.groupsParam, chart.compareSelections[i])
		}
	}
	key := params.Encode()
	if report.chart != nil || report.compare != nil {
		key += "|gen=" + strconv.FormatInt(gen, 10)
	}
	return key
}

// shareChartTimeout bounds the dataset read behind a card. A crawler that waits
// longer than this would rather have the headline card than nothing.
const shareChartTimeout = 8 * time.Second

// shareImageHandler serves the card for the report the query describes. A
// query that names no report it can describe redirects to the site's default
// share image, so a card never breaks.
func shareImageHandler(staticDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		site, err := loadShareSite(staticDir)
		var report shareReport
		ok := false
		if err == nil {
			report, ok = site.meta.describeReport(r.URL.Query())
		}
		if !ok {
			fallback := "/img/graphics/het-share.png"
			if err == nil && site.defaults.image != "" {
				fallback = site.defaults.image
			}
			http.Redirect(w, r, fallback, http.StatusFound)
			return
		}

		var chart *shareChartData
		cacheable := true
		var gen int64
		if report.chart != nil || report.compare != nil {
			ctx, cancel := context.WithTimeout(r.Context(), shareChartTimeout)
			chart, gen, err = loadShareChart(ctx, report, site.meta)
			cancel()
			if err != nil {
				// Serve the headline card now, and try the chart again on the
				// next request rather than caching its absence.
				log.Printf("share image: chart data unavailable for %q: %v", report.params.Encode(), err)
				cacheable = false
			}
		}
		key := shareImageKey(report, chart, gen)

		data, hit := shareImageCache.get(key)
		if !hit {
			data, err = renderShareImage(report, chart, site.meta.palette)
			if err != nil {
				log.Printf("share image: render failed for %q: %v", key, err)
				http.Error(w, "share image unavailable", http.StatusInternalServerError)
				return
			}
			if cacheable {
				shareImageCache.set(key, data, 0)
			}
		}
		w.Header().Set("Content-Type", "image/png")
		if cacheable {
			w.Header().Set("Cache-Control", "public, max-age=86400")
		} else {
			// The chart's data could not be read. Don't let a CDN or crawler
			// keep this headline-only card once the data is back.
			w.Header().Set("Cache-Control", "no-store")
		}
		w.Write(data)
	}
}
