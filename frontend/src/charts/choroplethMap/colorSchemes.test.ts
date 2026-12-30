import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { rgb } from 'd3'
import { describe, expect, it } from 'vitest'
import type {
  MapConfig,
  MetricConfig,
} from '../../data/config/MetricConfigTypes'
import { colors } from '../../styles/tokens/colors'
import * as mapGlobals from '../mapGlobals'
import {
  defaultHigherIsBetterMapConfig,
  defaultHigherIsWorseMapConfig,
  PHRMA_ADHERENCE_BREAKPOINTS,
  unknownsMapConfig,
} from '../mapGlobals'
import {
  createColorScale,
  getFillColor,
  getStrokeColor,
  mapColorInterpolator,
  mapColorRange,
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

describe('topic colors for a single geography', () => {
  it.each([
    ['men', mapGlobals.menHigherIsWorseMapConfig, colors.mapMenMid],
    ['youth', mapGlobals.youthHigherIsWorseMapConfig, colors.mapYouthDarker],
  ] as const)(
    'uses the %s palette for both map and summary legend',
    (_, config, expected) => {
      const fill = getFillColor({
        d: feature('01'),
        dataMap: new Map([['01', { value: 12 } as MetricData]]),
        colorScale: null,
        mapConfig: config,
        isExtremesMode: false,
        isMultiMap: false,
      })
      const legend = createColorScale({
        data: [{ rate: 12 }],
        metricId: 'rate' as MetricConfig['metricId'],
        mapConfig: config,
        isUnknown: false,
        isPhrmaAdherence: false,
        isSummaryLegend: true,
      })
      expect(fill).toBe(expected)
      expect(legend(12)).toBe(expected)
    },
  )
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

// The cases live in server/testdata/map_scale_parity.json, which the Go share
// image's TestMapScaleParity reads too: map link previews apply these scales
// in Go, so both sides check one set of colors.
const parity = JSON.parse(
  // Vitest runs from frontend/.
  readFileSync(resolve('../server/testdata/map_scale_parity.json'), 'utf8'),
) as {
  stepped: Array<{
    name: string
    mapConfig: keyof typeof mapGlobals
    colors: string[]
    breakpoints?: number[]
    values: number[]
    want: string[]
  }>
  symlog: { name: string; values: number[]; steps: Array<[number, number]> }
}

describe('createColorScale parity with the share image', () => {
  const scaleFor = (
    mapConfig: MapConfig,
    values: number[],
    options: { isUnknown?: boolean; isPhrmaAdherence?: boolean } = {},
  ) =>
    createColorScale({
      data: values.map((rate) => ({ rate })),
      metricId: 'rate' as MetricConfig['metricId'],
      mapConfig,
      isPhrmaAdherence: false,
      ...options,
    })

  for (const tc of parity.stepped) {
    it(tc.name, () => {
      const mapConfig = mapGlobals[tc.mapConfig] as MapConfig
      const isPhrmaAdherence = tc.breakpoints !== undefined
      // The colors and breakpoints the share image is given are the app's.
      expect(mapColorRange(mapConfig)).toEqual(tc.colors)
      if (isPhrmaAdherence) {
        expect(PHRMA_ADHERENCE_BREAKPOINTS).toEqual(tc.breakpoints)
      }
      const s = scaleFor(mapConfig, tc.values, { isPhrmaAdherence })
      expect(
        tc.values.filter((v) => v !== 0).map((v) => rgb(s(v)).formatHex()),
      ).toEqual(tc.want)
    })
  }

  it(parity.symlog.name, () => {
    // The share image samples the interpolator into 256 steps; each value's
    // color here is the one at its step, give or take that sampling.
    const s = scaleFor(unknownsMapConfig, parity.symlog.values, {
      isUnknown: true,
    })
    const ramp = mapColorInterpolator(unknownsMapConfig, true)
    for (const [value, step] of parity.symlog.steps) {
      const got = rgb(s(value))
      const want = rgb(ramp(step / 255))
      for (const channel of ['r', 'g', 'b'] as const) {
        expect(Math.abs(got[channel] - want[channel])).toBeLessThanOrEqual(2)
      }
    }
  })
})
