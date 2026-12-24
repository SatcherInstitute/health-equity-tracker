package main

import (
	"bytes"
	"encoding/json"
	"html"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"
)

// Link previews (#2116). Slack, iMessage, LinkedIn and the rest read a link's
// Open Graph tags from the HTML the server returns and never run the app, so a
// client-rendered report can only describe itself through what the server puts
// in index.html. The server fills in that page's own og:url on every route, and
// on a report it also fills in the topic, place and demographic the link points
// at, with a share image drawn for that report.
//
// The tags live between two markers in index.html. What sits there in the file
// is the site-wide default card; it is what the Vite dev server and Netlify
// previews serve, and what this server falls back to on anything that is not a
// report it can describe.

const (
	shareMetaStart    = "<!-- share-meta:start -->"
	shareMetaEnd      = "<!-- share-meta:end -->"
	shareMetaFilename = "share-meta.json"
	exploreDataPath   = "/exploredata"
	shareImagePath    = "/share-image.png"
	usaFips           = "00"
	// Bump when the image design changes, so platforms that cache a card by
	// its image URL fetch the new one.
	shareImageVersion = "14"
	// The card params naming cards with share images of their own (#5465).
	shareCardTrends      = "rates-over-time"
	shareCardShares      = "population-vs-distribution"
	shareCardMap         = "rate-map"
	shareCardUnknownsMap = "unknown-demographic-map"
	shareCardInequity    = "inequities-over-time"
	// The map cards' shapes, written beside share-meta.json by the same build.
	shareGeoDirname = "share-geo"
	// Splits a list of groups in a URL param (GROUP_LIST_SEPARATOR in the app).
	groupListSeparator = "*"
	// Longer selections are ignored, so a link can't carry an arbitrary
	// amount of text into the image URL.
	maxGroupsParamLen = 500
)

// Cards whose links share another card's image: the small multiples modal
// opens from the rate map and maps every group, so its link previews the map.
var shareCardAliases = map[string]string{
	"multimap-modal": shareCardMap,
}

// The param naming the groups a link selects on a card with its own image
// (#5487): the rate map's group (MAP1_GROUP_PARAM) and the rates over time
// card's lines (RATE_GROUPS_1_PARAM) and the relative inequity over time
// card's (SHARE_GROUPS_1_PARAM). Single-place reports only, so only the first
// column's params.
var shareGroupsParams = map[string]string{
	shareCardMap:      "group1",
	shareCardTrends:   "rateGroups1",
	shareCardInequity: "shareGroups1",
}

// shareMeta is written by frontend/scripts/share-meta/build-share-meta.ts from
// the same configs the report reads its browser title from.
type shareMeta struct {
	Topics map[string]struct {
		Name               string `json:"name"`
		DefaultDataType    string `json:"defaultDataType"`
		DefaultDemographic string `json:"defaultDemographic"`
	} `json:"topics"`
	DataTypes map[string]struct {
		Name   string                    `json:"name"`
		Topic  string                    `json:"topic"`
		Charts map[string]shareChartSpec `json:"charts"`
		// The demographics a report on this data type offers, by geography
		// level, in the app's order (getAllDemographicOptions).
		Demographics map[string][]string `json:"demographics"`
	} `json:"dataTypes"`
	Places map[string]string `json:"places"`
	// Every other shareable page, by path (PAGE_META).
	Pages map[string]sharePage `json:"pages"`
	// What a national, state or territory map calls its places, e.g.
	// "counties" (getPluralChildFipsTypeDisplayName).
	ChildPlaces map[string]string `json:"childPlaces"`
	// The regions a state's rate map can zoom to, by the id the `city` param
	// names (CITY_REGIONS).
	CityRegions map[string]shareCityRegion `json:"cityRegions"`
	// How many places at each end the rate map's highest / lowest view keeps
	// (SIZE_OF_HIGHEST_LOWEST_GEOS_RATES_LIST).
	MapExtremesCount int               `json:"mapExtremesCount"`
	Demographics     map[string]string `json:"demographics"`
	GroupShortLabels map[string]string `json:"groupShortLabels"`
	// How a card names a selected group, per demographic, with
	// groupLabelPlaceholder standing for the group (getDemographicGroupLabel):
	// "Ages {group}" for age.
	GroupLabels map[string]string `json:"groupLabels"`
	// The trends chart's line color for each group, as hex.
	GroupColors map[string]string `json:"groupColors"`
	// The colors for a group GroupColors lacks, in the order the app hands them out.
	FallbackGroupColors []string `json:"fallbackGroupColors"`
	// The demographic a report opens on when no topic in it has its own.
	DefaultDemographic string            `json:"defaultDemographic"`
	Colors             map[string]string `json:"colors"`
	// The unknown demographic map's continuous scale, lowest share first, and
	// its color for a share of zero.
	UnknownsMap struct {
		Ramp []string `json:"ramp"`
		Zero string   `json:"zero"`
	} `json:"unknownsMap"`
	palette sharePalette
	geoDir  string // where the map cards' shapes are
}

