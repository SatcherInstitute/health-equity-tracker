import numpy as np
import pandas as pd
from typing import List, cast
from datasources.data_source import DataSource
from ingestion import gcs_to_bq_util
from ingestion import standardized_columns as std_col
from ingestion.constants import CURRENT, Sex, HISTORICAL
from ingestion.dataset_utils import (
    generate_estimated_total_col,
    generate_pct_rel_inequity_col,
    generate_pct_share_col_of_summed_alls,
    get_timeview_df_and_cols,
)
from ingestion.graphql_ahr_utils import (
    graphql_response_to_dataframe,
    fetch_ahr_data_from_graphql,
    AHR_BASE_MEASURES_TO_RATES_MAP,
    AHR_MEASURES_TO_RATES_MAP_18PLUS,
    AHR_MEASURES_TO_RATES_MAP_ALL_AGES,
    AHR_MEASURES_TO_RATES_MAP_BIRTH_OUTCOMES,
    AHR_MEASURES_TO_RATES_MAP_MATERNAL_ALLS_ONLY,
    PCT_RATE_TO_PER_100K_TOPICS,
    PER_10K_TO_PER_100K_TOPICS,
    PER_1K_TO_PER_100K_TOPICS,
    ZERO_MEANS_SUPPRESSED_TOPIC_YEARS,
    AHR_KNOWN_BAD_VALUES,
    AHR_IS_SUPPRESSED,
)  # type: ignore
from ingestion.het_types import (
    DEMOGRAPHIC_TYPE,
    GEO_TYPE,
    SEX_RACE_AGE_TYPE,
    SEX_RACE_ETH_AGE_TYPE,
    TOPIC_CATEGORY_TYPE,
)

# type: ignore
from ingestion.merge_utils import merge_state_ids, merge_yearly_pop_numbers, merge_intersectional_pop

# String constants from AHR source data
AHR_MEASURE = "measure"
AHR_VALUE = "value"
LAST_COMPLETE_DATA_YEAR = 2022

# Topics kept past LAST_COMPLETE_DATA_YEAR. AHR publishes maternity care desert only from 2023,
# so the cap would drop it entirely. These are alls-only and rate-only, so their later rows need
# no population and do not move the most recent year of any other topic.
TOPICS_EXEMPT_FROM_LAST_COMPLETE_DATA_YEAR = list(AHR_MEASURES_TO_RATES_MAP_MATERNAL_ALLS_ONLY.values())

AGE_GROUPS_TO_STANDARD = {
    "Ages 15-24": "15-24",
    "Ages 18-24": "18-24",
    "Ages 18-44": "18-44",
    "Ages 25-34": "25-34",
    "Ages 35-44": "35-44",
    "Ages 45-54": "45-54",
    "Ages 45-64": "45-64",
    "Ages 55-64": "55-64",
    "Age 65+": "65+",
    "Ages 65-74": "65-74",
    "Ages 75-84": "75-84",
    "Age 85+": "85+",
    # Severe maternal morbidity reproductive-age buckets (AHR measures 18030-18034).
    # AHR names measure 18030 "Severe Maternal Morbidity - Age >20", but it is the
    # under-20 bucket: its AHR population is "Age <20" and the other four buckets
    # already cover ages 20 and up. AHR's earlier name for it is kept as well.
    "Age >20": "<20",
    "Age Less Than 20 Years": "<20",
    "Ages 20-24": "20-24",
    "Ages 25-29": "25-29",
    "Ages 30-34": "30-34",
    "Age 35+": "35+",
    # Mother's age at delivery for the birth-outcome measures. AHR spells these
    # "Mother Age X" for infant mortality and "Mother Ages X" for low birth weight.
    "Mother Age 15-19": "15-19",
    "Mother Age 20-24": "20-24",
    "Mother Age 25-29": "25-29",
    "Mother Age 30-34": "30-34",
    "Mother Age 35-39": "35-39",
    "Mother Age 40-44": "40-44",
    "Mother Ages 15-19": "15-19",
    "Mother Ages 20-24": "20-24",
    "Mother Ages 25-29": "25-29",
    "Mother Ages 30-34": "30-34",
    "Mother Ages 35-39": "35-39",
    "Mother Ages 40-44": "40-44",
}

