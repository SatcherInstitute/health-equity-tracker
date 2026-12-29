import type { DataSourceMetadata, DatasetMetadata } from '../utils/DatasetTypes'

export type DatasetIdCdcPlaces = 'cdc_places_data-alls_county_current'

const PLACES_YEARS = '2022-2023'

export const DatasetMetadataMapCdcPlaces: Record<
  DatasetIdCdcPlaces,
  DatasetMetadata
> = {
  'cdc_places_data-alls_county_current': {
    name: 'Lack of reliable transportation, by county (model-based estimates)',
    source_id: 'cdc_places',
  },
}

export const datasourceMetadataCdcPlaces: DataSourceMetadata = {
  id: 'cdc_places',
  data_source_name: 'CDC PLACES',
  data_source_acronym: 'CDC',
  data_source_pretty_site_name: 'cdc.gov/places',
  data_source_link: 'https://www.cdc.gov/places/index.html',
  geographic_breakdowns: ['county'],
  demographic_breakdowns: [],
  update_frequency: 'Yearly',
  description:
    'CDC PLACES provides model-based estimates of health measures and social needs for counties, places, census tracts, and ZIP Code Tabulation Areas. Estimates combine Behavioral Risk Factor Surveillance System (BRFSS) responses with Census population data. The tracker uses PLACES county estimates for all adults.',
  dataset_ids: Object.keys(DatasetMetadataMapCdcPlaces) as DatasetIdCdcPlaces[],
  downloadable: true,
  data_source_release_years: PLACES_YEARS,
  topic_categories: ['sdoh'],
}
