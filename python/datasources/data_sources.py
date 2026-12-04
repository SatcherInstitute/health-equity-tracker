from datasources.acs_condition import AcsCondition
from datasources.acs_population import ACSPopulation
from datasources.age_adjust_cdc_restricted import AgeAdjustCDCRestricted
from datasources.age_adjust_cdc_hiv import AgeAdjustCDCHiv
from datasources.bjs_incarceration import BJSIncarcerationData
from datasources.cawp import CAWPData
from datasources.cdc_cdi import CDCCdiData
from datasources.cdc_hiv import CDCHIVData
from datasources.cdc_hiv_black_women import CDCHIVBlackWomenData
from datasources.cdc_miovd import CDCMIOVDData
from datasources.cdc_places import CDCPlacesData
from datasources.cdc_restricted import CDCRestrictedData
from datasources.cdc_vaccination_county import CDCVaccinationCounty
from datasources.cdc_vaccination_national import CDCVaccinationNational
from datasources.cdc_wisqars import CDCWisqarsData
from datasources.cdc_wisqars_youth import CDCWisqarsYouthData
from datasources.cdc_wisqars_black_men import CDCWisqarsBlackMenData
from datasources.cdc_wonder import CdcWonderData
from datasources.census_pop_estimates import CensusPopEstimates
from datasources.chr import CHRData
from datasources.decia_2010_territory_population import Decia2010TerritoryPopulationData
from datasources.decia_2020_territory_population import Decia2020TerritoryPopulationData
from datasources.geo_context import GeoContext
from datasources.graphql_ahr import GraphQlAHRData
from datasources.kff_vaccination import KFFVaccination
from datasources.nci_cancer import NciCancerData
from datasources.phrma import PhrmaData
from datasources.phrma_brfss import PhrmaBrfssData
from datasources.maternal_mortality import MaternalMortalityData
from datasources.vera_incarceration_county import VeraIncarcerationCounty

# Map of data source ID to the class that implements the ingestion methods for
# that data source.
DATA_SOURCES_DICT = {
    AcsCondition.get_id(): AcsCondition(),
    ACSPopulation.get_id(): ACSPopulation(),
    AgeAdjustCDCRestricted.get_id(): AgeAdjustCDCRestricted(),
    AgeAdjustCDCHiv.get_id(): AgeAdjustCDCHiv(),
    BJSIncarcerationData.get_id(): BJSIncarcerationData(),
    CAWPData.get_id(): CAWPData(),
    CDCCdiData.get_id(): CDCCdiData(),
    CDCHIVData.get_id(): CDCHIVData(),
    CDCHIVBlackWomenData.get_id(): CDCHIVBlackWomenData(),
    CDCMIOVDData.get_id(): CDCMIOVDData(),
    CDCPlacesData.get_id(): CDCPlacesData(),
    CDCRestrictedData.get_id(): CDCRestrictedData(),
    CDCVaccinationCounty.get_id(): CDCVaccinationCounty(),
    CDCVaccinationNational.get_id(): CDCVaccinationNational(),
    CDCWisqarsData.get_id(): CDCWisqarsData(),
    CDCWisqarsYouthData.get_id(): CDCWisqarsYouthData(),
    CDCWisqarsBlackMenData.get_id(): CDCWisqarsBlackMenData(),
    CdcWonderData.get_id(): CdcWonderData(),
    CensusPopEstimates.get_id(): CensusPopEstimates(),
    CHRData.get_id(): CHRData(),
    Decia2010TerritoryPopulationData.get_id(): Decia2010TerritoryPopulationData(),
    Decia2020TerritoryPopulationData.get_id(): Decia2020TerritoryPopulationData(),
    GeoContext.get_id(): GeoContext(),
    GraphQlAHRData.get_id(): GraphQlAHRData(),
    KFFVaccination.get_id(): KFFVaccination(),
    NciCancerData.get_id(): NciCancerData(),
    PhrmaData.get_id(): PhrmaData(),  # cv, hiv, mental health
    PhrmaBrfssData.get_id(): PhrmaBrfssData(),  # cancer screenings
    MaternalMortalityData.get_id(): MaternalMortalityData(),
    VeraIncarcerationCounty.get_id(): VeraIncarcerationCounty(),
}