# AHR reports its 18+ measures against these three non-overlapping adult buckets.
# Every other age group either subdivides one of them ("25-34", "65-74") or spans
# minors ("15-24"), so summing across all age rows would double count.
ADULT_AGE_GROUPS_18PLUS = ["18-44", "45-64", "65+"]

RACE_GROUPS_TO_STANDARD = {
    "American Indian/Alaska Native": std_col.Race.AIAN_NH.value,
    "Asian": std_col.Race.ASIAN_NH.value,
    "Asian/Pacific Islander": std_col.Race.API_NH.value,
    "Black": std_col.Race.BLACK_NH.value,
    "Hispanic": std_col.Race.HISP.value,
    "Hawaiian/Pacific Islander": std_col.Race.NHPI_NH.value,
    "Other Race": std_col.Race.OTHER_STANDARD_NH.value,
    "White": std_col.Race.WHITE_NH.value,
    "Multiracial": std_col.Race.MULTI_NH.value,
    "All": std_col.Race.ALL.value,
}

AHR_AGE_GROUPS = list(AGE_GROUPS_TO_STANDARD.keys())
AHR_RACE_GROUPS = list(RACE_GROUPS_TO_STANDARD.keys())
AHR_SEX_GROUPS = [Sex.FEMALE, Sex.MALE]

RATE_TO_RAW_18PLUS_MAP = {
    rate_col: f"{std_col.extract_prefix(rate_col)}_{std_col.RAW_SUFFIX}"
    for rate_col in AHR_MEASURES_TO_RATES_MAP_18PLUS.values()
}

RATE_TO_RAW_ALL_AGES_MAP = {
    rate_col: f"{std_col.extract_prefix(rate_col)}_{std_col.RAW_SUFFIX}"
    for rate_col in AHR_MEASURES_TO_RATES_MAP_ALL_AGES.values()
}

RAW_TO_SHARE_ALL_AGES_MAP = {
    raw_col: f"{std_col.extract_prefix(raw_col)}_{std_col.PCT_SHARE_SUFFIX}"
    for raw_col in RATE_TO_RAW_ALL_AGES_MAP.values()
}

RAW_TO_SHARE_18PLUS_MAP = {
    raw_col: f"{std_col.extract_prefix(raw_col)}_{std_col.PCT_SHARE_SUFFIX}"
    for raw_col in RATE_TO_RAW_18PLUS_MAP.values()
}


