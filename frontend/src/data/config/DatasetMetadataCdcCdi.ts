import { flag } from '../../featureFlags'
import type { DataSourceMetadata, DatasetMetadata } from '../utils/DatasetTypes'

// Hidden from the data catalog until the transportation topic, its first
// consumer, launches
const HIDE_UNTIL_LAUNCH = !flag('VITE_SHOW_TRANSPORTATION')

export type DatasetIdCdcCdi =
  | 'cdc_cdi_data-alls_national_current'
  | 'cdc_cdi_data-alls_national_historical'
  | 'cdc_cdi_data-alls_state_current'
  | 'cdc_cdi_data-alls_state_historical'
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

// States rotate the BRFSS module, so current values are 2023, or 2022 for states that
// skipped 2023. Card footers derive the exact year from each row's time_period.
const CDI_YEARS = '2022-2023'

export const DatasetMetadataMapCdcCdi: Record<
  DatasetIdCdcCdi,
  DatasetMetadata
> = {
  'cdc_cdi_data-alls_national_current': {
    name: 'Lack of reliable transportation, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-alls_national_historical': {
    name: 'Lack of reliable transportation, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-alls_state_current': {
    name: 'Lack of reliable transportation, by state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-alls_state_historical': {
    name: 'Lack of reliable transportation, by state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_national_current-with_age_adjust': {
    name: 'Lack of reliable transportation, by race/ethnicity, nationally',
    original_data_sourced: CDI_YEARS,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_national_historical': {
    name: 'Lack of reliable transportation, by race/ethnicity, nationally',
    original_data_sourced: CDI_YEARS,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_state_current-with_age_adjust': {
    name: 'Lack of reliable transportation, by race/ethnicity and state',
    original_data_sourced: CDI_YEARS,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-race_and_ethnicity_state_historical': {
    name: 'Lack of reliable transportation, by race/ethnicity and state',
    original_data_sourced: CDI_YEARS,
    contains_nh: true,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_national_current': {
    name: 'Lack of reliable transportation, by sex, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_national_historical': {
    name: 'Lack of reliable transportation, by sex, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_state_current': {
    name: 'Lack of reliable transportation, by sex and state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-sex_state_historical': {
    name: 'Lack of reliable transportation, by sex and state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_national_current': {
    name: 'Lack of reliable transportation, by age, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_national_historical': {
    name: 'Lack of reliable transportation, by age, nationally',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_state_current': {
    name: 'Lack of reliable transportation, by age and state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
  'cdc_cdi_data-age_state_historical': {
    name: 'Lack of reliable transportation, by age and state',
    original_data_sourced: CDI_YEARS,
    source_id: 'cdc_cdi',
  },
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
    'The CDC U.S. Chronic Disease Indicators (CDI) are state and national estimates for chronic diseases, risk factors, and social determinants of health. The tracker uses CDI state and national estimates by race/ethnicity, sex, and age.',
  dataset_ids: Object.keys(DatasetMetadataMapCdcCdi) as DatasetIdCdcCdi[],
  downloadable: true,
  data_source_release_years: CDI_YEARS,
  topic_categories: ['sdoh'],
}
