import { createContext, useContext } from 'react'
import type { DemographicGroup } from '../../data/utils/Constants'
import { colors } from '../../styles/tokens/colors'
import { GROUP_COLOR_MAP } from './constants'

// Colors for groups GROUP_COLOR_MAP doesn't name, handed out in this order:
// distinct hues, each at least 3:1 against the chart background. All's yellow
// and the intersectional subgroup's green stay out, since those two colors
// mean something on their own.
export const FALLBACK_GROUP_COLORS = [
  colors.darkBlue,
  colors.mapMedicareMid,
  colors.timePastelGreen,
  colors.timePurple,
  colors.mapWomenDarker,
  colors.mapWomenMid,
  colors.timeDarkRed,
  colors.redOrange,
  colors.altBlack,
]

// The line color for every group in one chart. A mapped group keeps its mapped
// color. The unmapped groups, in name order so the result doesn't depend on
// the order of the data, take the fallback colors the mapped groups aren't
// using, so no two lines in a chart share a color until the fallbacks run out.
// The Go share image (server/share_image.go, lineColors) repeats this rule, so
// a change here needs the same change there; both tests share one scenario.
export function assignGroupColors(
  groups: readonly string[],
): Record<string, string> {
  const assigned: Record<string, string> = {}
  const unmapped = new Set<string>()
  for (const group of groups) {
    const mapped = GROUP_COLOR_MAP[group as DemographicGroup]
    if (mapped) assigned[group] = mapped
    else unmapped.add(group)
  }

  const used = new Set(Object.values(assigned))
  const free = FALLBACK_GROUP_COLORS.filter((color) => !used.has(color))
  const pool = free.length > 0 ? free : FALLBACK_GROUP_COLORS
  ;[...unmapped].sort().forEach((group, i) => {
    assigned[group] = pool[i % pool.length]
  })
  return assigned
}

const GroupColorContext = createContext<Record<string, string>>({})

export const GroupColorProvider = GroupColorContext.Provider

// The color of a group's line, legend swatch and tooltip marker in the
// TrendsChart around it.
export function useGroupColor() {
  const groupColors = useContext(GroupColorContext)
  return (group: string) => groupColors[group] ?? colors.altBlack
}