class GraphQlAHRData(DataSource):
    def __init__(self) -> None:
        self.intersectional_pop_cols: List[str] = []

    @staticmethod
    def get_id():
        return "GRAPHQL_AHR_DATA"

    @staticmethod
    def get_table_name():
        return "graphql_ahr_data"

    def upload_to_gcs(self, _, **attrs):
        raise NotImplementedError("upload_to_gcs should not be called for AHRData")

    def write_to_bq(self, dataset, gcs_bucket, write_local_instead_of_bq=False, **attrs):
        demographic = self.get_attr(attrs, "demographic")
        geo_level = self.get_attr(attrs, "geographic")
        category: TOPIC_CATEGORY_TYPE = self.get_attr(attrs, "category")  # type: ignore
        response_data = fetch_ahr_data_from_graphql(demographic, geo_level, category)
        df = graphql_response_to_dataframe(response_data)
        df = self.generate_breakdown_df(demographic, geo_level, df)

        for time_view in [CURRENT, HISTORICAL]:
            table_id = gcs_to_bq_util.make_bq_table_id(demographic, geo_level, time_view, category_prefix=category)
            topic_prefixes = [
                std_col.extract_prefix(rate_col)
                for rate_col in AHR_BASE_MEASURES_TO_RATES_MAP.values()
                if rate_col in df.columns
            ]
            topic_prefixes.append("ahr")
            df = _drop_years_after_last_complete(df)
            df_for_bq, col_types, table_meta = get_timeview_df_and_cols(df, time_view, topic_prefixes)
            first_two_columns = df_for_bq.columns[:2].tolist()
            df_for_bq = df_for_bq.sort_values(by=first_two_columns, ascending=True).reset_index(drop=True)
            gcs_to_bq_util.add_df_to_bq(df_for_bq, dataset, table_id, column_types=col_types, table_meta=table_meta)

    def generate_breakdown_df(self, breakdown: DEMOGRAPHIC_TYPE, geo_level: GEO_TYPE, df: pd.DataFrame):
        breakdown_df = parse_raw_data(df, breakdown)
        breakdown_df = self.post_process(breakdown_df, breakdown, geo_level)

        return breakdown_df

    def post_process(self, df: pd.DataFrame, demographic: DEMOGRAPHIC_TYPE, geo_level: GEO_TYPE):
        """
        Post-processes a DataFrame containing demographic data.

        Args:
        - df (pd.DataFrame): The DataFrame containing the raw demographic data.
        - demographic (DEMOGRAPHIC_TYPE): The type of demographic to be standardized.
        - geo_level (GEO_TYPE): The geographic level of the data.

        Returns:
        - pd.DataFrame: A processed DataFrame containing the post-processed data.

        This function performs the following steps:
        - Standardizes race breakdowns (age breakdowns are standardized earlier, in parse_raw_data).
        - Merges state IDs with the DataFrame.
        - Merges yearly population numbers based on the demographic and geographic level.
        - Merges intersection population col for adult populations for race and sex breakdowns.
        - Adds estimated total columns based on specified mappings.
        - Generates percentage share (of summed groups) columns.
        - Sorts the DataFrame by state FIPS code and time period in descending order.
        - Converts the `time_period` column to datetime and filters data up to the year 2021.
        """
        breakdown_df = df.copy()

        # Standardize demographic breakdowns (age is already standardized in parse_raw_data)
        if demographic == std_col.RACE_OR_HISPANIC_COL:
            breakdown_df = breakdown_df.rename(columns={std_col.RACE_OR_HISPANIC_COL: std_col.RACE_CATEGORY_ID_COL})
            breakdown_df = breakdown_df.replace(to_replace=RACE_GROUPS_TO_STANDARD)  # type: ignore[arg-type]

        pop_breakdown = cast(
            SEX_RACE_AGE_TYPE, std_col.RACE_COL if demographic == std_col.RACE_OR_HISPANIC_COL else demographic
        )
        share_demo = cast(
            SEX_RACE_ETH_AGE_TYPE,
            std_col.RACE_OR_HISPANIC_COL if demographic == std_col.RACE_OR_HISPANIC_COL else demographic,
        )

        breakdown_df = merge_state_ids(breakdown_df)

        # merge general population by primary demographic
        breakdown_df = merge_yearly_pop_numbers(breakdown_df, pop_breakdown, geo_level)

        # all ages counts
        rate_to_raw_map_all_ages = {
            rate_col: raw_col
            for rate_col, raw_col in RATE_TO_RAW_ALL_AGES_MAP.items()
            if rate_col in breakdown_df.columns
        }

        # 18+ metrics - All other metrics
        rate_to_raw_18plus = {
            rate_col: raw_col
            for rate_col, raw_col in RATE_TO_RAW_18PLUS_MAP.items()
            if rate_col in breakdown_df.columns
        }

        # Apply estimated total calculations for both types of metrics using general population
        breakdown_df = generate_estimated_total_col(breakdown_df, std_col.POPULATION_COL, rate_to_raw_map_all_ages)
        breakdown_df = generate_estimated_total_col(breakdown_df, std_col.POPULATION_COL, rate_to_raw_18plus)

        if demographic in [std_col.RACE_OR_HISPANIC_COL, std_col.RACE_COL]:
            std_col.add_race_columns_from_category_id(breakdown_df)

        # all ages share cols
        raw_to_share_all_ages_map = {
            raw_col: share_col
            for raw_col, share_col in RAW_TO_SHARE_ALL_AGES_MAP.items()
            if raw_col in breakdown_df.columns
        }

        raw_to_share_18plus = {
            raw_col: share_col
            for raw_col, share_col in RAW_TO_SHARE_18PLUS_MAP.items()
            if raw_col in breakdown_df.columns
        }

        # generate percent share columns for both sets of metrics using general-population counts.
        # For race/sex breakdowns the 18+ shares are recomputed below against 18+ pop counts,
        # so this first pass is only authoritative for age breakdowns.
        breakdown_df = generate_pct_share_col_of_summed_alls(breakdown_df, raw_to_share_all_ages_map, share_demo)
        breakdown_df = generate_pct_share_col_of_summed_alls(breakdown_df, raw_to_share_18plus, share_demo)

        ahr_pop18plus_col = std_col.AHR_18PLUS_POPULATION_RAW
        ahr_pop_18plus_pct_col = std_col.AHR_18PLUS_POPULATION_PCT

        # build the 18+ population count and share cols; sex needs an intersectional
        # merge to get them, age can derive them from the adult buckets it already has.
        # Race gets none, as in cdc_cdi: there is no adult population by race that matches
        # AHR's non-Hispanic groups yet, so its 18+ counts, shares and inequity would be
        # wrong (#5476). Suicide is all ages and keeps its shares.
        if demographic == std_col.RACE_OR_HISPANIC_COL:
            adult_derived_cols = [*RAW_TO_SHARE_18PLUS_MAP.keys(), *RAW_TO_SHARE_18PLUS_MAP.values()]
            breakdown_df = breakdown_df.drop(columns=[col for col in adult_derived_cols if col in breakdown_df.columns])

        elif demographic != std_col.AGE_COL:

            breakdown_df, pop_18plus_col = merge_intersectional_pop(
                breakdown_df, geo_level, demographic, age_specific_group="18+"
            )

            rate_to_raw_18plus_map = {
                rate_col: raw_col
                for rate_col, raw_col in RATE_TO_RAW_18PLUS_MAP.items()
                if rate_col in breakdown_df.columns
            }

            breakdown_df = generate_estimated_total_col(
                breakdown_df,
                pop_18plus_col,
                # topics that are 18+ only
                rate_to_raw_18plus_map,
            )

            # all columns need to be provider-specific for the frontend
            # save the generated intersectional population column for later use writing to bq
            breakdown_df = breakdown_df.rename(columns={pop_18plus_col: ahr_pop18plus_col})
            self.intersectional_pop_cols.append(ahr_pop18plus_col)

            # Recompute 18+ pct_share using 18+ population counts as the denominator so numerator
            # and denominator are on the same population basis. Overwrites the general-pop first pass above.
            raw_to_share_18plus_map = {
                raw_col: share_col
                for raw_col, share_col in RAW_TO_SHARE_18PLUS_MAP.items()
                if raw_col in breakdown_df.columns
            }

            breakdown_df = generate_pct_share_col_of_summed_alls(breakdown_df, raw_to_share_18plus_map, share_demo)

            # Compute the 18+ population share using the same summed-alls method so it matches
            # the pct_share numerator basis for 18+ metrics. This gives a statistically consistent
            # denominator for pct_rel_inequity on race/sex 18+ topics, and surfaces in _current
            # tables for the frontend pop-share comparison bars.
            # Group rows that carry only birth-outcome topics are left out of that sum: they would
            # shrink every other group's share and skew the inequity of the topics compared to it.
            breakdown_df[ahr_pop18plus_col] = breakdown_df[ahr_pop18plus_col].mask(
                _rows_with_only_birth_outcome_topics(breakdown_df, share_demo)
            )
            breakdown_df = generate_pct_share_col_of_summed_alls(
                breakdown_df, {ahr_pop18plus_col: ahr_pop_18plus_pct_col}, share_demo
            )

        else:
            # For an age breakdown each adult bucket's 18+ population is its own population.
            # See ADULT_AGE_GROUPS_18PLUS for why finer buckets are excluded.
            breakdown_df[ahr_pop18plus_col] = breakdown_df[std_col.POPULATION_COL].where(
                breakdown_df[std_col.AGE_COL].isin(ADULT_AGE_GROUPS_18PLUS)
            )

            breakdown_df = generate_pct_share_col_of_summed_alls(
                breakdown_df, {ahr_pop18plus_col: ahr_pop_18plus_pct_col}, share_demo
            )

        # need unique pop col names per provider
        breakdown_df = breakdown_df.rename(
            columns={
                std_col.POPULATION_COL: std_col.AHR_POPULATION_RAW,
                std_col.POPULATION_PCT_COL: std_col.AHR_POPULATION_PCT,
            }
        )

        share_18plus_cols = set(RAW_TO_SHARE_18PLUS_MAP.values())
        all_share_cols = {
            **RAW_TO_SHARE_ALL_AGES_MAP,
            **RAW_TO_SHARE_18PLUS_MAP,
        }
        for share_col in all_share_cols.values():
            if share_col not in breakdown_df.columns:
                continue
            prefix = std_col.extract_prefix(share_col)
            inequity_col = f"{prefix}_{std_col.PCT_REL_INEQUITY_SUFFIX}"
            # Use the 18+ pop share as denominator for 18+ metrics so numerator and
            # denominator are on the same population basis.
            pop_col = ahr_pop_18plus_pct_col if share_col in share_18plus_cols else std_col.AHR_POPULATION_PCT
            breakdown_df = generate_pct_rel_inequity_col(breakdown_df, share_col, pop_col, inequity_col)

        breakdown_df = breakdown_df.sort_values(
            by=[std_col.STATE_FIPS_COL, std_col.TIME_PERIOD_COL], ascending=[True, False]
        )

        if demographic == std_col.RACE_OR_HISPANIC_COL:
            breakdown_df = breakdown_df.drop(columns=[std_col.RACE_CATEGORY_ID_COL])

        return breakdown_df


