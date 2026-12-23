import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MetricId } from '../config/MetricConfigTypes'
import {
  formatTimePeriodRange,
  getDatasetName,
  getDatasetYears,
  getDataYears,
  getOwnTopics,
  type TopicTimePeriods,
  toSourceManifest,
} from './SourceManifest'

const TOPICS = {
  hiv_prep: { min: '2017', max: '2021' },
  hiv_deaths: { min: '2008', max: '2022' },
}

describe('getDataYears', () => {
  it('gives the years of the topic a metric belongs to', () => {
    expect(getDataYears(TOPICS, ['hiv_prep_coverage'] as MetricId[])).toEqual({
      min: '2017',
      max: '2021',
    })
  })
  it('spans every requested metric’s topic', () => {
    expect(
      getDataYears(TOPICS, [
        'hiv_prep_coverage',
        'hiv_deaths_per_100k',
      ] as MetricId[]),
    ).toEqual({ min: '2008', max: '2022' })
  })
  it('is undefined when no metric belongs to a topic', () => {
    expect(
      getDataYears(TOPICS, ['chr_population_pct'] as MetricId[]),
    ).toBeUndefined()
  })
  it('is undefined without topics', () => {
    expect(
      getDataYears(undefined, ['hiv_prep_coverage'] as MetricId[]),
    ).toBeUndefined()
  })
  it('is undefined when topics mix years and year-months', () => {
    expect(
      getDataYears(
        {
          covid_cases: { min: '2020-01', max: '2024-05' },
          covid_population: { min: '2022', max: '2022' },
        },
        ['covid_cases_per_100k', 'covid_population_pct'] as MetricId[],
      ),
    ).toBeUndefined()
  })
})

describe('toSourceManifest', () => {
  it('keys each row’s topics by dataset id', () => {
    expect(
      toSourceManifest([
        { id: 'cdc_hiv_data-alls_national_current', topics: TOPICS },
      ]),
    ).toEqual({ 'cdc_hiv_data-alls_national_current': TOPICS })
  })
})

describe('getDatasetName', () => {
  it('is the part before the first hyphen', () => {
    expect(
      getDatasetName(
        'cdc_hiv_data-race_and_ethnicity_national_current-with_age_adjust',
      ),
    ).toBe('cdc_hiv_data')
  })
})

describe('getDatasetYears', () => {
  it('spans every topic in the dataset', () => {
    expect(getDatasetYears(TOPICS)).toEqual({ min: '2008', max: '2022' })
  })
  it('is undefined for a dataset missing from the manifest', () => {
    expect(getDatasetYears(undefined)).toBeUndefined()
  })
})

describe('formatTimePeriodRange', () => {
  it('formats one year, a year range, and a month range', () => {
    expect(formatTimePeriodRange({ min: '2022', max: '2022' })).toBe('2022')
    expect(formatTimePeriodRange({ min: '2017', max: '2022' })).toBe(
      '2017-2022',
    )
    expect(formatTimePeriodRange({ min: '2020-01', max: '2024-05' })).toBe(
      'January 2020 - May 2024',
    )
  })
})

describe('getOwnTopics', () => {
  const manifest = {
    'geo_context-alls_county_current': {
      population: { min: '2024', max: '2024' },
      svi: { min: '2022', max: '2022' },
    },
    'cdc_hiv_data-age_national_current': TOPICS,
  }
  it('leaves out topics a dataset carries from another source', () => {
    expect(getOwnTopics(manifest, 'geo_context-alls_county_current')).toEqual({
      svi: { min: '2022', max: '2022' },
    })
  })
  it('keeps every topic otherwise', () => {
    expect(getOwnTopics(manifest, 'cdc_hiv_data-age_national_current')).toBe(
      TOPICS,
    )
  })
})

// The cases live in server/testdata/data_years_parity.json, which the Go link
// description's dataYearsLabel also reads, so both name the same years.
describe('data years match the link description', () => {
  const parity = JSON.parse(
    // Vitest runs from frontend/.
    readFileSync(resolve('../server/testdata/data_years_parity.json'), 'utf8'),
  ) as {
    cases: Array<{
      name: string
      dataset: string
      topics: TopicTimePeriods
      metric: string
      label: string
    }>
  }
  for (const tc of parity.cases) {
    it(tc.name, () => {
      const range = getDataYears(
        getOwnTopics({ [tc.dataset]: tc.topics }, tc.dataset),
        [tc.metric as MetricId],
      )
      expect(range ? formatTimePeriodRange(range) : '').toBe(tc.label)
    })
  }
})
