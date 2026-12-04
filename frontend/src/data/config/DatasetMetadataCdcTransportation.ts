import { flag } from '../../featureFlags'
import type { DataSourceMetadata, DatasetMetadata } from '../utils/DatasetTypes'

// Hidden from the data catalog until the transportation topic launches
const HIDE_UNTIL_LAUNCH = !flag('VITE_SHOW_TRANSPORTATION')

export type DatasetIdCdcPlaces = 'cdc_places_data-alls_county_current'

export type DatasetIdCdcCdi =
  | 'cdc_cdi_data-race_and_ethnicity_national_current-with_age_adjust'
  | 'cdc_cdi_data-race_and_ethnicity_national_historical'
  | 'cdc_cdi_data-race_and_ethnicity_state_current-with_age_adjust'
  | 'cdc_cdi_data-race_and_ethnicity_state_historical'
  | 'cdc_cdi_data-sex_national_current'
  | 'cdc_cdi_data-sex_national_historical'
  | 'cdc_cdi_data-sex_state_current'
  | 'cdc_cdi_data-sex_state_historical'
  | 'cdc_cdi_data-age_national_current'
  | 'cdc_cdi_data-age_national_historical'
  | 'cdc_cdi_data-age_state_current'
  | 'cdc_cdi_data-age_state_historical'

export type DatasetIdCdcTransportation = DatasetIdCdcPlaces | DatasetIdCdcCdi

// States rotate the BRFSS module, so current values are 2023, or 2022 for states that
// skipped 2023. Card footers derive the exact year from each row's time_period.
const CDI_CURRENT_YEAR = '2022-2023'
const CDI_YEAR_RANGE = '2022-2023'
const PLACES_YEARS = '2022-2023'

export const DatasetMetadataMapCdcPlaces: Record<
  DatasetIdCdcPlaces,
  DatasetMetadata
> = {
  'cdc_places_data-alls_county_current': {
    name: 'Lack of reliable transportation, by county (model-based estimates)',
    original_data_sourced: PLACES_YEARS,
    source_id: 'cdc_places',
  },
}

export const DatasetMetadataMapCdcCdi: Record<
  DatasetIdCdcCdi,
  DatasetMetadata
> = {
  'cdc_cdi_data-race_and_ethnicity_national_current-with_age_adjust': {
    name: 'Lack of reliable transportation, by race/ethnicity, nationally',
    original_data_sourced: CDI_CURRENT_YEAR,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_national_historical': {
    name: 'Lack of reliable transportation, by race/ethnicity, nationally',
    original_data_sourced: CDI_YEAR_RANGE,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_state_current-with_age_adjust': {
    name: 'Lack of reliable transportation, by race/ethnicity and state',
    original_data_sourced: CDI_CURRENT_YEAR,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_state_historical': {
    name: 'Lack of reliable transportation, by race/ethnicity and state',
    original_data_sourced: CDI_YEAR_RANGE,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_national_current': {
    name: 'Lack of reliable transportation, by sex, nationally',
    original_data_sourced: CDI_CURRENT_YEAR,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_national_historical': {
    name: 'Lack of reliable transportation, by sex, nationally',
    original_data_sourced: CDI_YEAR_RANGE,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_state_current': {
    name: 'Lack of reliable transportation, by sex and state',
    original_data_sourced: CDI_CURRENT_YEAR,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_state_historical': {
    name: 'Lack of reliable transportation, by sex and state',
    original_data_sourced: CDI_YEAR_RANGE,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_national_current': {
    name: 'Lack of reliable transportation, by age, nationally',
    original_data_sourced: CDI_CURRENT_YEAR,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_national_historical': {
    name: 'Lack of reliable transportation, by age, nationally',
    original_data_sourced: CDI_YEAR_RANGE,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_state_current': {
    name: 'Lack of reliable transportation, by age and state',
    original_data_sourced: CDI_CURRENT_YEAR,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_state_historical': {
    name: 'Lack of reliable transportation, by age and state',
    original_data_sourced: CDI_YEAR_RANGE,
    source_id: 'cdc_cdi',
  },
}

export const DatasetMetadataMapCdcTransportation: Record<
  DatasetIdCdcTransportation,
  DatasetMetadata
> = {
  ...DatasetMetadataMapCdcPlaces,
  ...DatasetMetadataMapCdcCdi,
}

export const datasourceMetadataCdcPlaces: DataSourceMetadata = {
  hideFromUser: HIDE_UNTIL_LAUNCH,
  id: 'cdc_places',
  data_source_name: 'CDC PLACES',
  data_source_acronym: 'CDC',
  data_source_pretty_site_name: 'cdc.gov/places',
  data_source_link: 'https://www.cdc.gov/places/index.html',
  geographic_breakdowns: ['county'],
  demographic_breakdowns: [],
  update_frequency: 'Yearly',
  description:
    'CDC PLACES provides model-based estimates of health measures and social needs for counties, places, census tracts, and ZIP Code Tabulation Areas. Estimates combine Behavioral Risk Factor Surveillance System (BRFSS) responses with Census population data. The tracker uses PLACES county estimates of adults lacking reliable transportation.',
  dataset_ids: Object.keys(DatasetMetadataMapCdcPlaces) as DatasetIdCdcPlaces[],
  downloadable: true,
  data_source_release_years: PLACES_YEARS,
  topic_categories: ['sdoh'],
}

export const datasourceMetadataCdcCdi: DataSourceMetadata = {
  hideFromUser: HIDE_UNTIL_LAUNCH,
  id: 'cdc_cdi',
  data_source_name: 'CDC Chronic Disease Indicators',
  data_source_acronym: 'CDC',
  data_source_pretty_site_name: 'cdc.gov/cdi',
  data_source_link: 'https://www.cdc.gov/cdi/index.html',
  geographic_breakdowns: ['national', 'state'],
  demographic_breakdowns: ['race_and_ethnicity', 'sex', 'age'],
  update_frequency: 'Yearly',
  description:
    'The CDC U.S. Chronic Disease Indicators (CDI) are state and national estimates for chronic diseases, risk factors, and social determinants of health. The tracker uses CDI estimates from the Behavioral Risk Factor Surveillance System (BRFSS) Social Determinants and Health Equity module for adults lacking reliable transportation.',
  dataset_ids: Object.keys(DatasetMetadataMapCdcCdi) as DatasetIdCdcCdi[],
  downloadable: true,
  data_source_release_years: CDI_YEAR_RANGE,
  topic_categories: ['sdoh'],
}