// shareCityRegion is a multi-county region a state map can zoom to.
type shareCityRegion struct {
	StateFips string   `json:"stateFips"`
	Counties  []string `json:"counties"`
	Label     string   `json:"label"` // e.g. "11-county Atlanta Region"
}

// shortLabels is the short race labels the site's chart legends use.
func (m *shareMeta) shortLabels() map[string]string {
	if m == nil {
		return nil
	}
	return m.GroupShortLabels
}

// The stand-in for the group in GroupLabels (GROUP_LABEL_PLACEHOLDER in
// build-share-meta.ts).
const groupLabelPlaceholder = "{group}"

// groupLabel is how a card names a selected group, e.g. "Ages 15-24", with
// the short race label where there is one.
func (m *shareMeta) groupLabel(demo, group string) string {
	if short, ok := m.shortLabels()[group]; ok {
		group = short
	}
	template, ok := m.GroupLabels[demo]
	if !ok {
		return group
	}
	return strings.ReplaceAll(template, groupLabelPlaceholder, group)
}

// parseShareMeta reads share-meta.json from a build in dir, with the palette
// the card draws in.
func parseShareMeta(raw []byte, dir string) (*shareMeta, error) {
	var m shareMeta
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	var err error
	if m.palette, err = newSharePalette(m.Colors); err != nil {
		return nil, err
	}
	m.palette.groups = parseGroupColors(m.GroupColors)
	m.palette.fallback = parseColorList(m.FallbackGroupColors)
	m.palette.unknownsRamp = parseColorList(m.UnknownsMap.Ramp)
	m.palette.unknownsZero, _ = parseHexColor(m.UnknownsMap.Zero)
	m.geoDir = filepath.Join(dir, shareGeoDirname)
	return &m, nil
}

// The default card, read from the index.html markers so the defaults are
// written down in one place.
type shareDefaults struct {
	title, description, image, imageAlt string
}

// shareSite is everything read from the build once per static dir. The build is
// immutable for the life of the process, so there is nothing to invalidate.
type shareSite struct {
	index    []byte // index.html as built
	start    int    // byte offsets of the marker region, -1 when absent
	end      int
	defaults shareDefaults
	meta     *shareMeta // nil when the build has no share-meta.json
}

var shareSites sync.Map // staticDir -> *shareSite

func loadShareSite(staticDir string) (*shareSite, error) {
	if v, ok := shareSites.Load(staticDir); ok {
		return v.(*shareSite), nil
	}
	index, err := os.ReadFile(filepath.Join(staticDir, "index.html"))
	if err != nil {
		return nil, err
	}
	site := &shareSite{index: index, start: -1, end: -1}
	if s := bytes.Index(index, []byte(shareMetaStart)); s >= 0 {
		if e := bytes.Index(index[s:], []byte(shareMetaEnd)); e >= 0 {
			site.start = s
			site.end = s + e + len(shareMetaEnd)
			site.defaults = parseShareDefaults(string(index[site.start:site.end]))
		}
	}
	if raw, err := os.ReadFile(filepath.Join(staticDir, shareMetaFilename)); err == nil {
		if site.meta, err = parseShareMeta(raw, staticDir); err != nil {
			log.Printf("share meta: %v", err)
		}
	}
	actual, _ := shareSites.LoadOrStore(staticDir, site)
	return actual.(*shareSite), nil
}

var metaContentRe = regexp.MustCompile(`<meta\s+property="(og:[a-z:]+)"\s+content="([^"]*)"`)

func parseShareDefaults(block string) shareDefaults {
	var d shareDefaults
	for _, m := range metaContentRe.FindAllStringSubmatch(block, -1) {
		value := strings.Join(strings.Fields(html.UnescapeString(m[2])), " ")
		switch m[1] {
		case "og:title":
			d.title = value
		case "og:description":
			d.description = value
		case "og:image":
			d.image = value
		case "og:image:alt":
			d.imageAlt = value
		}
	}
	return d
}

