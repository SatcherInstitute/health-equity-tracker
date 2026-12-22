// Writes build/share-geo/: the shapes the Go server fills to draw a map link's
// share image, already projected by the app's own map code (createFeatures,
// createProjection) so the server needs no map projection of its own.
//
//   states.json         the national map: every state, no territories
//   counties-XX.json    one state's (or territory's) map: its counties
//
// Each file is { "box": 1000, "shapes": { "<fips>": [[x, y, x, y, ...], ...] } }:
// a place's rings, closed, in whole pixels of a box the map is fitted into.
// The server scales them to the image, so the box only sets the precision.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { geoPath } from 'd3'
import type { FeatureCollection } from 'geojson'
import {
  createFeatures,
  createProjection,
  isDrawnAsShape,
} from '../../src/charts/choroplethMap/mapHelpers'
import { USA_FIPS } from '../../src/data/utils/ConstantsGeography'
import { Fips } from '../../src/data/utils/Fips'

const BOX = 1000
const COUNTIES_PREFIX = 'geographies_counties-'

function projectShapes(
  features: FeatureCollection,
  fips: Fips,
): Record<string, number[][]> {
  const drawn = {
    ...features,
    features: features.features.filter((f) =>
      isDrawnAsShape(String(f.id), fips),
    ),
  }
  const projection = createProjection(fips, BOX, BOX, drawn)
  const shapes: Record<string, number[][]> = {}
  for (const feature of drawn.features) {
    const rings: number[][] = []
    let ring: number[] = []
    // geoPath hands each ring to this context after the projection's own
    // clipping and resampling, so the shapes match the app's SVG paths.
    const context = {
      moveTo(x: number, y: number) {
        ring = [Math.round(x), Math.round(y)]
      },
      lineTo(x: number, y: number) {
        const [px, py] = [Math.round(x), Math.round(y)]
        if (px !== ring.at(-2) || py !== ring.at(-1)) ring.push(px, py)
      },
      closePath() {
        // A ring under three pixels draws nothing at this size.
        if (ring.length >= 6) rings.push(ring)
        ring = []
      },
      arc() {},
      rect() {},
    }
    geoPath(projection, context as any)(feature as any)
    if (rings.length > 0) shapes[String(feature.id)] = rings
  }
  return shapes
}

export async function writeShareGeo(geoDir: string, outDir: string) {
  mkdirSync(outDir, { recursive: true })
  const write = async (
    source: string,
    fipsCode: string,
    showCounties: boolean,
    outName: string,
  ) => {
    const topology = JSON.parse(readFileSync(resolve(geoDir, source), 'utf8'))
    const features = await createFeatures(showCounties, fipsCode, topology)
    const shapes = projectShapes(features, new Fips(fipsCode))
    writeFileSync(resolve(outDir, outName), JSON.stringify({ box: BOX, shapes }))
  }

  await write('geographies_states.json', USA_FIPS, false, 'states.json')
  const countyFiles = readdirSync(geoDir).filter((f) =>
    f.startsWith(COUNTIES_PREFIX),
  )
  for (const file of countyFiles) {
    const stateCode = file.slice(COUNTIES_PREFIX.length, -'.json'.length)
    await write(file, stateCode, true, `counties-${stateCode}.json`)
  }
  return countyFiles.length + 1
}
