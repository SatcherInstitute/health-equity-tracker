import { useAtomValue } from 'jotai'
import { Link } from 'react-router'
import {
  type DatasetId,
  type DatasetIdWithStateFIPSCode,
  DatasetMetadataMap,
} from '../../data/config/DatasetMetadata'
import { PHRMA_DATATYPES } from '../../data/config/MetricConfigPhrma'
import type { DataTypeConfig } from '../../data/config/MetricConfigTypes'
import type { MetricQueryResponse } from '../../data/query/MetricQuery'
import { useDatasetYears } from '../../data/react/useDatasetYears'
import type { MapOfDatasetMetadata } from '../../data/utils/DatasetTypes'
import { METHODOLOGY_PAGE_LINK } from '../../utils/internalRoutes'
import {
  type CategoryTypeId,
  getConfigFromDataTypeId,
} from '../../utils/MadLibs'
import {
  selectedDataTypeConfig1Atom,
  selectedDataTypeConfig2Atom,
} from '../../utils/sharedSettingsState'
import {
  getDataSourceMapFromDatasetIds,
  getDatasetIdsFromResponses,
  getManifestSourceYears,
  stripCountyFips,
} from './SourcesHelpers'
import SourcesInfo from './SourcesInfo'

interface SourcesProps {
  queryResponses: MetricQueryResponse[]
  metadata: MapOfDatasetMetadata
  isCensusNotAcs?: boolean
  hideNH?: boolean
  isMulti?: boolean
  showDefinition?: boolean
  isCompareCard?: boolean
  hasIntersectionalAllCompareBar?: boolean
}

export function Sources(props: SourcesProps) {
  const unstrippedDatasetIds: Array<DatasetId | DatasetIdWithStateFIPSCode> =
    getDatasetIdsFromResponses(props.queryResponses)
  let datasetIds: DatasetId[] = stripCountyFips(unstrippedDatasetIds)

  // for Age Adj only, swap ACS source(s) for Census Pop Estimate
  if (props.isCensusNotAcs) {
    datasetIds = datasetIds.filter((datasetId) => !datasetId.includes('acs'))
    datasetIds.push('census_pop_estimates-race_and_ethnicity')
  }

  const datasetYears = useDatasetYears(datasetIds)

  const selectedDataTypeConfigAtom = props.isCompareCard
    ? selectedDataTypeConfig2Atom
    : selectedDataTypeConfig1Atom

  const selectedDataTypeConfig = useAtomValue(selectedDataTypeConfigAtom)

  // If all data is missing, no need to show sources.
  if (props.queryResponses.every((resp) => resp.dataIsMissing())) {
    return <></>
  }

  // The loaded dataset's years cover only the card's metrics, so they win
  const dataSourceMap = getDataSourceMapFromDatasetIds(
    datasetIds,
    props.metadata,
    { ...datasetYears, ...getManifestSourceYears(props.queryResponses) },
  )

  const selectedDataTypeId = selectedDataTypeConfig?.dataTypeId

  const category: CategoryTypeId | undefined =
    selectedDataTypeConfig?.categoryId
  let methodologyLink = `${METHODOLOGY_PAGE_LINK}/topic-categories/`
  // TODO: refactor to sync CategoryTypeId and Methodology Category Link Routes (they're close but not identical)
  if (category === 'medicare') methodologyLink += 'medication-utilization'
  else methodologyLink += category ?? ''

  let optionalDefinition = ''

  if (
    props.showDefinition &&
    selectedDataTypeId &&
    PHRMA_DATATYPES.includes(selectedDataTypeId)
  ) {
    const selectedDataTypeConfig: DataTypeConfig | null = selectedDataTypeId
      ? getConfigFromDataTypeId(selectedDataTypeId)
      : null

    const dtName = selectedDataTypeConfig?.fullDisplayName
    const dtDefinition = selectedDataTypeConfig?.definition?.text

    if (dtName && dtDefinition)
      optionalDefinition = `${dtName}: ${dtDefinition} `
  }

  const showNhFootnote =
    !props.hideNH &&
    datasetIds.some((id) => DatasetMetadataMap[id]?.contains_nh)

  return (
    <footer className='text-smallest px-1 py-0 text-left'>
      {props.hasIntersectionalAllCompareBar && (
        <p className='w-full'>
          Note. "All People" represents the reference rate for the general
          population in this area, including individuals of every race,
          ethnicity, and sex grouping.
        </p>
      )}
      <p className='w-full'>
        <>{optionalDefinition}</>
        <>{showNhFootnote ? 'Note. (NH) indicates ‘Non-Hispanic’. ' : ''}</>
        View <Link to={methodologyLink}>methodology</Link>.
      </p>

      <div
        className={`${
          props.isMulti ? 'xs:w-8/12 sm:w-9/12 md:w-10/12' : 'w-full'
        }`}
      >
        <SourcesInfo dataSourceMap={dataSourceMap} />
      </div>
    </footer>
  )
}
