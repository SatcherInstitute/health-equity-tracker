import type { DatasetMetadata } from '../utils/DatasetTypes'
import type { StateFipsCode } from '../utils/FipsData'
import { type DatasetIdAcs, DatasetMetadataMapAcs } from './DatasetMetadataAcs'
import { type DatasetIdAhr, DatasetMetadataMapAhr } from './DatasetMetadataAhr'
import { type DatasetIdBjs, DatasetMetadataMapBjs } from './DatasetMetadataBjs'
import {
  type DatasetIdCawp,
  DatasetMetadataMapCawp,
} from './DatasetMetadataCawp'
import {
  type DatasetIdCdcCdi,
  DatasetMetadataMapCdcCdi,
} from './DatasetMetadataCdcCdi'
import {
  type DatasetIdCdcPlaces,
  DatasetMetadataMapCdcPlaces,
} from './DatasetMetadataCdcPlaces'
import {
  type DatasetIdCdcWonder,
  DatasetMetadataMapCdcWonder,
} from './DatasetMetadataCdcWonder'
import { type DatasetIdChr, DatasetMetadataMapChr } from './DatasetMetadataChr'
import {
  type DatasetIdCommunitySafetyCategory,
  DatasetMetadataMapCommunitySafetyCategory,
} from './DatasetMetadataCommunitySafetyCategory'
import {
  type DatasetIdCovidCategory,
  DatasetMetadataMapCovidCategory,
} from './DatasetMetadataCovidCategory'
import {
  type DatasetIdHivCategory,
  DatasetMetadataMapHivCategory,
} from './DatasetMetadataHivCategory'
import {
  type DatasetIdMaternalHealthCategory,
  DatasetMetadataMapMaternalHealthCategory,
} from './DatasetMetadataMaternalHealthCategory'
import {
  type DatasetIdNciCancer,
  DatasetMetadataMapNciCancer,
} from './DatasetMetadataNciCancer'
import {
  type DatasetIdVera,
  DatasetMetadataMapVera,
} from './DatasetMetadataVera'
import {
  GEOGRAPHIES_COUNTIES_DATASET_ID,
  GEOGRAPHIES_STATES_DATASET_ID,
} from './MetadataMap'

export type DatasetId =
  | DatasetIdAcs
  | DatasetIdHivCategory
  | DatasetIdMaternalHealthCategory
  | DatasetIdCommunitySafetyCategory
  | DatasetIdCovidCategory
  | DatasetIdAhr
  | DatasetIdChr
  | DatasetIdBjs
  | DatasetIdVera
  | DatasetIdCawp
  | DatasetIdCdcWonder
  | DatasetIdNciCancer
  | DatasetIdCdcPlaces
  | DatasetIdCdcCdi
  | 'census_pop_estimates-race_and_ethnicity'
  | 'covid_tracking_project-cases_by_race_state'
  | 'covid_tracking_project-deaths_by_race_state'
  | 'covid_tracking_project-hospitalizations_by_race_state'
  | 'covid_tracking_project-tests_by_race_state'
  | 'decia_2010_territory_population-age_state_current'
  | 'decia_2010_territory_population-race_and_ethnicity_state_current'
  | 'decia_2010_territory_population-sex_state_current'
  | 'decia_2020_territory_population-age_county_current'
  | 'decia_2020_territory_population-age_state_current'
  | 'decia_2020_territory_population-race_and_ethnicity_county_current'
  | 'decia_2020_territory_population-race_and_ethnicity_state_current'
  | 'decia_2020_territory_population-sex_county_current'
  | 'decia_2020_territory_population-sex_state_current'
  | 'geographies_states'
  | 'geographies_counties'
  | 'geo_context-alls_national_current'
  | 'geo_context-alls_state_current'
  | 'geo_context-alls_county_current'
  | 'phrma_data-alls_county_current'
  | 'phrma_data-alls_national_current'
  | 'phrma_data-alls_state_current'
  | 'phrma_data-age_county_current'
  | 'phrma_data-age_national_current'
  | 'phrma_data-age_state_current'
  | 'phrma_data-eligibility_county_current'
  | 'phrma_data-eligibility_national_current'
  | 'phrma_data-eligibility_state_current'
  | 'phrma_data-lis_county_current'
  | 'phrma_data-lis_national_current'
  | 'phrma_data-lis_state_current'
  | 'phrma_data-race_and_ethnicity_county_current'
  | 'phrma_data-race_and_ethnicity_national_current'
  | 'phrma_data-race_and_ethnicity_state_current'
  | 'phrma_data-sex_county_current'
  | 'phrma_data-sex_national_current'
  | 'phrma_data-sex_state_current'
  | 'phrma_brfss_data-alls_national_current'
  | 'phrma_brfss_data-alls_state_current'
  | 'phrma_brfss_data-race_and_ethnicity_national_current-with_age_adjust'
  | 'phrma_brfss_data-age_national_current'
  | 'phrma_brfss_data-sex_national_current'
  | 'phrma_brfss_data-insurance_status_national_current'
  | 'phrma_brfss_data-income_national_current'
  | 'phrma_brfss_data-education_national_current'
  | 'phrma_brfss_data-race_and_ethnicity_state_current-with_age_adjust'
  | 'phrma_brfss_data-age_state_current'
  | 'phrma_brfss_data-sex_state_current'
  | 'phrma_brfss_data-insurance_status_state_current'
  | 'phrma_brfss_data-income_state_current'
  | 'phrma_brfss_data-education_state_current'
  | 'the_unitedstates_project'