// shareReport is what a report link resolves to. Every field is a display
// string from share-meta.json, never text taken from the URL.
type shareReport struct {
	headline string // "Diabetes" or "HIV prevalence and PrEP coverage"
	subhead  string // "by race/ethnicity in Georgia"
	// The canonical params the report resolved to, which the image URL carries
	// so equivalent links share one cached image.
	params url.Values
	// What the image's chart reads. A compare report has two places or two
	// topics and no single breakdown to draw, so chart is nil for those.
	chart *shareChartSpec
	// The card the link points to, when it has a share image of its own;
	// empty for the rate bar chart.
	card string
	// The groups the link selects on that card, as URL codes, and the param
	// they came in. Only matched against the dataset's own group names, never
	// drawn.
	groupsParam string
	groups      []string
	// The rate map's views: the region it zooms to, by its `city` id, and the
	// highest / lowest view.
	cityRegion string
	extremes   bool
	// A compare report's two columns, when both have a chart to read.
	compare   []shareCompareColumn
	placeCode string
	demo      string
	demoName  string
}

func (r shareReport) title() string { return r.headline + " " + r.subhead }

// parseMls mirrors parseMls in frontend/src/utils/urlutils.tsx:
// "1.diabetes-3.13" -> {1: "diabetes", 3: "13"}.
func parseMls(mls string) map[int]string {
	out := map[int]string{}
	for _, part := range strings.Split(mls, "-") {
		k, v, ok := strings.Cut(part, ".")
		if !ok {
			continue
		}
		if i, err := strconv.Atoi(k); err == nil {
			out[i] = v
		}
	}
	return out
}

// describeReport resolves a report's URL params the way the app does: an
// unknown place falls back to the mode's default, a data type that does not
// belong to its topic falls back to the topic's first one, and an unknown
// demographic falls back to the topic's default. An unknown topic has no report
// to describe, so the caller serves the default card.
func (m *shareMeta) describeReport(q url.Values) (shareReport, bool) {
	if m == nil {
		return shareReport{}, false
	}
	selections := parseMls(q.Get("mls"))
	mode := q.Get("mlp")

	var topicSlots []int
	var placeSlots []int
	var placeDefaults []string
	switch mode {
	case "comparegeos":
		topicSlots, placeSlots, placeDefaults = []int{1}, []int{3, 5}, []string{"13", usaFips}
	case "comparevars":
		topicSlots, placeSlots, placeDefaults = []int{1, 3}, []int{5}, []string{usaFips}
	default:
		mode = "disparity"
		topicSlots, placeSlots, placeDefaults = []int{1}, []int{3}, []string{usaFips}
	}

	canonical := map[int]string{}
	var topics []string
	for _, slot := range topicSlots {
		topic := selections[slot]
		if _, ok := m.Topics[topic]; !ok {
			return shareReport{}, false
		}
		topics = append(topics, topic)
		canonical[slot] = topic
	}

	var places, placeCodes []string
	for i, slot := range placeSlots {
		code := selections[slot]
		if _, ok := m.Places[code]; !ok {
			code = placeDefaults[i]
		}
		canonical[slot] = code
		placeCodes = append(placeCodes, code)
		places = append(places, m.placeName(code))
	}

	params := url.Values{}
	dtParams := []string{"dt1", "dt2"}
	var dataTypes, dataTypeIDs []string
	for i, topic := range topics {
		dt := q.Get(dtParams[i])
		if info, ok := m.DataTypes[dt]; !ok || info.Topic != topic {
			dt = m.Topics[topic].DefaultDataType
		}
		params.Set(dtParams[i], dt)
		dataTypeIDs = append(dataTypeIDs, dt)
		dataTypes = append(dataTypes, m.DataTypes[dt].Name)
	}

	demo := q.Get("demo")
	demoName, ok := m.Demographics[demo]
	if !ok || demo == "fips" {
		// getDefaultDemographic: a topic with its own default wins.
		demo = m.DefaultDemographic
		for _, topic := range topics {
			if d := m.Topics[topic].DefaultDemographic; d != m.DefaultDemographic {
				demo = d
			}
		}
		demoName = m.Demographics[demo]
	}
	// A demographic the report doesn't offer switches to the first one it
	// does, as the report itself does once it loads.
	if enabled := m.enabledDemographics(dataTypeIDs, placeCodes); len(enabled) > 0 && !slices.Contains(enabled, demo) {
		demo = enabled[0]
		demoName = m.Demographics[demo]
	}
	params.Set("demo", demo)

	var mlsParts []string
	for _, slot := range []int{1, 3, 5} {
		if v, ok := canonical[slot]; ok {
			mlsParts = append(mlsParts, strconv.Itoa(slot)+"."+v)
		}
	}
	params.Set("mls", strings.Join(mlsParts, "-"))
	if mode != "disparity" {
		params.Set("mlp", mode)
	}

	// Same shape as the browser title in Report.tsx and CompareReport.tsx.
	headline := upperFirst(dataTypes[0])
	if len(dataTypes) > 1 && dataTypes[1] != dataTypes[0] {
		headline += " and " + dataTypes[1]
	}
	subhead := "by " + demoName + " in " + places[0]
	if len(places) > 1 && places[1] != places[0] {
		subhead += " and " + places[1]
	}
	report := shareReport{headline: headline, subhead: subhead, params: params, demo: demo, demoName: demoName}
	if mode != "disparity" {
		m.describeCompare(q, mode, dataTypeIDs, placeCodes, &report)
	} else {
		report.placeCode = canonical[3]
		if spec, ok := m.DataTypes[params.Get("dt1")].Charts[demo+"|"+geoLevel(report.placeCode)]; ok {
			report.chart = &spec
			// Any other card, or one with nothing to draw here, keeps the bar chart.
			card := q.Get("card")
			if alias, ok := shareCardAliases[card]; ok {
				card = alias
			}
			if spec.hasCard(card) {
				report.card = card
				params.Set("card", card)
				if name, ok := shareGroupsParams[card]; ok {
					if v := q.Get(name); v != "" && len(v) <= maxGroupsParamLen {
						report.groupsParam = name
						report.groups = strings.Split(v, groupListSeparator)
						params.Set(name, v)
					}
				}
				if card == shareCardMap {
					m.readMapViews(q, &report)
				}
			}
		}
	}
	return report, true
}

