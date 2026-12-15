import type { ScrollableHashId } from '../../utils/hooks/useStepObserver'
import { getParentDropdownFromDataTypeId } from '../../utils/MadLibs'
import {
  type DatasetId,
  type DatasetIdWithStateFIPSCode,
  isValidDatasetId,
} from '../config/DatasetMetadata'
import { METRIC_CONFIG } from '../config/MetricConfig'
import type {
  DataTypeConfig,
  DataTypeId,
  MetricId,
} from '../config/MetricConfigTypes'
import type { TimePeriodRange } from '../loading/SourceManifest'
import type { DemographicGroup } from '../utils/Constants'
import type { FieldRange, HetRow } from '../utils/DatasetTypes'
import type {
  Breakdowns,
  DemographicType,
  GeographicBreakdown,
  TimeView,
} from './Breakdowns'

export class MetricQuery {
  readonly metricIds: MetricId[]
  readonly breakdowns: Breakdowns
  readonly dataTypeId: DataTypeId | undefined
  readonly timeView: TimeView
  scrollToHashId?: ScrollableHashId

  constructor(
    metricIds: MetricId | MetricId[],
    breakdowns: Breakdowns,
    dataTypeId?: DataTypeId,
    timeView?: TimeView,
    scrollToHashId?: ScrollableHashId,
  ) {
    this.metricIds = [metricIds].flat()
    this.breakdowns = breakdowns
    this.dataTypeId = dataTypeId
    this.timeView = timeView ?? 'current'
    this.scrollToHashId = scrollToHashId
  }

  // dataTypeId selects both the provider and the dataset within it, so two
  // queries differing only by topic are different resources.
  getUniqueKey(): string {
    return [
      this.metricIds.join(','),
      this.breakdowns.getUniqueKey(),
      this.timeView,
      this.dataTypeId ?? '',
    ].join(':____:')
  }
}

function getInvalidValues(rows: HetRow[]) {
  const invalidValues: Record<string, number> = {}
  rows.forEach((row: HetRow) => {
    Object.entries(row).forEach(([fieldName, value]) => {
      if (value === undefined || value === null) {
        const currentValue = invalidValues[fieldName] || 0
        invalidValues[fieldName] = currentValue + 1
      }
    })
  })
  return invalidValues
}

export function createMissingDataResponse(missingDataMessage: string) {
  return new MetricQueryResponse(
    [],
    /* consumedDatasetIds= */ [],
    missingDataMessage,
  )
}

export class MetricQueryResponse {
  readonly data: HetRow[]
  readonly missingDataMessage: string | undefined
  readonly invalidValues: Record<string, number>
  readonly consumedDatasetIds: Array<DatasetId | DatasetIdWithStateFIPSCode>
  readonly usedAllsFallback: boolean
  // The dataset `data` was read from. Not always consumedDatasetIds[0]: geo
  // context at state/national lists only the ACS population dataset.
  readonly loadedDatasetId: DatasetId | undefined
  // The years the requested metrics cover in loadedDatasetId, from its
  // source's manifest (set by UniversalProvider). The card footer shows them.
  readonly dataYears: TimePeriodRange | undefined

  constructor(
    data: readonly HetRow[],
    consumedDatasetIds: Array<DatasetId | DatasetIdWithStateFIPSCode> = [],
    missingDataMessage: string | undefined = undefined,
    usedAllsFallback = false,
    loadedDatasetId: DatasetId | undefined = undefined,
    dataYears: TimePeriodRange | undefined = undefined,
  ) {
    this.data = Array.from(data)
    this.consumedDatasetIds = consumedDatasetIds
    this.loadedDatasetId = loadedDatasetId
    this.dataYears = dataYears
    this.invalidValues = getInvalidValues(this.data)
    this.usedAllsFallback = usedAllsFallback
    this.missingDataMessage = missingDataMessage // possibly undefined
    if (this.missingDataMessage === undefined && this.data.length <= 0) {
      this.missingDataMessage = 'No rows returned'
    }
  }

  dataIsMissing(): boolean {
    return this.missingDataMessage !== undefined
  }

  isFieldMissing(fieldName: DemographicType | MetricId): boolean {
    return this.invalidValues[fieldName] === this.data.length
  }

  // Calculate numerical range for a field or return undefined if not applicable
  getFieldRange(fieldName: MetricId): FieldRange | undefined {
    const fieldValues = this.data
      .filter((row) => !isNaN(row[fieldName]) && row[fieldName] != null)
      .map((row) => row[fieldName])
    if (fieldValues.length === 0) {
      return undefined
    }

    return {
      min: Math.min(...fieldValues),
      max: Math.max(...fieldValues),
    }
  }

