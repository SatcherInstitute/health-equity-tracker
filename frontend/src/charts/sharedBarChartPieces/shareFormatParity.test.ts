// The share image server (server/share_chart.go) formats the values on a
// report's preview chart with a Go copy of formatValue. Both sides check the
// same samples, so a change to formatValue fails here until the samples and
// the Go copy are updated with it. To rewrite the samples from formatValue:
//   WRITE_SHARE_FORMAT_SAMPLES=1 npx vitest run shareFormatParity
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  MetricConfig,
  MetricType,
} from '../../data/config/MetricConfigTypes'
import { formatValue } from './helpers'

const samplesPath = resolve(
  __dirname,
  '../../../../server/testdata/share_format/samples.json',
)

// The metric types a rate chart can have, and values that cross each of
// formatValue's rounding thresholds.
const METRIC_TYPES: MetricType[] = ['per100k', 'pct_rate', 'index']
const VALUES = [
  0, 0.05, 0.1, 0.125, 0.5, 0.999, 1, 1.005, 1.25, 2.345, 9.95, 10, 10.5, 12.7,
  99.5, 999.5, 1234.5, 12345.678,
]

interface Sample {
  metricType: MetricType
  value: number
  expected: string
}

function format(metricType: MetricType, value: number) {
  return formatValue(value, { type: metricType } as MetricConfig, false)
}

describe('share image value formatting', () => {
  if (process.env.WRITE_SHARE_FORMAT_SAMPLES) {
    it('writes the samples', () => {
      const samples: Sample[] = METRIC_TYPES.flatMap((metricType) =>
        VALUES.map((value) => ({
          metricType,
          value,
          expected: format(metricType, value),
        })),
      )
      writeFileSync(samplesPath, `${JSON.stringify(samples, null, 2)}\n`)
    })
    return
  }

  it('matches the samples the Go server checks', () => {
    const samples: Sample[] = JSON.parse(readFileSync(samplesPath, 'utf8'))
    expect(samples.length).toBeGreaterThan(0)
    for (const { metricType, value, expected } of samples) {
      expect(`${metricType} ${value}: ${format(metricType, value)}`).toBe(
        `${metricType} ${value}: ${expected}`,
      )
    }
  })
})