// readMapViews keeps the rate map views a link opens on: the city region when
// the state has it, and the highest / lowest view (`extremes`, MapCard's
// EXTREMES_1_PARAM_KEY).
func (m *shareMeta) readMapViews(q url.Values, report *shareReport) {
	if id := m.cityRegionFor(q, report.placeCode); id != "" {
		report.cityRegion = id
		report.params.Set("city", id)
	}
	if q.Get("extremes") == "true" {
		report.extremes = true
		report.params.Set("extremes", "true")
	}
}

// cityRegionFor is the city region a link opens on the place's map (`city`,
// or the legacy `atl=true`, as useCityRegion reads them), or empty when the
// place has no such region.
func (m *shareMeta) cityRegionFor(q url.Values, placeCode string) string {
	id := q.Get("city")
	if id == "" && q.Get("atl") == "true" {
		id = "atl"
	}
	if region, ok := m.CityRegions[id]; ok && region.StateFips == placeCode {
		return id
	}
	return ""
}

// enabledDemographics mirrors getAllDemographicOptions: one data type's
// options at the report's geography level, or, when comparing two data types,
// the first's options at the first place followed by any the second adds at
// the second place. Comparing two places on one data type uses the county's
// options when either place is a county. Empty when the build recorded none, which leaves the
// demographic as resolved.
func (m *shareMeta) enabledDemographics(dataTypeIDs, placeCodes []string) []string {
	first, last := placeCodes[0], placeCodes[len(placeCodes)-1]
	if len(dataTypeIDs) > 1 && dataTypeIDs[1] != dataTypeIDs[0] {
		enabled := slices.Clone(m.DataTypes[dataTypeIDs[0]].Demographics[geoLevel(first)])
		for _, d := range m.DataTypes[dataTypeIDs[1]].Demographics[geoLevel(last)] {
			if !slices.Contains(enabled, d) {
				enabled = append(enabled, d)
			}
		}
		return enabled
	}
	level := geoLevel(first)
	if geoLevel(last) == "county" {
		level = "county"
	}
	return m.DataTypes[dataTypeIDs[0]].Demographics[level]
}

