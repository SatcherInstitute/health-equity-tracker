"""
CDC PLACES: Local Data for Better Health, county-level model-based estimates.

Measures ingested:
- Lack of reliable transportation in the past 12 months among adults (`LACKTRPT`)

Source files (newest release first), each saved from a PLACES county dataset with
`?measureid=LACKTRPT&$limit=50000`:
- `data/cdc_places/lack_reliable_transportation-county-2025_release.csv`: 2025 release, 2023 data
  (https://data.cdc.gov/resource/swc5-untb.csv)
- `data/cdc_places/lack_reliable_transportation-county-2024_release.csv`: 2024 release, 2022 data
  (https://data.cdc.gov/resource/fu4u-a9bh.csv)
When CDC publishes a new release, add its file to the front of `RELEASE_FILES`.

Notes:
- Estimates are model-based (BRFSS plus Census/ACS inputs), one value per county; PLACES publishes
  no demographic breakdowns.
- PLACES only models counties in states that fielded the optional BRFSS Social Determinants and
  Health Equity module that year, and states rotate the module: the 2025 release (2023 data) and the
  2024 release (2022 data) each cover 39 states and DC, but not the same ones. Each state takes all of
  its counties from the newest release that covers it, so FL, KY, TN, TX, VT, WA and WY show 2022
  values. Filling is by state, never county by county, so a state never mixes releases. Both releases report
  Connecticut by its 9 planning regions, which have no county shape in the frontend, so those rows
  draw as No data. CO, OR, PA and SD fielded the module in
  neither year and have no rows.
- The table keeps `time_period` (the data year, not the release year), so each row says which year
  it is from; the frontend's card footer derives its "data from" years from that column.
- HET uses crude prevalence. Age-adjusted prevalence is also published but not ingested.
- The file's national row (location 59) is dropped; national values come from CDC CDI (`cdc_cdi.py`).
"""

import pandas as pd
from datasources.cdc_cdi import id_cols_first
from datasources.data_source import DataSource
from ingestion.table_metadata import make_table_meta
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
    # newest release first
    RELEASE_FILES = [
        "lack_reliable_transportation-county-2025_release.csv",
        "lack_reliable_transportation-county-2024_release.csv",
    ]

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
        # rows already hold each state's most recent release, which differs by state, so this skips
        # the shared current view helper (it keeps only the single latest year) and keeps time_period
        df = id_cols_first(df)
        df = df.sort_values(std_col.COUNTY_FIPS_COL).reset_index(drop=True)
        col_types = dataset_utils.build_bq_col_types(df)

        table_id = gcs_to_bq_util.make_bq_table_id(demo_type, geo_level, CURRENT)
        # each topic spans the years its states' latest releases cover
        time_periods = dataset_utils.topic_time_periods(df, list(MEASURE_TO_PREFIX.values()))
        gcs_to_bq_util.add_df_to_bq(
            df, dataset, table_id, column_types=col_types, table_meta=make_table_meta(time_periods)
        )

    def load_release_df(self, file_name: str) -> pd.DataFrame:
        """Returns one release's county crude-prevalence rows."""
        df = gcs_to_bq_util.load_csv_as_df_from_data_dir(
            self.DIRECTORY,
            file_name,
            dtype={"locationid": str, "year": str},
            usecols=["year", "locationid", "measureid", "datavaluetypeid", "data_value"],
        )
        # county rows only (5-digit FIPS), crude prevalence only
        return df[(df["locationid"].str.len() == 5) & (df["datavaluetypeid"] == CRUDE_PREVALENCE)]

    def load_most_recent_by_state(self) -> pd.DataFrame:
        """Returns each state's counties from the newest release that covers that state."""
        release_dfs = []
        covered_states: set = set()
        for file_name in self.RELEASE_FILES:
            release_df = self.load_release_df(file_name)
            release_states = release_df["locationid"].str[:2]
            release_dfs.append(release_df[~release_states.isin(covered_states)])
            covered_states |= set(release_states)
        return pd.concat(release_dfs, ignore_index=True)

    def generate_county_df(self) -> pd.DataFrame:
        source_df = self.load_most_recent_by_state()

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
