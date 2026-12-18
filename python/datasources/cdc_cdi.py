"""
CDC U.S. Chronic Disease Indicators (CDI), state and national estimates from BRFSS.

Tables: `{alls,race_and_ethnicity,sex,age}_{state,national}_{current,historical}`. The alls tables
hold only CDI's Overall rows, with no demographic group column.

Indicators ingested:
- Lack of reliable transportation in the past 12 months among adults (`NMED06`, topic
  "Non-Medical Factors"), from the optional BRFSS Social Determinants and Health Equity module.

Source file:
`data/cdc_cdi/lack_reliable_transportation-state_national.csv`, downloaded from
https://data.cdc.gov/d/hksd-2xuw. To refresh, save the output of:
https://data.cdc.gov/resource/hksd-2xuw.csv?questionid=NMED06&$limit=50000

Notes:
- Rates use crude prevalence.
- Age-adjusted ratios (each race group's age-adjusted prevalence divided by the White, non-Hispanic
  age-adjusted prevalence in the same place) are computed from CDI's published age-adjusted
  prevalence, the same approach as `phrma_brfss.py`. They go only in the current race tables, which
  carry the `-with_age_adjust` suffix the frontend requests for race at state and national level.
- CDI footnote symbols:
  - `****` (denominator < 50 or relative standard error > 30%): suppressed, `_is_suppressed` True
  - `#` (module not used by the state or territory) and `*` (no data available): missing,
    `_is_suppressed` False
  - `##` (estimate is 0.0% because no cases were reported): a real 0.0 value
- Sex and age tables carry estimated counts and shares, the way AHR does for its BRFSS measures:
  each group's crude rate times its ACS adult population (`_estimated_total`), each group's share
  of the summed counts (`_pct_share`), and each group's share of the adult population
  (`cdi_18plus_population_pct`). Age uses each year's ACS population for CDI's three adult bins; sex
  uses the current ACS 18+ population, since ACS has no yearly adult population by sex. Shares are
  left null for any place and year where a group has no rate: summing only the groups present would
  inflate their shares while still totaling 100%. Race gets no shares: ACS reports adults by race
  only for groups that include Hispanic people (except White), while CDI's groups are non-Hispanic,
  which overstates the multiracial and AIAN denominators (#5475).
- Suppression is read from the crude rows that supply the rate; a group can be suppressed for crude
  and not age-adjusted prevalence (or the reverse). When the crude rate is suppressed the age-adjusted
  ratio is nulled too, so a ratio never appears beside a suppressed rate.
- States rotate the optional module, so a state can have 2022 data and no 2023 data (FL, KY, TN, TX,
  VT, WA and WY) or the reverse. The current tables hold each place's most recent year with data, so
  those seven states show 2022 values; CO, OR, PA and SD fielded the module in neither year and keep
  their latest, empty rows. The historical tables keep every year. Current tables keep
  `time_period`, so each row says which year it is from; the frontend's card footer derives its
  "data from" years from that column.
"""

from typing import Literal, cast
import numpy as np
import pandas as pd
from datasources.data_source import DataSource
from ingestion import dataset_utils, gcs_to_bq_util, merge_utils
from ingestion.het_types import GEO_TYPE
from ingestion.table_metadata import make_table_meta
from ingestion import standardized_columns as std_col
from ingestion.constants import CURRENT, HISTORICAL, NATIONAL_LEVEL, STATE_LEVEL, US_FIPS, Sex

CRUDE_PREVALENCE = "CRDPREV"
AGE_ADJUSTED_PREVALENCE = "AGEADJPREV"

SUPPRESSED_SYMBOL = "****"

# CDI question id to HET topic prefix
QUESTION_TO_PREFIX = {
    "NMED06": std_col.LACK_RELIABLE_TRANSPORTATION_PREFIX,
}

CDI_LOCATION_US = "59"