  // Filters rows to those for which the requested field has a valid value
  getValidRowsForField(fieldName: DemographicType | MetricId) {
    return this.data.filter(
      (row: HetRow) => row[fieldName] !== undefined && row[fieldName] !== null,
    )
  }

  // Generate two arrays of demographic groups, with and without data in the target metric field
  getFieldValues(
    fieldName: DemographicType,
    targetMetric: MetricId,
  ): { withData: DemographicGroup[]; noData: DemographicGroup[] } {
    const withData: DemographicGroup[] = []
    const noData: DemographicGroup[] = []

    if (this.isFieldMissing(fieldName)) return { withData, noData }

    const validRows = this.getValidRowsForField(fieldName)
    const groupOptions = new Set<DemographicGroup>(
      validRows.map((row) => row[fieldName]),
    )

    groupOptions.forEach((group) => {
      const validRowsPerGroup = validRows.filter((row) => {
        return row[fieldName] === group
      })
      validRowsPerGroup.some((row) => {
        // exclude null and undefined, include any values including 0
        return (
          !isNaN(Number.parseFloat(row[targetMetric])) &&
          row[targetMetric] != null
        )
      })
        ? withData.push(group)
        : noData.push(group)
    })

    return {
      withData,
      noData,
    }
  }

  // Returns true if any of requested fields are missing or failure occurred
  shouldShowMissingDataMessage(fields: MetricId[]): boolean {
    return (
      this.dataIsMissing() || fields.some((field) => this.isFieldMissing(field))
    )
  }
}

export function resolveDatasetId(
  bqDatasetName: string,
  tablePrefix: string,
  metricQuery: MetricQuery,
): {
  breakdowns: Breakdowns
  datasetId?: DatasetId
  isFallbackId?: boolean
} {
  let { breakdowns, timeView } = metricQuery

  if (bqDatasetName === 'cdc_restricted_data' && timeView !== 'historical') {
    timeView = 'cumulative'
  }

  const requestedDemographic: DemographicType | 'alls' =
    breakdowns.hasNoDemographicBreakdown()
      ? 'alls'
      : breakdowns.getSoleDemographicBreakdown().columnName
  const requestedGeography: GeographicBreakdown = breakdowns.geography

  let tableSuffix = ''

  const siblingDataTypeConfigs =
    METRIC_CONFIG[getParentDropdownFromDataTypeId(metricQuery.dataTypeId!)]

  if (
    bqDatasetName !== 'acs_population' &&
    siblingDataTypeConfigs.length > 0 &&
    siblingDataTypeConfigs.some((dtConfig: DataTypeConfig) =>
      Boolean(dtConfig.metrics?.age_adjusted_ratio),
    ) &&
    breakdowns.hasOnlyRace() &&
    timeView !== 'historical' &&
    requestedGeography !== 'county'
  ) {
    tableSuffix = '-with_age_adjust'
  }

  // Normal, valid demographic request
  const requestedDatasetId: string = `${bqDatasetName}-${tablePrefix}${requestedDemographic}_${requestedGeography}_${timeView}${tableSuffix}`

  if (isValidDatasetId(requestedDatasetId)) {
    return {
      breakdowns,
      datasetId: requestedDatasetId as DatasetId,
    }
  }

  // Fallback to ALLS
  const fallbackAllsDatasetId: string = `${bqDatasetName}-${tablePrefix}alls_${requestedGeography}_${timeView}${tableSuffix}`
  if (isValidDatasetId(fallbackAllsDatasetId)) {
    const isFallbackEligible =
      metricQuery.scrollToHashId &&
      CARDS_THAT_SHOULD_FALLBACK_TO_ALLS.includes(metricQuery.scrollToHashId)

    return {
      breakdowns,
      datasetId: isFallbackEligible
        ? (fallbackAllsDatasetId as DatasetId)
        : undefined,
      isFallbackId: isFallbackEligible,
    }
  }

  // No valid dataset or fallback
  console.warn(
    `Invalid datasetId requests:\n${requestedDatasetId}\n${fallbackAllsDatasetId}\nNone of those known datasetIds. Did you update DatasetId type?`,
  )
  return { breakdowns }
}

export const CARDS_THAT_SHOULD_FALLBACK_TO_ALLS: ScrollableHashId[] = [
  'rate-map',
  'rates-over-time',
  'rate-chart',
  'data-table',
]
