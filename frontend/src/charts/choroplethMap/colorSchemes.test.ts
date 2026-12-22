import { rgb } from 'd3'
import { describe, expect, it } from 'vitest'
import type {
  MapConfig,
  MetricConfig,
} from '../../data/config/MetricConfigTypes'
import { colors } from '../../styles/tokens/colors'
import {
  defaultHigherIsBetterMapConfig,
  defaultHigherIsWorseMapConfig,
  medicareAdherenceHigherIsBetterMapConfig,
  unknownsMapConfig,
  womenHigherIsBetterMapConfig,
} from '../mapGlobals'
import {
  createColorScale,
  getFillColor,
  getStrokeColor,
  usesAdherenceBreakpoints,
} from './colorSchemes'
import type { ColorScale, MetricData } from './types'

const mapConfig = { mid: '#mid', zero: '#zero' } as unknown as MapConfig
const colorScale = ((v: number) => `#scale${v}`) as unknown as ColorScale

const feature = (id: string) => ({ id }) as any

const build = (
  entries: Array<[string, Partial<MetricData>]>,
  isExtremesMode = false,
) => {
  const dataMap = new Map(entries as Array<[string, MetricData]>)
  return (id: string) => {
    const options = {
      d: feature(id),
      dataMap,
      colorScale,
      mapConfig,
      isExtremesMode,
      isMultiMap: true,
    }
    return {
      fill: getFillColor(options),
      stroke: getStrokeColor(options),
    }
  }
}

describe('getFillColor absence encoding', () => {
  const at = build([
    ['01', { value: 12 }],
    ['02', { value: 0 }],
    ['03', { value: undefined, isSuppressed: true }],
    ['04', { value: undefined, isSuppressed: false }],
  ])

  it('fills a suppressed geography grey', () => {
    expect(at('03').fill).toEqual(colors.altGray)
  })

  it('fills an unexplained gap white so it reads as a hole in the data', () => {
    expect(at('04').fill).toEqual(colors.altWhite)
  })

  it('treats a geography absent from the map entirely as unexplained', () => {
    expect(at('99').fill).toEqual(colors.altWhite)
  })

  it('leaves real values on the color scale', () => {
    expect(at('01').fill).toEqual('#scale12')
    expect(at('02').fill).toEqual('#zero')
  })

  it('keeps white meaning "outside the selection" in extremes mode', () => {
    const extremes = build(
      [['03', { value: undefined, isSuppressed: true }]],
      true,
    )
    expect(extremes('03').fill).toEqual(colors.altWhite)
    expect(extremes('99').fill).toEqual(colors.altWhite)
  })
})

describe('getStrokeColor', () => {
  const at = build([
    ['01', { value: 12 }],
    ['03', { value: undefined, isSuppressed: true }],
    ['04', { value: undefined, isSuppressed: false }],
  ])

  it('outlines a white geography in grey so it stays visible', () => {
    expect(at('04').stroke).toEqual(colors.altGray)
  })

  it('strokes suppressed data with dark border for grayscale distinction', () => {
    expect(at('01').stroke).toEqual(colors.altWhite)
    expect(at('03').stroke).toEqual(colors.altDark)
  })

  it('never leaves a fill and stroke both white', () => {
    for (const id of ['01', '03', '04', '99']) {
      const { fill, stroke } = at(id)
      expect(fill === colors.altWhite && stroke === colors.altWhite).toBe(false)
    }
  })
})

describe('createColorScale', () => {
  const data = [1, 2, 3, 4, 5, 6, 7, 8].map((rate) => ({ rate }))
  const scale = (mapConfig: MapConfig, isUnknown = false) =>
    createColorScale({
      data,
      metricId: 'rate' as MetricConfig['metricId'],
      mapConfig,
      isUnknown,
      isPhrmaAdherence: false,
    })

  it('draws the highest rate darkest where higher is worse', () => {
    const s = scale(defaultHigherIsWorseMapConfig)
    expect(s(1)).toBe(colors.mapLightest)
    expect(s(8)).toBe(colors.mapDarker)
  })

  it('draws the highest rate lightest where higher is better', () => {
    const s = scale(defaultHigherIsBetterMapConfig)
    expect(s(1)).toBe(colors.mapDarker)
    expect(s(8)).toBe(colors.mapLightest)
  })

  it('draws more unknowns darker, from the least to the most color', () => {
    const s = scale(unknownsMapConfig, true)
    // A continuous scale, so its colors come back as rgb() strings.
    expect(rgb(s(1)).formatHex()).toBe(colors.unknownMapLeast)
    expect(rgb(s(8)).formatHex()).toBe(colors.unknownMapMost)
  })
})

describe('usesAdherenceBreakpoints', () => {
  it('holds for a Medicare adherence rate only', () => {
    const config = (metricId: string, type: string) =>
      ({ metricId, type }) as unknown as MetricConfig
    expect(
      usesAdherenceBreakpoints(
        config('statins_adherence_pct_rate', 'pct_rate'),
      ),
    ).toBe(true)
    expect(
      usesAdherenceBreakpoints(
        config('statins_adherence_pct_share', 'pct_share'),
      ),
    ).toBe(false)
    expect(
      usesAdherenceBreakpoints(config('hiv_diagnoses_per_100k', 'per100k')),
    ).toBe(false)
  })
})

// Mirrored by TestMapScaleParity in server/share_map_test.go: map link
// previews apply these scales in Go, so both tests pin the same colors.
describe('createColorScale parity with the share image', () => {
  const colorsFor = (
    mapConfig: MapConfig,
    values: number[],
    options: { isUnknown?: boolean; isPhrmaAdherence?: boolean } = {},
  ) => {
    const s = createColorScale({
      data: values.map((rate) => ({ rate })),
      metricId: 'rate' as MetricConfig['metricId'],
      mapConfig,
      isPhrmaAdherence: false,
      ...options,
    })
    return values.filter((v) => v !== 0).map((v) => rgb(s(v)).formatHex())
  }

  it('steps at the quantiles of the values above zero', () => {
    expect(
      colorsFor(
        defaultHigherIsWorseMapConfig,
        [0, 1.5, 2, 2, 3, 7.25, 8, 12, 20, 40.5, 41, 55],
      ),
    ).toEqual([
      '#f2e62f',
      '#b9ce3a',
      '#b9ce3a',
      '#b9ce3a',
      '#7db640',
      '#3e9b42',
      '#3e9b42',
      '#027e47',
      '#027e47',
      '#185e49',
      '#185e49',
    ])
  })

  it('gives each value its own step when there are fewer values than colors', () => {
    expect(colorsFor(womenHigherIsBetterMapConfig, [0, 5, 5, 10, 25])).toEqual([
      '#8b0aa5',
      '#8b0aa5',
      '#b93389',
      '#db5b68',
    ])
  })

  it('steps at the adherence breakpoints', () => {
    expect(
      colorsFor(
        medicareAdherenceHigherIsBetterMapConfig,
        [55, 60, 72.5, 85, 90, 97],
        { isPhrmaAdherence: true },
      ),
    ).toEqual([
      '#46327f',
      '#365c8d',
      '#267f8e',
      '#9fda3a',
      '#f0e525',
      '#f0e525',
    ])
  })

  it('places unknowns on a symlog scale over the data', () => {
    expect(
      colorsFor(unknownsMapConfig, [0, 0.5, 3, 12.5, 40, 61], {
        isUnknown: true,
      }),
    ).toEqual(['#c6e9c6', '#9fd9be', '#5db9cb', '#348ab8', '#0b61a2'])
  })
})
