package main

import (
	"bytes"
	"embed"
	"image"
	"image/color"
	"image/png"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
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

// Brand colors from frontend/tokens/colors.tokens.json.
var (
	colorAltGreen   = color.RGBA{0x0b, 0x52, 0x40, 0xff}
	colorDarkGreen  = color.RGBA{0x08, 0x3f, 0x31, 0xff}
	colorAltBlack   = color.RGBA{0x38, 0x38, 0x38, 0xff}
	colorAltWhite   = color.RGBA{0xfe, 0xfe, 0xfe, 0xff}
	colorFooter     = color.RGBA{0xed, 0xf3, 0xf0, 0xff}
	colorGroupGreen = color.RGBA{0x7d, 0xb6, 0x40, 0xff}
	colorTimePastel = color.RGBA{0x54, 0x7d, 0x6b, 0xff}
)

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

func renderShareImage(report shareReport) ([]byte, error) {
	assets, err := loadShareAssets()
	if err != nil {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, shareImageWidth, shareImageHeight))
	fillRect(img, img.Bounds(), colorAltWhite)

	// Brand stripe across the top.
	fillRect(img, image.Rect(0, 0, shareImageWidth, 14), colorAltGreen)
	fillRect(img, image.Rect(0, 14, shareImageWidth, 20), colorGroupGreen)

	// Header: logo and wordmark.
	logoSize := 64
	logoW := drawScaled(img, assets.hetLogo, shareMarginX, 58, logoSize)
	wordmark := newFace(assets.medium, 34)
	defer wordmark.Close()
	drawText(img, wordmark, colorAltGreen, shareMarginX+logoW+20, 58+logoSize/2+12, "Health Equity Tracker")

	textWidth := shareImageWidth - 2*shareMarginX
	footerTop := 510

	// Headline, then the subhead directly beneath it, vertically centered in
	// the space between the header and the footer.
	headFace, headLines, headSize := fitText(assets.bold, report.headline, []float64{80, 72, 64, 56, 50}, textWidth, 2)
	defer headFace.Close()
	subFace, subLines, subSize := fitText(assets.medium, report.subhead, []float64{44, 40, 36, 32}, textWidth, 2)
	defer subFace.Close()

	headLead := int(headSize * 1.1)
	subLead := int(subSize * 1.25)
	gap := 22
	blockHeight := len(headLines)*headLead + gap + len(subLines)*subLead
	top := 150 + (footerTop-150-blockHeight)/2

	y := top
	for _, line := range headLines {
		y += headLead
		drawText(img, headFace, colorDarkGreen, shareMarginX, y-int(headSize*0.22), line)
	}
	y += gap
	for _, line := range subLines {
		y += subLead
		drawText(img, subFace, colorAltBlack, shareMarginX, y-int(subSize*0.3), line)
	}

	// Footer: domain on the left, partner mark on the right.
	fillRect(img, image.Rect(0, footerTop, shareImageWidth, shareImageHeight), colorFooter)
	domain := newFace(assets.medium, 30)
	defer domain.Close()
	footerMid := footerTop + (shareImageHeight-footerTop)/2
	drawText(img, domain, colorTimePastel, shareMarginX, footerMid+11, "healthequitytracker.org")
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

var shareImageCache = newByteCache(32*1024*1024, shareImageMaxAge)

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

		key := report.params.Encode()
		data, hit := shareImageCache.get(key)
		if !hit {
			data, err = renderShareImage(report)
			if err != nil {
				log.Printf("share image: render failed for %q: %v", key, err)
				http.Error(w, "share image unavailable", http.StatusInternalServerError)
				return
			}
			shareImageCache.set(key, data, 0)
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		w.Write(data)
	}
}