// placeName is the place as the app writes it in a sentence
// (Fips.getSentenceDisplayName), e.g. "the United States".
func (m *shareMeta) placeName(code string) string {
	return m.Places[code]
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// requestOrigin is the scheme and host the link was fetched from. Cloud Run
// terminates TLS in front of the container and says so in X-Forwarded-Proto.
func requestOrigin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

// chartSubject is what the image's chart shows, for its alt text: the rate
// by group, or a card's own title. Neutral on the chart's form, since a card
// with nothing to draw falls back to the bar chart after these tags are
// written.
func (r shareReport) chartSubject() string {
	// Lowercases a leading word to run on from "a chart of", but not an
	// acronym like HIV or COVID-19.
	lowerFirst := func(s string) string {
		if len(s) > 1 && unicode.IsUpper(rune(s[1])) {
			return s
		}
		return strings.ToLower(s[:1]) + s[1:]
	}
	switch {
	case r.compare != nil:
		if r.compare[0].dataType == r.compare[1].dataType {
			return lowerFirst(r.compare[0].spec.Map.Title) + " in each place"
		}
		return lowerFirst(r.compare[0].name) + " and " + lowerFirst(r.compare[1].name)
	case r.card == shareCardShares && r.chart.Shares.Title != "":
		return lowerFirst(r.chart.Shares.Title) + " by group"
	case r.card == shareCardMap && r.chart.Map.Title != "":
		return lowerFirst(r.chart.Map.Title)
	case r.card == shareCardUnknownsMap && r.chart.UnknownsMap.Title != "":
		return lowerFirst(r.chart.UnknownsMap.Title)
	case r.card == shareCardInequity && r.chart.Inequity.Title != "":
		return lowerFirst(r.chart.Inequity.Title) + " by group"
	}
	return r.chart.Label + " by group"
}

func (s *shareSite) renderTags(r *http.Request) string {
	origin := requestOrigin(r)
	title := s.defaults.title
	description := s.defaults.description
	image := s.defaults.image
	imageAlt := s.defaults.imageAlt
	imageSized := false

	if r.URL.Path == exploreDataPath {
		if report, ok := s.meta.describeReport(r.URL.Query()); ok {
			title = report.title()
			description = report.title() + ". "
			if credit := report.dataCredit(); credit != "" {
				description += credit + " "
			}
			description += shareReportDescription
			q := report.params
			q.Set("v", shareImageVersion)
			image = origin + shareImagePath + "?" + q.Encode()
			imageAlt = "Health Equity Tracker: " + report.title()
			if report.chart != nil || report.compare != nil {
				imageAlt += ", with a chart of " + report.chartSubject()
			}
			imageSized = true
		}
	} else if path, pg, ok := s.meta.page(r.URL.Path); ok {
		title = pg.Title
		description = pg.Description
		image = origin + shareImagePath + "?" + url.Values{"page": {path}, "v": {shareImageVersion}}.Encode()
		imageAlt = "Health Equity Tracker: " + pg.Title
		imageSized = true
	}

	pageURL := origin + r.URL.EscapedPath()
	if r.URL.RawQuery != "" {
		pageURL += "?" + r.URL.RawQuery
	}

	var b strings.Builder
	b.WriteString(shareMetaStart + "\n")
	tag := func(attr, key, value string) {
		b.WriteString(`  <meta ` + attr + `="` + key + `" content="` + html.EscapeString(value) + `" />` + "\n")
	}
	tag("property", "og:title", title)
	tag("property", "og:description", description)
	tag("property", "og:image", image)
	if imageSized {
		tag("property", "og:image:type", "image/png")
		tag("property", "og:image:width", strconv.Itoa(shareImageWidth))
		tag("property", "og:image:height", strconv.Itoa(shareImageHeight))
	}
	tag("property", "og:image:alt", imageAlt)
	tag("property", "og:url", pageURL)
	tag("property", "og:site_name", "Health Equity Tracker")
	tag("property", "og:type", "website")
	tag("name", "twitter:card", "summary_large_image")
	tag("name", "twitter:creator", "@SatcherHealth")
	b.WriteString("  " + shareMetaEnd)
	return b.String()
}

// The description's closing line, after the report's title and data credit.
const shareReportDescription = "Free, open data from the Health Equity Tracker."

// serveIndex writes index.html with this request's share tags filled in. A
// build whose index.html has no markers is served as built.
func serveIndex(w http.ResponseWriter, r *http.Request, staticDir string) {
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	site, err := loadShareSite(staticDir)
	if err != nil {
		http.Error(w, "index.html not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if site.start < 0 {
		w.Write(site.index)
		return
	}
	var out bytes.Buffer
	out.Grow(len(site.index) + 2048)
	out.Write(site.index[:site.start])
	out.WriteString(site.renderTags(r))
	out.Write(site.index[site.end:])
	w.Write(out.Bytes())
}
