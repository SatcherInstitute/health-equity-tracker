import type { HetRow } from './DatasetTypes'

// A multi-county city region the state map can zoom to. Adding a city is one
// entry here; the map card offers the toggle on any state with a region.
export interface CityRegion {
  name: string
  stateFips: string
  countyFips: readonly string[]
}

export const CITY_REGIONS: readonly CityRegion[] = [
  {
    // The Atlanta Regional Commission's 11 counties, matching the VPC project.
    // ARC calls this the Atlanta Region; "metro Atlanta" usually means the
    // much larger Census metro area.
    name: 'Atlanta Region',
    stateFips: '13',
    countyFips: [
      '13057', // Cherokee
      '13063', // Clayton
      '13067', // Cobb
      '13089', // DeKalb
      '13097', // Douglas
      '13113', // Fayette
      '13117', // Forsyth
      '13121', // Fulton
      '13135', // Gwinnett
      '13151', // Henry
      '13247', // Rockdale
    ],
  },
]

// e.g. "11-county Atlanta Region", for titles and the map toggle
export function getCityRegionLabel(region: CityRegion): string {
  return `${region.countyFips.length}-county ${region.name}`
}

export function getCityRegionForState(
  fipsCode: string,
): CityRegion | undefined {
  return CITY_REGIONS.find((region) => region.stateFips === fipsCode)
}

// Sums one value per region county. A partial sum would undercount and read as
// a real total, so any county without a number makes the whole total null.
export function sumRegionPopulation(
  rows: HetRow[],
  region: CityRegion,
  metricId: string,
): number | null {
  const valueByFips = new Map(rows.map((row) => [row.fips, row[metricId]]))
  let total = 0
  for (const fips of region.countyFips) {
    const value = valueByFips.get(fips)
    if (typeof value !== 'number' || Number.isNaN(value)) return null
    total += value
  }
  return total
}