def _drop_years_after_last_complete(df: pd.DataFrame) -> pd.DataFrame:
    """
    Drops data after LAST_COMPLETE_DATA_YEAR, except for TOPICS_EXEMPT_FROM_LAST_COMPLETE_DATA_YEAR.
    Later rows keep only the exempt topics' columns (every other metric and population column is
    blanked), and rows left with no exempt data, value or suppression flag, are dropped.
    """
    exempt_cols = [col for col in TOPICS_EXEMPT_FROM_LAST_COMPLETE_DATA_YEAR if col in df.columns]
    is_later_year = df[std_col.TIME_PERIOD_COL].astype(int) > LAST_COMPLETE_DATA_YEAR
    if not exempt_cols:
        return df[~is_later_year]

    df = df.copy()
    exempt_flag_cols = [f"{col}_{std_col.IS_SUPPRESSED_SUFFIX}" for col in exempt_cols]
    capped_cols = [
        col
        for col in df.columns
        if std_col.ends_with_suffix_from_list(col, std_col.SUFFIXES + [std_col.IS_SUPPRESSED_SUFFIX])
        and col not in exempt_cols + exempt_flag_cols
    ]
    df.loc[is_later_year, capped_cols] = float("nan")
    present_flag_cols = [col for col in exempt_flag_cols if col in df.columns]
    has_exempt_data = df[exempt_cols].notna().any(axis=1) | df[present_flag_cols].eq(True).any(axis=1)
    return df[~is_later_year | has_exempt_data]