CDI_STRATIFICATION_CATEGORY_TO_DEMO = {
    "OVERALL": None,
    "RACE": std_col.RACE_OR_HISPANIC_COL,
    "SEX": std_col.SEX_COL,
    "AGE": std_col.AGE_COL,
}

CDI_RACE_TO_STANDARD = {
    "WHT": std_col.Race.WHITE_NH.value,
    "BLK": std_col.Race.BLACK_NH.value,
    "HIS": std_col.Race.HISP.value,
    "ASN": std_col.Race.ASIAN_NH.value,
    "AIAN": std_col.Race.AIAN_NH.value,
    "HAPI": std_col.Race.NHPI_NH.value,
    "MRC": std_col.Race.MULTI_NH.value,
}

CDI_SEX_TO_STANDARD = {
    "SEXM": Sex.MALE,
    "SEXF": Sex.FEMALE,
}

CDI_AGE_TO_STANDARD = {
    "AGE1844": "18-44",
    "AGE4564": "45-64",
    "AGE65P": "65+",
}

SOURCE_COLS = [
    "yearstart",
    "locationid",
    "questionid",
    "datavaluetypeid",
    "datavalue",
    "datavaluefootnotesymbol",
    "stratificationcategoryid1",
    "stratificationid1",
]

_TMP_AGE_ADJ_RATE = "tmp_age_adjusted_rate"

# overall rows only, one per place and year, with no demographic group column
ALLS = "alls"