export type DatasetIdWithStateFIPSCode = `${DatasetId}-${StateFipsCode}`

export const DatasetMetadataMap: Record<DatasetId, DatasetMetadata> = {
  ...DatasetMetadataMapAcs,
  ...DatasetMetadataMapHivCategory,
  ...DatasetMetadataMapMaternalHealthCategory,
  ...DatasetMetadataMapCommunitySafetyCategory,
  ...DatasetMetadataMapCovidCategory,
  ...DatasetMetadataMapAhr,
  ...DatasetMetadataMapChr,
  ...DatasetMetadataMapBjs,
  ...DatasetMetadataMapVera,
  ...DatasetMetadataMapCawp,
  ...DatasetMetadataMapCdcWonder,
  ...DatasetMetadataMapNciCancer,
  ...DatasetMetadataMapCdcPlaces,
  ...DatasetMetadataMapCdcCdi,

  'decia_2010_territory_population-race_and_ethnicity_state_current': {
    name: 'Population by race/ethnicity and Census Island Area territory',
    source_id: 'decia_2010_territory_population',
  },
  'decia_2010_territory_population-sex_state_current': {
    name: 'Population by sex and Census Island Area territory',
    source_id: 'decia_2010_territory_population',
  },
  'decia_2010_territory_population-age_state_current': {
    name: 'Population by age and Census Island Area territory',
    source_id: 'decia_2010_territory_population',
  },
  'decia_2020_territory_population-race_and_ethnicity_state_current': {
    name: 'Population by race/ethnicity and Census Island Area territory',
    source_id: 'decia_2020_territory_population',
  },
  'decia_2020_territory_population-sex_state_current': {
    name: 'Population by sex and Census Island Area territory',
    source_id: 'decia_2020_territory_population',
  },
  'decia_2020_territory_population-age_state_current': {
    name: 'Population by age and Census Island Area territory',
    source_id: 'decia_2020_territory_population',
  },
  'decia_2020_territory_population-race_and_ethnicity_county_current': {
    name: 'Population by race/ethnicity and Census Island Area territory county-equivalent',
    source_id: 'decia_2020_territory_population',
  },
  'decia_2020_territory_population-sex_county_current': {
    name: 'Population by sex and Census Island Area territory county-equivalent',
    source_id: 'decia_2020_territory_population',
  },
  'decia_2020_territory_population-age_county_current': {
    name: 'Population by age and Census Island Area territory county-equivalent',
    source_id: 'decia_2020_territory_population',
  },
  'covid_tracking_project-cases_by_race_state': {
    name: 'COVID-19 cases by race/ethnicity and state',
    source_id: 'covid_tracking_project',
  },
  'covid_tracking_project-deaths_by_race_state': {
    name: 'COVID-19 deaths by race/ethnicity and state',
    source_id: 'covid_tracking_project',
  },
  'covid_tracking_project-hospitalizations_by_race_state': {
    name: 'COVID-19 hospitalizations by race/ethnicity and state',
    source_id: 'covid_tracking_project',
  },
  'covid_tracking_project-tests_by_race_state': {
    name: 'COVID-19 tests by race/ethnicity and state',
    source_id: 'covid_tracking_project',
  },

  the_unitedstates_project: {
    name: '@unitedstates is a shared commons of data and tools for the United States. Made by the public, used by the public. Featuring work from people with the Sunlight Foundation, GovTrack.us, the New York Times, the Electronic Frontier Foundation, and the internet.',
    source_id: 'the_unitedstates_project',
  },
  'geo_context-alls_national_current': {
    name: 'Population from ACS nationally',
    source_id: 'acs',
  },
  'geo_context-alls_state_current': {
    name: 'Population from ACS by state',
    source_id: 'acs',
  },
  'geo_context-alls_county_current': {
    name: 'SVI from CDC, Population from ACS by county',
    source_id: 'geo_context',
  },
  [GEOGRAPHIES_STATES_DATASET_ID]: {
    name: 'U.S. Geographic Data (states and territories)',
    source_id: 'geographies_source',
  },
  [GEOGRAPHIES_COUNTIES_DATASET_ID]: {
    name: 'U.S. Geographic Data (counties, by state)',
    source_id: 'geographies_source',
  },
  'census_pop_estimates-race_and_ethnicity': {
    name: 'Census County Population by Characteristics: 2010-2019',
    contains_nh: true,
    source_id: 'census_pop_estimates',
  },
  'phrma_data-race_and_ethnicity_national_current': {
    name: 'medicare adherence by race/ethnicity, nationally',
    contains_nh: true,
    source_id: 'phrma',
  },
  'phrma_data-race_and_ethnicity_state_current': {
    name: 'medicare adherence by race/ethnicity, by state',
    contains_nh: true,
    source_id: 'phrma',
  },
  'phrma_data-race_and_ethnicity_county_current': {
    name: 'medicare adherence by race/ethnicity, by county',
    contains_nh: true,
    source_id: 'phrma',
  },
  'phrma_data-age_national_current': {
    name: 'medicare adherence by age, nationally',
    source_id: 'phrma',
  },
  'phrma_data-age_state_current': {
    name: 'medicare adherence by age, by state',
    source_id: 'phrma',
  },
  'phrma_data-age_county_current': {
    name: 'medicare adherence by age, by county',
    source_id: 'phrma',
  },
  'phrma_data-sex_national_current': {
    name: 'medicare adherence by sex, nationally',
    source_id: 'phrma',
  },
  'phrma_data-sex_state_current': {
    name: 'medicare adherence by sex, by state',
    source_id: 'phrma',
  },
  'phrma_data-sex_county_current': {
    name: 'medicare adherence by sex, by county',
    source_id: 'phrma',
  },
  'phrma_data-lis_national_current': {
    name: 'medicare adherence by low income subsidy status (LIS), nationally',
    source_id: 'phrma',
  },
  'phrma_data-lis_state_current': {
    name: 'medicare adherence by low income subsidy (LIS), by state',
    source_id: 'phrma',
  },
  'phrma_data-lis_county_current': {
    name: 'medicare adherence by low income subsidy (LIS), by county',
    source_id: 'phrma',
  },
  'phrma_data-eligibility_national_current': {
    name: 'medicare adherence by Medicare eligibility reason, nationally',
    source_id: 'phrma',
  },
  'phrma_data-eligibility_state_current': {
    name: 'medicare adherence by Medicare eligibility reason, by state',
    source_id: 'phrma',
  },
  'phrma_data-eligibility_county_current': {
    name: 'medicare adherence by Medicare eligibility reason, by county',
    source_id: 'phrma',
  },
  'phrma_data-alls_national_current': {
    name: 'medicare adherence, nationally',
    source_id: 'phrma',
  },
  'phrma_data-alls_state_current': {
    name: 'medicare adherence, by state',
    source_id: 'phrma',
  },
  'phrma_data-alls_county_current': {
    name: 'medicare adherence, by county',
    source_id: 'phrma',
  },
  'phrma_brfss_data-alls_national_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, nationally',
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-alls_state_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by state',
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-race_and_ethnicity_national_current-with_age_adjust': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by race/ethnicity, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-age_national_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by age, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-sex_national_current': {
    name: 'Screening adherence for colorectal and lung cancers, by sex, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-insurance_status_national_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by insurance status, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-income_national_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by income, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-education_national_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by education, nationally',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-race_and_ethnicity_state_current-with_age_adjust': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by race/ethnicity, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-age_state_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by age, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-sex_state_current': {
    name: 'Screening adherence for colorectal and lung cancers, by sex, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-insurance_status_state_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by insurance status, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-income_state_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by income, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
  'phrma_brfss_data-education_state_current': {
    name: 'Screening adherence breast, prostate, lung, colorectal, and cervical cancers, by education, by state',
    contains_nh: true,
    source_id: 'phrma_brfss',
  },
}

export function isValidDatasetId(id: string): id is DatasetId {
  return id in DatasetMetadataMap
}