def _rows_with_only_birth_outcome_topics(df: pd.DataFrame, demo_col: str) -> pd.Series:
    """
    Flags the demographic group rows (not the "All" rows) whose only data comes from the
    rate-only birth-outcome topics (see AHR_MEASURES_TO_RATES_MAP_BIRTH_OUTCOMES). AHR
    reports those for groups, years and states that no adult measure covers, and such a
    row must not count toward the 18+ population summed across groups.

    Any new rate-only topic should be masked here too. Severe maternal morbidity is rate-only
    and adds such rows by race (it is the only measure reporting "Other Race" in some
    state-years); that matters again once race regains adult population shares (#5476).
    """
    birth_outcome_cols = set(AHR_MEASURES_TO_RATES_MAP_BIRTH_OUTCOMES.values())
    other_topic_cols = [
        rate_col
        for rate_col in AHR_BASE_MEASURES_TO_RATES_MAP.values()
        if rate_col in df.columns and rate_col not in birth_outcome_cols
    ]
    is_group_row = df[demo_col] != std_col.ALL_VALUE
    if not other_topic_cols:
        return is_group_row
    return is_group_row & df[other_topic_cols].isna().all(axis=1)


def parse_raw_data(df: pd.DataFrame, breakdown_col: DEMOGRAPHIC_TYPE):
    """
    Parses raw data in a DataFrame to extract breakdown information and create a pivot table.

    Args:
    - df (pd.DataFrame): The DataFrame containing the raw data.
    - breakdown_col (DEMOGRAPHIC_TYPE): The name of the column where the breakdown information will be placed.

    Returns:
    - pd.DataFrame: A pivot table DataFrame containing the parsed and aggregated data.

    This function iterates over topics in the AHR_BASE_MEASURES_TO_RATES_MAP dictionary, extracts breakdown
    information from the AHR_MEASURE column, sets the measure type, and pivots the DataFrame to
    create a summary table. It also converts values to per 100,000 if necessary and sorts the
    resulting DataFrame by time period in descending order.
    """
    breakdown_df = df.copy()

    # Matched on AHR's raw measure names, so this runs before the loop renames them
    for measure, time_period, state in AHR_KNOWN_BAD_VALUES:
        is_bad = (
            (breakdown_df[AHR_MEASURE] == measure)
            & (breakdown_df[std_col.TIME_PERIOD_COL] == time_period)
            & (breakdown_df[std_col.STATE_POSTAL_COL] == state)
        )
        breakdown_df.loc[is_bad, AHR_VALUE] = float("nan")

    for ahr_topic, ahr_measure_type in AHR_BASE_MEASURES_TO_RATES_MAP.items():
        # Check if the ahr topic, e.g Asthma, is present in the `Measure` column
        is_topic_present = breakdown_df[AHR_MEASURE].str.contains(ahr_topic, regex=False)

        # Extracts the breakdown from the AHR_MEASURE column and places it in the 'breakdown_col'
        breakdown_df.loc[is_topic_present, breakdown_col] = (
            breakdown_df.loc[is_topic_present, AHR_MEASURE].str.replace(ahr_topic, "", regex=False).str.strip(" - ")
        )

        # Fills any empty breakdown_col rows with the 'ALL' value
        breakdown_df.loc[breakdown_df[breakdown_col].isin(["", "Past Year"]), breakdown_col] = std_col.ALL_VALUE

        # Set measure type for the topics
        breakdown_df.loc[is_topic_present, AHR_MEASURE] = ahr_measure_type

        if ahr_topic in PCT_RATE_TO_PER_100K_TOPICS:
            breakdown_df.loc[is_topic_present, AHR_VALUE] *= 1000

        if ahr_topic in PER_10K_TO_PER_100K_TOPICS:
            breakdown_df.loc[is_topic_present, AHR_VALUE] *= 10

        if ahr_topic in PER_1K_TO_PER_100K_TOPICS:
            breakdown_df.loc[is_topic_present, AHR_VALUE] *= 100

        if ahr_topic in ZERO_MEANS_SUPPRESSED_TOPIC_YEARS:
            is_suppressed = (
                is_topic_present
                & breakdown_df[AHR_VALUE].eq(0)
                & breakdown_df[std_col.TIME_PERIOD_COL].isin(ZERO_MEANS_SUPPRESSED_TOPIC_YEARS[ahr_topic])
            )
            breakdown_df.loc[is_suppressed, AHR_VALUE] = float("nan")
            breakdown_df.loc[is_suppressed, AHR_IS_SUPPRESSED] = True

    if breakdown_col == std_col.AGE_COL:
        # Standardize before pivoting. AHR spells the same bucket differently across
        # measures ("Ages 20-24", "Mother Age 20-24", "Mother Ages 20-24"), and each
        # spelling would otherwise pivot into its own duplicate row.
        breakdown_df[breakdown_col] = breakdown_df[breakdown_col].replace(AGE_GROUPS_TO_STANDARD)

    index_cols = [std_col.TIME_PERIOD_COL, std_col.STATE_POSTAL_COL, breakdown_col]
    pivot_df = breakdown_df.pivot_table(
        index=index_cols,
        columns=AHR_MEASURE,
        values=[AHR_VALUE, AHR_IS_SUPPRESSED],
        aggfunc="first",
    )
    rate_df = pivot_df[AHR_VALUE]
    suppressed_df = pivot_df[AHR_IS_SUPPRESSED].astype("boolean").fillna(False).astype(bool)
    suppressed_df = suppressed_df.reindex(columns=rate_df.columns, fill_value=False)

    # Keep a row if it has any value, or if any value was withheld: a group whose every
    # value is suppressed must still reach the frontend to be shown as suppressed.
    has_data = rate_df.notna().any(axis=1) | suppressed_df.any(axis=1)
    rate_df, suppressed_df = rate_df[has_data], suppressed_df[has_data]

    # Tri-state flag per rate: True when suppressed, False when the value is missing for any
    # other reason, and null when there is a value.
    flag_df = pd.DataFrame(index=rate_df.index)
    for rate_col in rate_df.columns:
        is_missing = rate_df[rate_col].isna()
        flag = pd.Series(np.nan, index=rate_df.index, dtype=object)
        flag[is_missing & suppressed_df[rate_col]] = True
        flag[is_missing & ~suppressed_df[rate_col]] = False
        flag_df[f"{rate_col}_{std_col.IS_SUPPRESSED_SUFFIX}"] = flag

    pivot_df = pd.concat([rate_df, flag_df], axis=1).reset_index()
    pivot_df.columns.name = None

    pivot_df = pivot_df.sort_values(by=std_col.TIME_PERIOD_COL, ascending=False)

    return pivot_df