class CDCCdiData(DataSource):
    DIRECTORY = "cdc_cdi"
    FILE_NAME = "lack_reliable_transportation-state_national.csv"

    @staticmethod
    def get_id():
        return "CDC_CDI_DATA"

    @staticmethod
    def get_table_name():
        return "cdc_cdi_data"

    def upload_to_gcs(self, gcs_bucket, **attrs):
        raise NotImplementedError("upload_to_gcs should not be called for CDCCdiData")

    def write_to_bq(self, dataset, gcs_bucket, **attrs):
        demo_type = self.get_attr(attrs, "demographic")
        geo_level = self.get_attr(attrs, "geographic")

        if demo_type not in (ALLS, std_col.RACE_OR_HISPANIC_COL, std_col.SEX_COL, std_col.AGE_COL):
            raise ValueError(f"Unsupported demographic for CDI: {demo_type}")
        if geo_level not in (STATE_LEVEL, NATIONAL_LEVEL):
            raise ValueError(f"Unsupported geographic level for CDI: {geo_level}")

        source_df = self.load_source_df()
        df = self.generate_breakdown_df(source_df, demo_type, geo_level)
        prefixes = list(QUESTION_TO_PREFIX.values())
        # the adult population columns are a topic of their own, present only in sex and age tables
        table_prefixes = prefixes + [std_col.CDI_18PLUS_POPULATION_PREFIX]
        is_race = demo_type == std_col.RACE_OR_HISPANIC_COL

        for time_view in (CURRENT, HISTORICAL):
            if time_view == CURRENT:
                df_for_bq, col_types = get_most_recent_by_place_df_and_cols(df, prefixes)
                # places keep different years, so each topic reports the range they span
                table_meta = make_table_meta(dataset_utils.topic_time_periods(df_for_bq, table_prefixes))
            else:
                df_for_bq, col_types, table_meta = dataset_utils.get_timeview_df_and_cols(df, time_view, table_prefixes)
            df_for_bq = self.sort_df(df_for_bq, demo_type)
            if is_race:
                df_for_bq = df_for_bq.drop(columns=[std_col.RACE_CATEGORY_ID_COL])
                col_types.pop(std_col.RACE_CATEGORY_ID_COL)

            table_id = gcs_to_bq_util.make_bq_table_id(
                demo_type, geo_level, time_view, has_age_adjust_suffix=(is_race and time_view == CURRENT)
            )
            gcs_to_bq_util.add_df_to_bq(df_for_bq, dataset, table_id, column_types=col_types, table_meta=table_meta)

    def load_source_df(self) -> pd.DataFrame:
        df = gcs_to_bq_util.load_csv_as_df_from_data_dir(
            self.DIRECTORY,
            self.FILE_NAME,
            dtype={"yearstart": str, "locationid": str, "datavaluefootnotesymbol": str},
            usecols=SOURCE_COLS,
        )
        df["datavaluefootnotesymbol"] = df["datavaluefootnotesymbol"].fillna("")
        df = df.rename(columns={"yearstart": std_col.TIME_PERIOD_COL})
        df[std_col.STATE_FIPS_COL] = df["locationid"].replace({CDI_LOCATION_US: US_FIPS})
        return df

    def generate_breakdown_df(self, source_df: pd.DataFrame, demo_type: str, geo_level: str) -> pd.DataFrame:
        """Returns one row per place, year and demographic group (plus the All group), with each
        topic's crude rate, its suppression flag and, for race, its age-adjusted ratio."""

        if geo_level == NATIONAL_LEVEL:
            df = source_df[source_df[std_col.STATE_FIPS_COL] == US_FIPS]
        else:
            df = source_df[source_df[std_col.STATE_FIPS_COL] != US_FIPS]

        demo_categories = [
            category for category, demo in CDI_STRATIFICATION_CATEGORY_TO_DEMO.items() if demo in (None, demo_type)
        ]
        df = df[df["stratificationcategoryid1"].isin(demo_categories)].copy()

        id_cols = [std_col.TIME_PERIOD_COL, std_col.STATE_FIPS_COL]
        if demo_type != ALLS:
            demo_col = std_col.RACE_CATEGORY_ID_COL if demo_type == std_col.RACE_OR_HISPANIC_COL else demo_type
            group_map = {
                std_col.RACE_OR_HISPANIC_COL: CDI_RACE_TO_STANDARD,
                std_col.SEX_COL: CDI_SEX_TO_STANDARD,
                std_col.AGE_COL: CDI_AGE_TO_STANDARD,
            }[demo_type]
            all_value = std_col.Race.ALL.value if demo_type == std_col.RACE_OR_HISPANIC_COL else std_col.ALL_VALUE
            df[demo_col] = df["stratificationid1"].map({**group_map, "OVR": all_value})
            id_cols.append(demo_col)

        topic_dfs = []
        for question_id, prefix in QUESTION_TO_PREFIX.items():
            topic_df = df[df["questionid"] == question_id]
            rate_col = f"{prefix}_{std_col.PCT_RATE_SUFFIX}"
            suppressed_col = f"{rate_col}_{std_col.IS_SUPPRESSED_SUFFIX}"

            crude_df = topic_df[topic_df["datavaluetypeid"] == CRUDE_PREVALENCE][
                id_cols + ["datavalue", "datavaluefootnotesymbol"]
            ].rename(columns={"datavalue": rate_col})

            # tri-state flag, matching cdc_miovd: True suppressed, False missing, NaN when a rate exists
            crude_df[suppressed_col] = np.nan
            crude_df[suppressed_col] = crude_df[suppressed_col].astype(object)
            rate_is_null = crude_df[rate_col].isna()
            is_suppressed_symbol = crude_df["datavaluefootnotesymbol"] == SUPPRESSED_SYMBOL
            crude_df.loc[rate_is_null & is_suppressed_symbol, suppressed_col] = True
            crude_df.loc[rate_is_null & ~is_suppressed_symbol, suppressed_col] = False
            crude_df = crude_df.drop(columns=["datavaluefootnotesymbol"])

            if demo_type == std_col.RACE_OR_HISPANIC_COL:
                age_adj_df = topic_df[topic_df["datavaluetypeid"] == AGE_ADJUSTED_PREVALENCE][
                    id_cols + ["datavalue"]
                ].rename(columns={"datavalue": _TMP_AGE_ADJ_RATE})
                crude_df = pd.merge(crude_df, age_adj_df, how="left", on=id_cols)
                crude_df = add_age_adjusted_ratio(crude_df, prefix)
                # no ratio beside a suppressed rate, even when CDI kept the age-adjusted estimate
                ratio_col = f"{prefix}_{std_col.RATIO_AGE_ADJUSTED_SUFFIX}"
                crude_df.loc[crude_df[suppressed_col].eq(True), ratio_col] = np.nan

            topic_dfs.append(crude_df)

        df = merge_utils.merge_dfs_list(topic_dfs, id_cols)
        df = merge_utils.merge_state_ids(df)

        if demo_type in (std_col.SEX_COL, std_col.AGE_COL):
            df = add_share_cols(df, cast(Literal["sex", "age"], demo_type), cast(GEO_TYPE, geo_level), len(group_map))

        if demo_type == std_col.RACE_OR_HISPANIC_COL:
            std_col.add_race_columns_from_category_id(df)

        return df

    def sort_df(self, df: pd.DataFrame, demo_type: str) -> pd.DataFrame:
        demo_col = std_col.RACE_CATEGORY_ID_COL if demo_type == std_col.RACE_OR_HISPANIC_COL else demo_type
        sort_cols = [col for col in (std_col.TIME_PERIOD_COL, std_col.STATE_FIPS_COL, demo_col) if col in df.columns]
        return df.sort_values(sort_cols).reset_index(drop=True)


