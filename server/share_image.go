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
	"net/http"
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
	timePastel, altDark, timeYellow, exploreBg color.RGBA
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
		"timeYellow":      &p.timeYellow,
		"exploreBgColor":  &p.exploreBg,
	} {
		hex := strings.TrimPrefix(tokens[name], "#")
		v, err := strconv.ParseUint(hex, 16, 32)
		if len(hex) != 6 || err != nil {
			return p, fmt.Errorf("color token %s: %q is not a 6-digit hex color", name, tokens[name])
		}
		*dst = color.RGBA{uint8(v >> 16), uint8(v >> 8), uint8(v), 0xff}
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
		drawShareChart(img, assets, pal, chart, image.Rect(shareChartLeft, 44, shareImageWidth-40, footerTop-18))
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

// drawShareChart draws a horizontal bar chart in a panel: what the bars
// measure on top, one row per group with its label, bar and value, and the
// source along the bottom. Every bar carries its group label and value as
// text, so nothing is told by color alone. Colors match the app's rate bar
// chart: groups in altGreen, All in timeYellow as the reference.
const (
	// shareChartFullRows is how many bars a long chart shows in full before
	// the faded one.
	shareChartFullRows = 5
	// shareBarRadius rounds the bar ends. The app uses 4px on bars about 48px
	// tall; previews show this image at about half size, so it is a little
	// larger here to read the same.
	shareBarRadius = 6
)

func drawShareChart(img *image.RGBA, assets *shareAssetSet, pal sharePalette, chart *shareChartData, panel image.Rectangle) {
	fillRect(img, panel, pal.exploreBg)
	pad := 24
	inner := image.Rect(panel.Min.X+pad, panel.Min.Y+pad, panel.Max.X-pad, panel.Max.Y-pad)

	titleFace, titleLines, titleSize := fitText(assets.bold, upperFirst(chart.label), []float64{24, 22, 20}, inner.Dx(), 1)
	defer titleFace.Close()
	titleBase := inner.Min.Y + int(titleSize*0.8)
	drawText(img, titleFace, pal.altBlack, inner.Min.X, titleBase, titleLines[0])

	// A long chart shows its first rows and fades out the last one, and says
	// how many groups the full chart in the app has beyond what is legible.
	bars := chart.bars
	more := 0
	if len(bars) > shareChartFullRows+1 {
		bars = bars[:shareChartFullRows+1]
		more = len(chart.bars) - shareChartFullRows
	}

	rowsTop := titleBase + 18
	rowsBottom := inner.Max.Y
	if more > 0 {
		moreFace := newFace(assets.bold, 20)
		defer moreFace.Close()
		moreText := "+" + strconv.Itoa(more) + " more groups"
		moreW := font.MeasureString(moreFace, moreText).Ceil()
		drawText(img, moreFace, pal.altGreen, inner.Min.X+(inner.Dx()-moreW)/2, inner.Max.Y-2, moreText)
		rowsBottom = inner.Max.Y - 30
	}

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
	if rowH > maxRowH {
		rowH = maxRowH
	}
	// A short chart sits in the middle of the space rather than at its top.
	rowsTop += (rowsBottom - rowsTop - n*rowH) / 2
	labelSize := 20.0
	if rowH < 34 {
		labelSize = 18
	}
	labelFace := newFace(assets.medium, labelSize)
	defer labelFace.Close()
	valueFace := newFace(assets.bold, labelSize)
	defer valueFace.Close()

	// The label column fits the longest label, within limits. Labels too long
	// for the column go above their bars when there is room for that, and are
	// shortened with an ellipsis when there is not.
	longest := 0
	for _, bar := range bars {
		if w := font.MeasureString(labelFace, bar.label).Ceil(); w > longest {
			longest = w
		}
	}
	const minLabelW, maxLabelW = 60, 200
	stacked := longest > maxLabelW && n <= 6
	labelW := min(max(longest, minLabelW), maxLabelW)
	barLeft := inner.Min.X + labelW + 12
	if stacked {
		labelW = inner.Dx()
		barLeft = inner.Min.X
	}
	valueW := 0
	maxValue := 0.0
	for _, bar := range chart.bars {
		if bar.value > maxValue {
			maxValue = bar.value
		}
		if w := font.MeasureString(valueFace, chart.format(bar.value)).Ceil(); w > valueW {
			valueW = w
		}
	}
	barMax := inner.Max.X - valueW - 10 - barLeft
	barH := rowH * 6 / 10
	if stacked {
		barH = rowH - int(labelSize) - 18
	}
	if barH > maxBarH {
		barH = maxBarH
	}

	for i, bar := range bars {
		rowTop := rowsTop + i*rowH
		mid := rowTop + rowH/2
		baseline := mid + int(labelSize*0.35)

		label := truncateToWidth(labelFace, bar.label, labelW)
		lw := font.MeasureString(labelFace, label).Ceil()
		labelColor := pal.altBlack
		if stacked {
			// Label on its own line, bar beneath it.
			drawText(img, labelFace, labelColor, inner.Min.X, rowTop+int(labelSize), label)
			mid = rowTop + int(labelSize) + 8 + barH/2
			baseline = mid + int(labelSize*0.35)
		} else {
			drawText(img, labelFace, labelColor, barLeft-12-lw, baseline, label)
		}

		w := 0
		if maxValue > 0 {
			w = int(float64(barMax) * bar.value / maxValue)
		}
		if w < 3 {
			w = 3
		}
		barColor := pal.altGreen
		if bar.isAll {
			barColor = pal.timeYellow
		}
		fillBar(img, image.Rect(barLeft, mid-barH/2, barLeft+w, mid+barH/2), shareBarRadius, barColor)
		drawText(img, valueFace, pal.altBlack, barLeft+w+10, baseline, chart.format(bar.value))
	}
	if more > 0 {
		fadeTop := rowsTop + shareChartFullRows*rowH - rowH/2
		fadeDown(img, image.Rect(panel.Min.X, fadeTop, panel.Max.X, rowsTop+n*rowH), pal.exploreBg)
	}
}

var shareImageCache = newByteCache(32*1024*1024, shareImageMaxAge)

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
		key := report.params.Encode()
		if report.chart != nil {
			ctx, cancel := context.WithTimeout(r.Context(), shareChartTimeout)
			var gen int64
			chart, gen, err = loadShareChart(ctx, report, site.meta.GroupShortLabels)
			cancel()
			if err != nil {
				// Serve the headline card now, and try the chart again on the
				// next request rather than caching its absence.
				log.Printf("share image: chart data unavailable for %q: %v", key, err)
				cacheable = false
			}
			key += "|gen=" + strconv.FormatInt(gen, 10)
		}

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
