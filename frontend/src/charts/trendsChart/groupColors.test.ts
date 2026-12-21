import { describe, expect, it } from 'vitest'
import type { DemographicGroup } from '../../data/utils/Constants'
import { colors } from '../../styles/tokens/colors'
import { GROUP_COLOR_MAP } from './constants'
import { assignGroupColors, FALLBACK_GROUP_COLORS } from './groupColors'

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('assignGroupColors', () => {
  it('keeps the mapped color for a mapped group', () => {
    expect(assignGroupColors(['All', 'Female'])).toEqual({
      All: GROUP_COLOR_MAP.All,
      Female: GROUP_COLOR_MAP.Female,
    })
  })

  // Mirrored by TestLineColors in server/share_test.go: the share image has to
  // draw the same colors. A mapped group holds the first fallback color, so
  // the unmapped groups take the second and third, in name order.
  it('gives unmapped groups distinct fallback colors in name order, skipping colors mapped groups use', () => {
    const [mapped] = Object.entries(GROUP_COLOR_MAP).find(
      ([, color]) => color === FALLBACK_GROUP_COLORS[0],
    ) as [DemographicGroup, string]
    const assigned = assignGroupColors(['Zebra', mapped, 'Apple'])
    expect(assigned.Apple).toBe(FALLBACK_GROUP_COLORS[1])
    expect(assigned.Zebra).toBe(FALLBACK_GROUP_COLORS[2])
  })

  // Every age bucket the cancer topics publish (AGE_BUCKET_MAP in
  // python/ingestion/cdc_wonder_utils.py), mapped and unmapped alike, since
  // the mapped ones take colors the unmapped ones would otherwise use.
  it('draws every cancer age bucket in its own color', () => {
    const buckets = {
      cervical: [
        '<20',
        '20-24',
        '25-29',
        '30-34',
        '35-39',
        '40-44',
        '45-49',
        '50-54',
        '55-59',
        '60-64',
        '65+',
      ],
      breast: ['<50', '50-54', '55-59', '60-64', '65-69', '70-74', '75+'],
      colorectal: [
        '<45',
        '45-49',
        '50-54',
        '55-59',
        '60-64',
        '65-69',
        '70-74',
        '75+',
      ],
      prostate: ['<55', '55-59', '60-64', '65-69', '70+'],
      lung: [
        '<50',
        '50-54',
        '55-59',
        '60-64',
        '65-69',
        '70-74',
        '75-79',
        '80+',
      ],
    }
    for (const [topic, groups] of Object.entries(buckets)) {
      const lineColors = Object.values(assignGroupColors(['All', ...groups]))
      expect(new Set(lineColors).size, topic).toBe(lineColors.length)
    }
  })

  it('does not depend on the order of the groups', () => {
    expect(assignGroupColors(['Zebra', 'Apple', 'Mango'])).toEqual(
      assignGroupColors(['Mango', 'Zebra', 'Apple']),
    )
  })

  it('never hands out the colors reserved for All and the intersectional subgroup', () => {
    expect(FALLBACK_GROUP_COLORS).not.toContain(colors.timeYellow)
    expect(FALLBACK_GROUP_COLORS).not.toContain(colors.altGreen)
  })

  it('hands out only distinct colors with 3:1 contrast against the chart background', () => {
    expect(new Set(FALLBACK_GROUP_COLORS).size).toBe(
      FALLBACK_GROUP_COLORS.length,
    )
    for (const color of FALLBACK_GROUP_COLORS) {
      expect(
        contrast(color, colors.exploreBgColor),
        color,
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('repeats colors only after the fallbacks run out', () => {
    const groups = Array.from(
      { length: FALLBACK_GROUP_COLORS.length + 1 },
      (_, i) => `Unmapped ${String(i).padStart(2, '0')}`,
    )
    const assigned = assignGroupColors(groups)
    expect(new Set(Object.values(assigned)).size).toBe(
      FALLBACK_GROUP_COLORS.length,
    )
    expect(assigned['Unmapped 00']).toBe(assigned[groups[groups.length - 1]])
  })
})