def add_share_cols(
    df: pd.DataFrame, demo_type: Literal["sex", "age"], geo_level: GEO_TYPE, group_count: int
) -> pd.DataFrame:
    """Adds each topic's `_estimated_total` and `_pct_share`, plus the adult population's count and
    share, for a sex or age breakdown. Every one is null for a place and year where any group lacks
    a rate, since shares of an incomplete set of groups would still total 100%."""

    if demo_type == "age":
        # CDI's three age bins are themselves ACS age groups, so each year's population fits exactly
        df = merge_utils.merge_yearly_pop_numbers(df, demo_type, geo_level)
        df = df.drop(columns=[std_col.POPULATION_PCT_COL]).rename(
            columns={std_col.POPULATION_COL: std_col.CDI_18PLUS_POPULATION_RAW}
        )
    else:
        df, pop_col = merge_utils.merge_intersectional_pop(df, geo_level, demo_type, age_specific_group="18+")
        df = df.rename(columns={pop_col: std_col.CDI_18PLUS_POPULATION_RAW})

    rate_to_raw = {
        f"{prefix}_{std_col.PCT_RATE_SUFFIX}": f"{prefix}_{std_col.RAW_SUFFIX}"
        for prefix in QUESTION_TO_PREFIX.values()
    }
    raw_to_share = {
        raw_col: raw_col.replace(std_col.RAW_SUFFIX, std_col.PCT_SHARE_SUFFIX) for raw_col in rate_to_raw.values()
    }
    df = dataset_utils.generate_estimated_total_col(df, std_col.CDI_18PLUS_POPULATION_RAW, rate_to_raw)
    df = dataset_utils.generate_pct_share_col_of_summed_alls(df, raw_to_share, demo_type)
    df = dataset_utils.generate_pct_share_col_of_summed_alls(
        df, {std_col.CDI_18PLUS_POPULATION_RAW: std_col.CDI_18PLUS_POPULATION_PCT}, demo_type
    )

    is_group = df[demo_type] != std_col.ALL_VALUE
    place_year = [df[std_col.TIME_PERIOD_COL], df[std_col.STATE_FIPS_COL]]
    any_topic_complete = pd.Series(False, index=df.index)
    for rate_col, raw_col in rate_to_raw.items():
        rated_groups = (is_group & df[rate_col].notna()).groupby(place_year).transform("sum")
        complete = rated_groups == group_count
        df.loc[~complete, [raw_col, raw_to_share[raw_col]]] = np.nan
        any_topic_complete |= complete
    df.loc[~any_topic_complete, [std_col.CDI_18PLUS_POPULATION_RAW, std_col.CDI_18PLUS_POPULATION_PCT]] = np.nan

    return df


