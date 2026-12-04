"""
CDC PLACES: Local Data for Better Health, county-level model-based estimates.

Measures ingested:
- Lack of reliable transportation in the past 12 months among adults (`LACKTRPT`)

Source file:
`data/cdc_places/lack_reliable_transportation-county.csv`, downloaded from the 2025 release
county dataset (https://data.cdc.gov/d/swc5-untb). To refresh, save the output of:
https://data.cdc.gov/resource/swc5-untb.csv?measureid=LACKTRPT&$limit=50000

Notes:
- Estimates are model-based (BRFSS plus Census/ACS inputs), one value per county; PLACES publishes
  no demographic breakdowns.
- PLACES only models counties in states that fielded the BRFSS Social Determinants and Health Equity
  module that year, so the 2025 release (2023 data) covers 39 states and DC. Counties in other states
  have no row and render as "No data".
- HET uses crude prevalence. Age-adjusted prevalence is also published but not ingested.
- The file's national row (location 59) is dropped; national values come from CDC CDI (`cdc_cdi.py`).
"""

import pandas as pd
from datasources.data_source import DataSource
from ingestion import dataset_utils, gcs_to_bq_util, merge_utils
from ingestion import standardized_columns as std_col
from ingestion.constants import COUNTY_LEVEL, CURRENT

CRUDE_PREVALENCE = "CrdPrv"

# PLACES measure id to HET topic prefix
MEASURE_TO_PREFIX = {
    "LACKTRPT": std_col.LACK_RELIABLE_TRANSPORTATION_PREFIX,
}


class CDCPlacesData(DataSource):
    DIRECTORY = "cdc_places"
    FILE_NAME = "lack_reliable_transportation-county.csv"

    @staticmethod
    def get_id():
        return "CDC_PLACES_DATA"

    @staticmethod
    def get_table_name():
        return "cdc_places_data"

    def upload_to_gcs(self, gcs_bucket, **attrs):
        raise NotImplementedError("upload_to_gcs should not be called for CDCPlacesData")

    def write_to_bq(self, dataset, gcs_bucket, **attrs):
        demo_type = self.get_attr(attrs, "demographic")
        geo_level = self.get_attr(attrs, "geographic")

        if demo_type != "alls" or geo_level != COUNTY_LEVEL:
            raise ValueError(f"PLACES only provides alls at county level, not {demo_type} at {geo_level}")

        df = self.generate_county_df()
        prefixes = list(MEASURE_TO_PREFIX.values())
        df, col_types = dataset_utils.get_timeview_df_and_cols(df, CURRENT, prefixes)
        df = df.sort_values(std_col.COUNTY_FIPS_COL).reset_index(drop=True)

        table_id = gcs_to_bq_util.make_bq_table_id(demo_type, geo_level, CURRENT)
        gcs_to_bq_util.add_df_to_bq(df, dataset, table_id, column_types=col_types)

    def generate_county_df(self) -> pd.DataFrame:
        source_df = gcs_to_bq_util.load_csv_as_df_from_data_dir(
            self.DIRECTORY,
            self.FILE_NAME,
            dtype={"locationid": str, "year": str},
            usecols=["year", "locationid", "measureid", "datavaluetypeid", "data_value"],
        )

        # county rows only (5-digit FIPS), crude prevalence only
        source_df = source_df[
            (source_df["locationid"].str.len() == 5) & (source_df["datavaluetypeid"] == CRUDE_PREVALENCE)
        ]

        measure_dfs = []
        for measure_id, prefix in MEASURE_TO_PREFIX.items():
            measure_df = source_df[source_df["measureid"] == measure_id]
            measure_df = measure_df.rename(
                columns={
                    "year": std_col.TIME_PERIOD_COL,
                    "locationid": std_col.COUNTY_FIPS_COL,
                    "data_value": f"{prefix}_{std_col.PCT_RATE_SUFFIX}",
                }
            )
            measure_dfs.append(measure_df.drop(columns=["measureid", "datavaluetypeid"]))

        df = merge_utils.merge_dfs_list(measure_dfs, [std_col.TIME_PERIOD_COL, std_col.COUNTY_FIPS_COL])
        df[std_col.STATE_FIPS_COL] = df[std_col.COUNTY_FIPS_COL].str[:2]
        df = merge_utils.merge_state_ids(df)
        df = merge_utils.merge_county_names(df)

        return df
