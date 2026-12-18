from datasources.data_source import DataSource
import ingestion.standardized_columns as std_col
import pandas as pd
from ingestion.standardized_columns import Race
from ingestion import dataset_utils, gcs_to_bq_util
from ingestion.constants import NATIONAL_LEVEL, STATE_LEVEL, Sex, CURRENT
from ingestion.dataset_utils import (
    generate_per_100k_col,
    generate_pct_share_col_with_unknowns,
    generate_pct_share_col_without_unknowns,
)
from ingestion.merge_utils import merge_state_ids, merge_pop_numbers, merge_pop_numbers_for_year
from ingestion.bjs_utils import (
    standardize_table_2_df,
    standardize_table_10_df,
    standardize_table_13_df,
    standardize_table_23_df,
    standardize_appendix_table_2_df,
    standardize_jail_6,
    standardize_jail_7,
    cols_to_rows,
    keep_only_national,
    keep_only_states,
    BJS_DATA_TYPES,
    STANDARD_RACE_CODES,
    BJS_SEX_GROUPS,
    #
    BJS_JAIL_AGE_GROUPS,
    RAW_JAIL_COL,
    RAW_PRISON_COL,
    PRISON_PER_100K_COL,
    PRISON_PCT_SHARE_COL,
    JAIL_PCT_SHARE_COL,
    JAIL_PER_100K_COL,
    TOTAL_CHILDREN_COL,
    APPENDIX_PRISON_2,
    BJS_PRISONERS_ZIP,
    BJS_CENSUS_OF_JAILS_ZIP,
    BJS_CENSUS_OF_JAILS_CROPS,
    BJS_PRISONERS_CROPS,
    PRISON_2,
    PRISON_10,
    PRISON_13,
    PRISON_23,
    JAIL_6,
    JAIL_7,
    load_tables,
)


def generate_raw_breakdown(demo, geo_level, table_list):
    """
    Takes demographic type and geographic level, along with
     standardized dataframes representing specific tables
    from the BJS reports and returns a raw breakdown df
    with rows for each combo of place + demographic group,
    and columns for | RAW# PRISON | RAW# JAIL | "race" or "age" or "sex" | "state_name"

    Parameters:
        demo: string "age" | "race_or_ethnicity" | "sex" for breakdown to generate
        geo_level: string "national" | "state" for breakdown to generate
        table_list: list of specific data frames needed for breakdown

    Returns:
        df: with raw numbers by demographic group by geographic place(s)
    """

    if demo == std_col.AGE_COL and geo_level == NATIONAL_LEVEL:
        raise ValueError(
            "This function cannot generate the BJS Prisoners"
            + "National Age breakdown; use generate_raw_national_age_breakdown() instead"
        )

    main_prison_table, prison_23, main_jail_table = table_list

    df_prison = main_prison_table.copy()
    df_territories = prison_23.copy()
    df_jail = main_jail_table.copy()

    prison_demo_cols = []
    jail_demo_cols = []
    demo_for_flip = ""

    if demo == std_col.SEX_COL:
        prison_demo_cols = BJS_SEX_GROUPS
        jail_demo_cols = BJS_SEX_GROUPS
        demo_for_flip = demo

        df_jail[Sex.MALE] = df_jail[RAW_JAIL_COL].astype(float) * df_jail["Male Pct"] / 100
        df_jail[Sex.FEMALE] = df_jail[RAW_JAIL_COL].astype(float) * df_jail["Female Pct"] / 100
        df_jail = df_jail.rename(columns={RAW_JAIL_COL: std_col.ALL_VALUE})
        columns_to_keep = [*BJS_SEX_GROUPS, std_col.STATE_NAME_COL]
        df_jail = df_jail[columns_to_keep]

    # STATE/AGE for PRISON only has ALLS
    if demo == std_col.AGE_COL:
        prison_demo_cols = [std_col.ALL_VALUE]
        jail_demo_cols = BJS_JAIL_AGE_GROUPS
        demo_for_flip = demo

        # need to flip incoming age table to combine
        df_jail = df_jail.rename(columns={RAW_JAIL_COL: std_col.ALL_VALUE})
        df_jail = keep_only_states(df_jail)
        columns_to_keep = [*BJS_JAIL_AGE_GROUPS, std_col.STATE_NAME_COL]
        df_jail = df_jail[columns_to_keep]
        df_jail = cols_to_rows(df_jail, BJS_JAIL_AGE_GROUPS, std_col.AGE_COL, RAW_JAIL_COL)

    if demo == std_col.RACE_OR_HISPANIC_COL:
        prison_demo_cols = STANDARD_RACE_CODES
        jail_demo_cols = STANDARD_RACE_CODES
        demo_for_flip = std_col.RACE_CATEGORY_ID_COL

        bjs_races = list(df_jail.columns)

        for race in STANDARD_RACE_CODES:
            if race in bjs_races and race != "ALL":
                df_jail[race] = df_jail[race].astype(float) * df_jail[Race.ALL.value].astype(float) / 100

    if geo_level == STATE_LEVEL:
        df_jail = keep_only_states(df_jail)
        df_prison = keep_only_states(df_prison)
        df_prison = pd.concat([df_prison, df_territories]).reset_index(drop=True)

        # `ALL` vs `All`
        if demo == std_col.SEX_COL or demo == std_col.AGE_COL:
            df_prison[std_col.ALL_VALUE] = df_prison[std_col.ALL_VALUE].combine_first(df_prison[Race.ALL.value])
            df_prison = df_prison.drop(columns=[Race.ALL.value])

        else:
            # force territory unknowns to end up as 100% share
            df_territories[Race.UNKNOWN.value] = df_territories[Race.ALL.value]

    if geo_level == NATIONAL_LEVEL:
        df_prison = keep_only_national(df_prison, prison_demo_cols)
        df_jail = keep_only_national(df_jail, jail_demo_cols)

    df_prison = cols_to_rows(df_prison, prison_demo_cols, demo_for_flip, RAW_PRISON_COL)

    if demo != std_col.AGE_COL:
        df_jail = cols_to_rows(df_jail, jail_demo_cols, demo_for_flip, RAW_JAIL_COL)

    df_jail = df_jail.reset_index(drop=True)
    df_prison = df_prison.reset_index(drop=True)

    merge_cols = [std_col.STATE_NAME_COL, demo_for_flip]
    df = pd.merge(df_prison, df_jail, how="outer", on=merge_cols)

    return df


