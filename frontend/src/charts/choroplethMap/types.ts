import type {
  GeoProjection,
  ScaleQuantile,
  ScaleSequential,
  ScaleThreshold,
} from 'd3'
import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
} from 'geojson'
import type { RefObject } from 'react'
import type { Topology } from 'topojson-specification'

import type {
  MapConfig,
  MetricConfig,
  MetricId,
} from '../../data/config/MetricConfigTypes'
import type { DemographicType } from '../../data/query/Breakdowns'
import type { DemographicGroup } from '../../data/utils/Constants'
import type { CityRegion } from '../../data/utils/cityRegions'
import type { FieldRange } from '../../data/utils/DatasetTypes'
import type { Fips } from '../../data/utils/Fips'
import type { CountColsMap, HighestLowest } from '../mapGlobals'

export type ColorScheme =
  | 'darkgreen'
  | 'plasma'
  | 'inferno'
  | 'viridis'
  | 'viridisAdherence'
  | 'greenblue'
  | 'darkred'

export type ColorScale =
  | ScaleSequential<any, never>
  | ScaleThreshold<number, string, never>
  | ScaleQuantile<string, number>

export function isQuantileScale(
  scale: ColorScale,
): scale is ScaleQuantile<string, number> {
  return 'quantiles' in scale && typeof scale.quantiles === 'function'
}

export interface ChoroplethMapProps {
  activeDemographicGroup: DemographicGroup
  countColsMap: CountColsMap
  demographicType: DemographicType
  data: Array<Record<string, any>>
  isExtremesMode: boolean
  fips: Fips
  fieldRange?: FieldRange
  filename?: string
  geoData?: Record<string, any>
  hideLegend?: boolean
  hideMissingDataTooltip?: boolean
  highestLowestGroupsByFips?: Record<string, HighestLowest>
  isMulti?: boolean
  isPhrmaAdherence: boolean
  isSummaryLegend?: boolean
  isUnknownsMap?: boolean
  legendData?: Array<Record<string, any>>
  legendTitle?: string | string[]
  mapConfig: MapConfig
  metricConfig: MetricConfig
  signalListeners?: {
    click?: (name: string, value: { id: string }) => void
  }
  showCounties: boolean
  titles?: {
    subtitle?: string
  }
  cityRegion?: CityRegion
  updateFipsCallback: (fips: Fips) => void
  colorScale: ColorScale | null
}

export interface CreateColorScaleOptions {
  data: Array<Record<string, any>> | DataPoint[]
  metricId: MetricId
  mapConfig: MapConfig
  colorScheme: ColorScheme
  reverse?: boolean
  fieldRange?: FieldRange
  isUnknown?: boolean
  fips: Fips
  isPhrmaAdherence: boolean
  isSummaryLegend?: boolean
}

export type DataPoint = {
  fips: string
  fips_name: string
  highestGroup?: string
  lowestGroup?: string
  rating?: string
} & {
  [key in MetricId]: any
}

export type GetFillColorOptions = {
  d: Feature<Geometry, GeoJsonProperties>
  dataMap: Map<string, MetricData>
  colorScale: ColorScale | null
  mapConfig: MapConfig
  isExtremesMode?: boolean
  isMultiMap?: boolean
}

export type HetRow = DataPoint & {
  [key: string]: string | number | undefined
}

export type InitializeSvgOptions = {
  svgRef: React.RefObject<SVGSVGElement | null>
  width: number
  height: number
  isMobile: boolean
  isUnknownsMap?: boolean
}

// Every key other than these is a user-facing tooltip row keyed by its own label,
// so anything internal must be listed here or it renders as a stray line.
export const METRIC_DATA_INTERNAL_KEYS = ['value', 'isSuppressed'] as const

export interface MetricData {
  value?: number
  isSuppressed?: boolean
  [key: string]: string | number | boolean | undefined
}

export interface MapTooltipEntry {
  label: string
  value: string
}

export interface MapTooltipData {
  name: string
  geographyType: string
  featureId: string
  isSummaryLegend: boolean
  entries: MapTooltipEntry[]
  miniMapFeature?: Feature<Geometry, GeoJsonProperties>
  miniMapFillColor?: string
}

export type RenderMapOptions = {
  activeDemographicGroup: DemographicGroup
  colorScale: ColorScale | null
  countColsMap: CountColsMap
  dataWithHighestLowest: DataPoint[]
  demographicType: DemographicType
  geoData: {
    features: FeatureCollection<Geometry, GeoJsonProperties>
    projection: GeoProjection
  }
  topology?: Topology
  height: number
  hideLegend?: boolean
  isUnknownsMap?: boolean
  metricConfig: MetricConfig
  showCounties: boolean
  svgRef: RefObject<SVGSVGElement | null>
  showTooltip: (data: MapTooltipData, x: number, y: number) => void
  hideTooltip: () => void
  width: number
  fips: Fips
  isMobile: boolean
  isCawp: boolean
  isExtremesMode: boolean
  mapConfig: MapConfig
  signalListeners: any
  isMulti?: boolean
  isSummaryLegend?: boolean
  updateFipsCallback: (fips: Fips) => void
}

/**
 * Extended Window interface for file system access
 */
declare global {
  interface Window {
    fs: {
      readFile: (
        path: string,
        options?: { encoding?: string },
      ) => Promise<Uint8Array>
    }
  }
}

export type MouseEventType =
  | 'mouseover'
  | 'mouseout'
  | 'touchstart'
  | 'touchend'

export interface MouseEventHandlerOptions {
  colorScale: any
  metricConfig: MetricConfig
  dataMap: Map<string, any>
  showTooltip: (data: MapTooltipData, x: number, y: number) => void
  hideTooltip: () => void
  geographyType: string
  demographicType?: DemographicType
  mapConfig: MapConfig
  isMultiMap: boolean
  isSummaryLegend: boolean
  isExtremesMode: boolean
  updateFipsCallback: (fips: Fips) => void
  // When ghost paths handle events on behalf of visible paths, this resolver
  // returns the visible path element so visual effects apply there, not on the
  // transparent ghost.
  getVisualTarget?: (event: any, d: any) => Element | null
}
