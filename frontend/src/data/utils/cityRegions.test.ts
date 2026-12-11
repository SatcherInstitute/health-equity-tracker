import { describe, expect, it } from 'vitest'
import { createFeatures } from '../../charts/choroplethMap/mapHelpers'
import {
  CITY_REGIONS,
  type CityRegion,
  getCityRegionsForState,
  sumRegionPopulation,
} from './cityRegions'

const region: CityRegion = {
  id: 'test',
  name: 'test',
  stateFips: '99',
  countyFips: ['99001', '99003'],
}

describe('sumRegionPopulation', () => {
  it('sums the region counties and ignores counties outside it', () => {
    const rows = [
      { fips: '99001', population: 100 },
      { fips: '99003', population: 250 },
      { fips: '99005', population: 9999 },
    ]
    expect(sumRegionPopulation(rows, region, 'population')).toBe(350)
  })

  it('returns null when any region county lacks a value', () => {
    const rows = [
      { fips: '99001', population: 100 },
      { fips: '99003', population: null },
    ]
    expect(sumRegionPopulation(rows, region, 'population')).toBeNull()
    expect(
      sumRegionPopulation(
        [{ fips: '99001', population: 100 }],
        region,
        'population',
      ),
    ).toBeNull()
  })

  it('returns null when the column is not published at all', () => {
    const rows = [
      { fips: '99001', gun_violence_homicide_per_100k: 5 },
      { fips: '99003', gun_violence_homicide_per_100k: 7 },
    ]
    expect(
      sumRegionPopulation(rows, region, 'fatal_population_estimated_total'),
    ).toBeNull()
  })
})

describe('CITY_REGIONS', () => {
  it('finds a region only by its exact state code', () => {
    expect(getCityRegionsForState('13').map((r) => r.id)).toEqual(['atl'])
    expect(getCityRegionsForState('13121')).toEqual([])
    expect(getCityRegionsForState('48')).toEqual([])
  })

  it('gives every region a unique id', () => {
    const ids = CITY_REGIONS.map((r) => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('lists only counties inside each region state, without duplicates', () => {
    for (const { stateFips, countyFips } of CITY_REGIONS) {
      expect(new Set(countyFips).size).toBe(countyFips.length)
      for (const fips of countyFips) {
        expect(fips).toMatch(new RegExp(`^${stateFips}\\d{3}$`))
      }
    }
  })
})

describe('CITY_REGIONS on the map', () => {
  // A mistyped FIPS would drop that county from the map and leave the region
  // population permanently unavailable, so check every code against the
  // county shapes the map actually draws.
  it.each(CITY_REGIONS.map((r) => [r.id, r] as const))(
    '%s draws exactly its listed counties',
    async (_id, { stateFips, countyFips }) => {
      const { default: topology } = await import(
        `../../assets/geo/geographies_counties-${stateFips}.json`
      )
      const features = await createFeatures(
        true,
        stateFips,
        topology,
        countyFips,
      )
      expect(features.features.map((f) => String(f.id)).sort()).toEqual(
        [...countyFips].sort(),
      )
    },
  )
})