BJS_PRISON_YEAR = "2020"
BJS_JAIL_YEAR = "2019"


def generate_raw_national_age_breakdown(table_list):
    """
    Takes standardized dataframes representing specific tables
    from the BJS Prisoners and Census of Jails reports and returns a df
    with rows for each combo of place + demographic group,
    RAW# PRISON | RAW# JAIL | "age" group | "state_name" (national total)
    and columns for  | RAW

    Parameters:
        table_list: [list of specific df_prison tables needed]

    Returns:
        df: standardized with raw numbers by age by place
    """

    prison_10, jail_6 = table_list

    jail_6 = jail_6.rename(columns={RAW_JAIL_COL: std_col.ALL_VALUE})

    df_jail = keep_only_national(jail_6, std_col.ALL_VALUE)

    columns_to_keep = [*BJS_JAIL_AGE_GROUPS, std_col.STATE_NAME_COL]
    df_jail = df_jail[columns_to_keep]

    df_jail = cols_to_rows(df_jail, BJS_JAIL_AGE_GROUPS, std_col.AGE_COL, RAW_JAIL_COL)

    # get and store the total value from the last row
    total_raw_prison_value = prison_10.loc[
        prison_10[std_col.AGE_COL] == "Number of sentenced prisoners", PRISON_PCT_SHARE_COL
    ].values[0]

    # drop the last row and just keep normal rows
    df_prison = prison_10.loc[prison_10[std_col.AGE_COL] != "Number of sentenced prisoners"]

    # standardize df_prison with ADULT RAW # / AGE / USA
    df_prison = merge_state_ids(df_prison)
    df_prison = merge_pop_numbers(df_prison, std_col.AGE_COL, NATIONAL_LEVEL)

    # infer RAW counts from the TOTAL count and the PCT_SHARE
    df_prison[RAW_PRISON_COL] = df_prison[PRISON_PCT_SHARE_COL] * total_raw_prison_value / 100

    df_prison = df_prison[[RAW_PRISON_COL, std_col.STATE_NAME_COL, std_col.AGE_COL, PRISON_PCT_SHARE_COL]]

    merge_cols = [std_col.STATE_NAME_COL, std_col.AGE_COL]
    df = pd.merge(df_prison, df_jail, how="outer", on=merge_cols)

    return df


