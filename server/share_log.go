package main

import (
	"encoding/json"
	"io"
	"os"
	"time"
)

// Outcomes of one /share-image.png request. Every request logs exactly one,
// so the share of links that preview without their chart is a ratio over
// them (server/AGENTS.md, "Link previews").
const (
	shareImageChart    = "chart"    // drew the card's chart
	shareImageHeadline = "headline" // the report has no chart to draw: headline card by design
	shareImageFallback = "fallback" // the chart's data couldn't be read in time: headline card, not cached
	shareImageRedirect = "redirect" // the query names no report: the site's default image
	shareImageError    = "error"    // the image failed to render
)

// shareImageEvent is the log line's payload, under "shareImage".
type shareImageEvent struct {
	Outcome    string `json:"outcome"`
	Card       string `json:"card,omitempty"`
	Kind       string `json:"kind,omitempty"`
	Cached     bool   `json:"cached"`
	Error      string `json:"error,omitempty"`
	DurationMs int64  `json:"durationMs"`
}

var shareLogOut io.Writer = os.Stdout

func logShareImage(ev *shareImageEvent, start time.Time) {
	ev.DurationMs = time.Since(start).Milliseconds()
	severity := "INFO"
	switch ev.Outcome {
	case shareImageFallback:
		severity = "WARNING"
	case shareImageError:
		severity = "ERROR"
	}
	line, err := json.Marshal(map[string]any{
		"severity":   severity,
		"message":    "share image " + ev.Outcome,
		"shareImage": ev,
	})
	if err != nil {
		return
	}
	// One Write, so concurrent requests cannot interleave within a line.
	shareLogOut.Write(append(line, '\n'))
}

// shareChartKind names what an image draws, or "headline" for none.
func shareChartKind(chart *shareChartData) string {
	switch {
	case chart == nil:
		return "headline"
	case chart.compare != nil:
		return "compare"
	case chart.regions != nil:
		return "map"
	case chart.lines != nil:
		return "lines"
	case chart.pairLabels != nil:
		return "paired_bars"
	default:
		return "bars"
	}
}