def add_age_adjusted_ratio(df: pd.DataFrame, prefix: str) -> pd.DataFrame:
    """Adds `<prefix>_ratio_age_adjusted`: each race group's age-adjusted prevalence divided by the
    White, non-Hispanic age-adjusted prevalence for the same place and year. Null for the All group
    and wherever either age-adjusted value is suppressed or missing."""

    ratio_col = f"{prefix}_{std_col.RATIO_AGE_ADJUSTED_SUFFIX}"
    place_year = [std_col.TIME_PERIOD_COL, std_col.STATE_FIPS_COL]

    white_rates = df[df[std_col.RACE_CATEGORY_ID_COL] == std_col.Race.WHITE_NH.value][
        place_year + [_TMP_AGE_ADJ_RATE]
    ].rename(columns={_TMP_AGE_ADJ_RATE: "tmp_white_rate"})

    df = pd.merge(df, white_rates, how="left", on=place_year)
    df[ratio_col] = (df[_TMP_AGE_ADJ_RATE] / df["tmp_white_rate"]).round(2)
    df.loc[df[std_col.RACE_CATEGORY_ID_COL] == std_col.Race.ALL.value, ratio_col] = np.nan

    return df.drop(columns=[_TMP_AGE_ADJ_RATE, "tmp_white_rate"])


def get_most_recent_by_place_df_and_cols(df: pd.DataFrame, prefixes: list) -> tuple:
    """Returns the current-view frame and its BigQuery column types. Unlike
    `dataset_utils.get_timeview_df_and_cols`, which keeps only the single latest year, each place
    keeps its own most recent year that has data: the latest year in which any of its rows has a rate
    or a suppression flag of True. A place with no such year keeps its latest year, so its missing
    rows still say "No data" rather than vanishing."""

    rate_cols = [f"{prefix}_{std_col.PCT_RATE_SUFFIX}" for prefix in prefixes]
    suppressed_cols = [f"{col}_{std_col.IS_SUPPRESSED_SUFFIX}" for col in rate_cols]

    has_data = df[rate_cols].notna().any(axis=1) | df[suppressed_cols].eq(True).any(axis=1)
    years_with_data = df[has_data].groupby(std_col.STATE_FIPS_COL)[std_col.TIME_PERIOD_COL].max()
    latest_years = df.groupby(std_col.STATE_FIPS_COL)[std_col.TIME_PERIOD_COL].max()
    chosen_year = years_with_data.reindex(latest_years.index).fillna(latest_years)

    df = df[df[std_col.TIME_PERIOD_COL] == df[std_col.STATE_FIPS_COL].map(chosen_year)].copy()

    historical_only_cols = [
        col for col in df.columns if std_col.ends_with_suffix_from_list(col, std_col.SUFFIXES_HISTORICAL_TIME_VIEWS)
    ]
    # time_period stays: unlike most current tables, rows here can come from different years
    df = df.drop(columns=historical_only_cols)
    df = id_cols_first(df)

    return df, dataset_utils.build_bq_col_types(df)


def id_cols_first(df: pd.DataFrame) -> pd.DataFrame:
    """Orders columns as the shared time view helpers do: place and group ids, then metrics."""
    metric_suffixes = std_col.SUFFIXES + [std_col.IS_SUPPRESSED_SUFFIX]
    is_metric = [std_col.ends_with_suffix_from_list(col, metric_suffixes) for col in df.columns]
    id_cols = [col for col, metric in zip(df.columns, is_metric) if not metric]
    if std_col.STATE_NAME_COL in id_cols:
        id_cols.remove(std_col.STATE_NAME_COL)
        id_cols.insert(id_cols.index(std_col.STATE_FIPS_COL) + 1, std_col.STATE_NAME_COL)
    return df[id_cols + [col for col, metric in zip(df.columns, is_metric) if metric]]