def post_process(df, breakdown, geo, children_tables):
    """
     Takes a breakdown df with raw incidence values by demographic by place and:
     - generates `PER_100K` column (some incoming df may already have this col and partial data)
     - generates `PCT_SHARE` column
     - generates `confined_children_estimated_total` column, where number will be stored under the
         "All/ALL" demographic group rows for all demographic breakdowns
     - removes temporary columns needed only for calculating our metrics

    df: Dataframe with all the raw data containing:
         "state_name" column, raw values column, and demographic column
    breakdown: string column name containing demographic breakdown groups (race, sex, age)
    geo: geographic level (national, state)
    children_tables: [prison_13, jail_6] list of dfs that contain data needed for
         confined_children metric
    """

    if breakdown == std_col.RACE_OR_HISPANIC_COL:
        std_col.add_race_columns_from_category_id(df)
        pop_breakdown = std_col.RACE_COL
        all_val = Race.ALL.value
        group_col = std_col.RACE_CATEGORY_ID_COL
    else:
        pop_breakdown = breakdown
        all_val = std_col.ALL_VALUE
        group_col = breakdown

    df = merge_state_ids(df)

    # Each rate's denominator is the ACS population of its own data year
    df = merge_pop_numbers_for_year(df, pop_breakdown, geo, BJS_JAIL_YEAR)
    df = generate_per_100k_col(df, RAW_JAIL_COL, std_col.POPULATION_COL, JAIL_PER_100K_COL)
    df = df.drop(columns=[std_col.POPULATION_COL, std_col.POPULATION_PCT_COL])

    # The prison year's population also serves as the share both prison and jail are compared with
    df = merge_pop_numbers_for_year(df, pop_breakdown, geo, BJS_PRISON_YEAR)
    df[std_col.POPULATION_PCT_COL] = df[std_col.POPULATION_PCT_COL].astype(float)
    df = generate_per_100k_col(df, RAW_PRISON_COL, std_col.POPULATION_COL, PRISON_PER_100K_COL)

    raw_to_share_cols_map = {RAW_PRISON_COL: PRISON_PCT_SHARE_COL, RAW_JAIL_COL: JAIL_PCT_SHARE_COL}

    if breakdown == std_col.RACE_OR_HISPANIC_COL:
        # some states and all territories will have unknown race data
        df = generate_pct_share_col_with_unknowns(
            df, raw_to_share_cols_map, std_col.RACE_CATEGORY_ID_COL, all_val, Race.UNKNOWN.value
        )
    else:
        # sex and age contain no unknown data
        df = generate_pct_share_col_without_unknowns(
            df,
            raw_to_share_cols_map,
            breakdown,
            all_val,
        )

    # generate the confined children combined value
    prison_13, jail_6 = children_tables

    # get RAW JAIL for 0-17 and melt to set as new property for "All" rows for every demo-breakdowns
    jail_6 = jail_6.rename(columns={"0-17": all_val})
    jail_6 = jail_6[[std_col.STATE_NAME_COL, all_val]]
    jail_6 = cols_to_rows(jail_6, [all_val], group_col, TOTAL_CHILDREN_COL)
    jail_6 = jail_6.rename(columns={TOTAL_CHILDREN_COL: f"{TOTAL_CHILDREN_COL}_jail"})

    # get RAW PRISON for 0-17 and set as new property for "All" rows for every demo-breakdowns
    prison_13 = prison_13.rename(columns={RAW_PRISON_COL: f"{TOTAL_CHILDREN_COL}_prison", "age": group_col})
    prison_13[group_col] = all_val

    # sum confined children in prison+jail
    df_confined = pd.merge(jail_6, prison_13, how="outer", on=[std_col.STATE_NAME_COL, group_col])
    df_confined[TOTAL_CHILDREN_COL] = df_confined[[f"{TOTAL_CHILDREN_COL}_jail", f"{TOTAL_CHILDREN_COL}_prison"]].sum(
        axis="columns", numeric_only=True
    )
    df_confined = df_confined[[std_col.STATE_NAME_COL, TOTAL_CHILDREN_COL, group_col]]

    # add a column with the confined children
    df = pd.merge(df, df_confined, how="left", on=[std_col.STATE_NAME_COL, group_col])

    # give unique pop col name for this source
    df = df.rename(
        columns={
            std_col.POPULATION_PCT_COL: std_col.INCARCERATION_POP_PCT_SHARE,
            std_col.POPULATION_COL: std_col.INCARCERATION_POP_RAW,
        }
    )

    return df


# Prisoners in 2020 (BJS_PRISONERS_ZIP) and the Census of Jails, midyear 2019 (BJS_CENSUS_OF_JAILS_ZIP).
# Confined children sum both. The incarceration population share (ACS 2020) is the comparison
# for the prison and jail shares, so it carries their years: a footer dates the outcome data,
# and the methodology notes that jail shares are compared with the 2020 population.
BJS_TOPIC_YEARS = {
    std_col.PRISON_PREFIX: {"min": BJS_PRISON_YEAR, "max": BJS_PRISON_YEAR},
    std_col.JAIL_PREFIX: {"min": BJS_JAIL_YEAR, "max": BJS_JAIL_YEAR},
    std_col.CHILDREN_PREFIX: {"min": BJS_JAIL_YEAR, "max": BJS_PRISON_YEAR},
    std_col.INCARCERATION_PREFIX: {"min": BJS_JAIL_YEAR, "max": BJS_PRISON_YEAR},
}


