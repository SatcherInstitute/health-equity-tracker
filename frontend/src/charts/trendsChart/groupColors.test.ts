import { describe, expect, it } from 'vitest'
import { colors } from '../../styles/tokens/colors'
import { GROUP_COLOR_MAP } from './constants'
import { assignGroupColors, FALLBACK_GROUP_COLORS } from './groupColors'

describe('assignGroupColors', () => {
  it('keeps the mapped color for a mapped group', () => {
    expect(assignGroupColors(['All', 'Female'])).toEqual({
      All: GROUP_COLOR_MAP.All,
      Female: GROUP_COLOR_MAP.Female,
    })
  })

  // Mirrored by TestLineColors in server/share_test.go: the share image has to
  // draw the same colors. Female's mapped color is the first fallback color, so
  // the unmapped groups take the second and third, in name order.
  it('gives unmapped groups distinct fallback colors in name order, skipping colors mapped groups use', () => {
    expect(FALLBACK_GROUP_COLORS[0]).toBe(GROUP_COLOR_MAP.Female)
    const assigned = assignGroupColors(['Zebra', 'Female', 'Apple'])
    expect(assigned.Apple).toBe(FALLBACK_GROUP_COLORS[1])
    expect(assigned.Zebra).toBe(FALLBACK_GROUP_COLORS[2])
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
