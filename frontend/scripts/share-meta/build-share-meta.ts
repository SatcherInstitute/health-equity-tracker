// Writes build/share-meta.json: the display names the Go server needs to fill in
// a report link's preview card (title, description and share image) without a
// browser. The server reads the URL params a link carries (mls, dt1, dt2, demo)
// and looks each one up here, so the wording on a card always matches the
// report's own browser title. Runs after `vite build`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { METRIC_CONFIG } from '../../src/data/config/MetricConfig'
import { DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE } from '../../src/data/query/Breakdowns'
import { Fips } from '../../src/data/utils/Fips'
import { FIPS_MAP } from '../../src/data/utils/FipsData'
import { DROPDOWN_TOPIC_MAP } from '../../src/utils/MadLibs'

const here = dirname(fileURLToPath(import.meta.url))
const outPath = resolve(here, '../../build/share-meta.json')

const topics: Record<
  string,
  { name: string; defaultDataType: string; defaultDemographic: string }
> = {}
const dataTypes: Record<string, { name: string; topic: string }> = {}

for (const [topicId, configs] of Object.entries(METRIC_CONFIG)) {
  if (!configs?.length) continue
  topics[topicId] = {
    name: DROPDOWN_TOPIC_MAP[topicId as keyof typeof DROPDOWN_TOPIC_MAP] ?? '',
    defaultDataType: configs[0].dataTypeId,
    // Mirrors the defaultDemo choice in Report.tsx and CompareReport.tsx.
    defaultDemographic:
      topicId === 'hiv_black_women' ? 'age' : 'race_and_ethnicity',
  }
  for (const config of configs) {
    dataTypes[config.dataTypeId] = {
      name: config.fullDisplayName,
      topic: topicId,
    }
  }
}

const places: Record<string, string> = {}
for (const code of Object.keys(FIPS_MAP)) {
  places[code] = new Fips(code).getFullDisplayName()
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(
  outPath,
  JSON.stringify({
    topics,
    dataTypes,
    places,
    demographics: DEMOGRAPHIC_DISPLAY_TYPES_LOWER_CASE,
  }),
)
console.log(
  `share-meta: ${Object.keys(topics).length} topics, ${Object.keys(dataTypes).length} data types, ${Object.keys(places).length} places -> ${outPath}`,
)