class BJSIncarcerationData(DataSource):
    @staticmethod
    def get_id():
        return "BJS_INCARCERATION_DATA"

    @staticmethod
    def get_table_name():
        return "bjs_incarceration_data"

    def upload_to_gcs(self, _, **attrs):
        raise NotImplementedError("upload_to_gcs should not be called for BJSIncarcerationData")

    def write_to_bq(self, dataset, gcs_bucket, write_local_instead_of_bq=False, **attrs):
        """
        Main function for this data source that fetches external data and runs
        needed cleaning and standardization, and then writes needed tables to
        BigQuery

        """

        prison_tables = load_tables(BJS_PRISONERS_ZIP, BJS_PRISONERS_CROPS)
        prisoners_2 = standardize_table_2_df(prison_tables[PRISON_2])
        prisoners_10 = standardize_table_10_df(prison_tables[PRISON_10])
        prisoners_13 = standardize_table_13_df(prison_tables[PRISON_13])
        prisoners_23 = standardize_table_23_df(prison_tables[PRISON_23])
        prisoners_app_2 = standardize_appendix_table_2_df(prison_tables[APPENDIX_PRISON_2])

        jail_tables = load_tables(BJS_CENSUS_OF_JAILS_ZIP, BJS_CENSUS_OF_JAILS_CROPS)
        jail_6 = standardize_jail_6(jail_tables[JAIL_6])
        jail_7 = standardize_jail_7(jail_tables[JAIL_7])

        # BJS tables needed per breakdown
        table_lookup = {
            f"{std_col.AGE_COL}_{NATIONAL_LEVEL}_{CURRENT}": [prisoners_10, jail_6],
            f"{std_col.AGE_COL}_{STATE_LEVEL}_{CURRENT}": [prisoners_2, prisoners_23, jail_6],
            f"{std_col.RACE_OR_HISPANIC_COL}_{NATIONAL_LEVEL}_{CURRENT}": [prisoners_app_2, prisoners_23, jail_7],
            f"{std_col.RACE_OR_HISPANIC_COL}_{STATE_LEVEL}_{CURRENT}": [prisoners_app_2, prisoners_23, jail_7],
            f"{std_col.SEX_COL}_{NATIONAL_LEVEL}_{CURRENT}": [prisoners_2, prisoners_23, jail_6],
            f"{std_col.SEX_COL}_{STATE_LEVEL}_{CURRENT}": [prisoners_2, prisoners_23, jail_6],
        }

        children_tables = [prisoners_13, jail_6]

        for geo_level in [NATIONAL_LEVEL, STATE_LEVEL]:
            for demo_type in [std_col.AGE_COL, std_col.RACE_OR_HISPANIC_COL, std_col.SEX_COL]:
                table_name = gcs_to_bq_util.make_bq_table_id(demo_type, geo_level, CURRENT)

                df = self.generate_breakdown_df(demo_type, geo_level, table_lookup[table_name], children_tables)

                float_cols = [
                    std_col.INCARCERATION_POP_PCT_SHARE,
                    std_col.INCARCERATION_POP_RAW,
                    RAW_JAIL_COL,
                    RAW_PRISON_COL,
                ]
                for prefix in BJS_DATA_TYPES:
                    for suffix in [std_col.PER_100K_SUFFIX, std_col.PCT_SHARE_SUFFIX]:
                        float_cols.append(std_col.generate_column_name(prefix, suffix))

                if demo_type == std_col.RACE_OR_HISPANIC_COL:
                    df.drop(std_col.RACE_CATEGORY_ID_COL, axis=1, inplace=True)

                column_types = gcs_to_bq_util.get_bq_column_types(df, float_cols=float_cols)

                table_meta = dataset_utils.declared_table_meta(df, BJS_TOPIC_YEARS)
                gcs_to_bq_util.add_df_to_bq(df, dataset, table_name, column_types=column_types, table_meta=table_meta)

    def generate_breakdown_df(self, demo_type, geo_level, table_list, children_tables):
        """
        Accepts demographic and geographic settings, along with the mapping of BJS tables
        to HET breakdowns, and generates the specified HET breakdown

        Parameters:
            demo_type: string of "age", "race_and_ethnicity", or "sex" to determine
                resulting demographic type
            geo_level: string of "national" or "state" to determine resulting
                geographic level
            table_list: list of dfs containing needed tables for each geo/demo breakdown
            prison_13: df needed separately for each breakdown's "confined_children_estimated_total" in prison
            need JAIL confined nums here too
        Returns:
            Processed HET style df ready for BigQuery and HET frontend
        """

        if demo_type == std_col.AGE_COL and geo_level == NATIONAL_LEVEL:
            raw_df = generate_raw_national_age_breakdown(table_list)
        else:
            raw_df = generate_raw_breakdown(demo_type, geo_level, table_list)

        processed_df = post_process(raw_df, demo_type, geo_level, children_tables)

        return processed_df
