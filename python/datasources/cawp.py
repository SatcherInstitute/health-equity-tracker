"""
Data Source: CAWP (data on women in elected office)

Description:
- The data on women by race by year by office is downloaded from the CAWP website.
- The downloaded data is stored locally in /data/cawp

Instructions for Downloading NUMERATOR Data:
  Prefer the automated script: npm run refresh-cawp -- --section numerator (from frontend/)
  Manual steps if the script is unavailable:
1. Visit the CAWP Database by Race website:
    https://cawp.rutgers.edu/data/women-elected-officials-database
2. Click "Download Data" button to open the modal
3. In the modal, enter a first name and email address (no account needed, free)
4. Click the "Download Data" button inside the modal to close it
5. Under "Filter By Date", re-select "Show All Years" (the modal resets it to "Currently In Office")
6. Click "Search" to populate results with all years and all office levels
7. Click the "Download CSV" button
8. Wait ~30 minutes for the progress bar; when done a link appears:
    "Export complete. Download the file here if file is not automatically downloaded."
9. Click that link to download the .csv file
10. Save over the existing file at /data/cawp/cawp-by_race_and_ethnicity_time_series.csv
11. Commit to the repo, and if needed rerun the DEV/INFRA-TEST and PROD DAG pipelines

Instructions for Downloading STATEWIDE EXECUTIVE NUMERATOR Data (governors, lieutenant governors):
  npm run refresh-cawp -- --section statewide_exec (from frontend/)
  The unfiltered export above omits Statewide Executive rows, so this is a second export
  filtered to "Level of Office: Statewide Executive", saved to
  /data/cawp/cawp-statewide_executive_time_series.csv. Same columns and race coding.

Every file in /data/cawp, its source, and how and when to update it is listed in
/data/cawp/README.md. Keep that file in sync with any change here.

Notes:
- This is simply the "numerator" data; we rely on directly downloaded table data from CAWP
 for state legislature demoninators, and UnitedStates.io for Congress denominators
- County-level congressional tables (race_and_ethnicity_county_historical/current) are also
 generated here, using Census county-to-district crosswalks. Each year uses the boundaries in
 effect that year. See COUNTY_CD_CROSSWALK_FILES.
- Governors have no external denominator: each state and inhabited territory has one governor
 per year, counted from statehood for Alaska and Hawaii and from the first popularly elected
 governor for each territory (see GOVERNOR_FIRST_YEAR). Territorial governors come from the
 main export's Territorial/D.C. level. DC has a mayor rather than a governor and is excluded.
- Lieutenant governor seats come from the hand-maintained, cited reference file
 /data/cawp/cawp_lt_gov_offices.csv (one seat per listed state per year from first_year,
 through last_year if set). See /data/cawp/README.md for its sources and update steps.
- For both offices, when more than one woman held the same office in the same place and year
 (mid-term succession), the denominator is raised to match so the share never exceeds 100%.
- The "executive" columns combine governors and lieutenant governors: seats and women counts
 add across the two offices.

Instructions for Updating TERRITORIAL LEGISLATURE DENOMINATOR Data:
- Once per year, we should also update our custom-made denominator files for territorial leg
- These are the other .csv files in that same /data/cawp directory, named by their FIPS code.
- Data source: ncsl.org/resources/details/number-of-legislators-and-length-of-terms-in-years


Last Updated: November 2026
"""

import datetime
import os
import re
import unicodedata
import pandas as pd
from ingestion.merge_utils import ACS_EARLIEST_YEAR
from ingestion.standardized_columns import Race
from ingestion.dataset_utils import (
    generate_pct_rel_inequity_col,
    zero_out_pct_rel_inequity,
    build_current_table,
    topic_time_periods,
)
from ingestion.table_metadata import make_table_meta
from ingestion import gcs_to_bq_util, merge_utils
import ingestion.standardized_columns as std_col
from datasources.data_source import DataSource
from ingestion.constants import (
    NATIONAL_LEVEL,
    STATE_LEVEL,
    COUNTY_LEVEL,
    STATE_LEVEL_FIPS_LIST,
    TERRITORY_FIPS_LIST,
    US_ABBR,
    US_FIPS,
    US_NAME,
    TERRITORY_POSTALS,
    CURRENT,
    HISTORICAL,
)
from typing import cast, List
from ingestion.het_types import GEO_TYPE, SEX_RACE_AGE_TYPE

RACE = cast(SEX_RACE_AGE_TYPE, "race")


FIPS_TO_STATE_TABLE_MAP = {
    "01": "128",
    "02": "2312",
    "04": "764",
    "05": "775",
    "06": "781",
    "08": "787",
    "09": "793",
    "10": "799",
    "12": "167",
    "13": "805",
    "15": "173",
    "16": "648",
    "17": "649",
    "18": "650",
    "19": "651",
    "20": "836",
    "21": "653",
    "22": "654",
    "23": "655",
    "24": "857",
    "25": "657",
    "26": "658",
    "27": "879",
    "28": "660",
    "29": "661",
    "30": "662",
    "31": "276",
    "32": "663",
    "33": "664",
    "34": "665",
    "35": "209",
    "36": "918",
    "37": "667",
    "38": "668",
    "39": "669",
    "40": "672",
    "41": "673",
    "42": "679",
    "44": "685",
    "45": "691",
    "46": "697",
    "47": "703",
    "48": "710",
    "49": "716",
    "50": "722",
    "51": "233",
    "53": "739",
    "54": "740",
    "55": "746",
    "56": "752",
}

# time_periods for entire dataset
DEFAULT_CONGRESS_FIRST_YR = 1915
DEFAULT_STLEG_FIRST_YR = 1983

# data urls
US_CONGRESS_CURRENT_URL = "https://unitedstates.github.io/congress-legislators/legislators-current.json"
US_CONGRESS_HISTORICAL_URL = "https://unitedstates.github.io/congress-legislators/legislators-historical.json"
CAWP_LINE_ITEMS_FILE = "cawp-by_race_and_ethnicity_time_series.csv"
CAWP_STATEWIDE_EXEC_FILE = "cawp-statewide_executive_time_series.csv"

# Census county-to-congressional-district crosswalks, keyed by the first calendar year each
# Congress's district boundaries were in effect. Each year of county data uses the newest
# crosswalk starting on or before it.
# Sources: https://www2.census.gov/geo/docs/maps-data/data/rel2020/cd-sld/ (tab20_* files)
# and https://www2.census.gov/geo/relfiles/ (older files, see LEGACY_CROSSWALK_FILES).
# Add the new file at the start of each Congress (redistricting occurs every 10 years,
# but court-ordered redraws can happen mid-decade, as they did for the 119th).
COUNTY_CD_CROSSWALK_FILES = {
    2009: "cou_cd110_natl.txt",  # 110th-112th Congresses (2000-census districts)
    2013: "cdsld13_natl_cocd_delim.txt",  # 113th-114th Congresses (2010-census districts)
    2017: "cdsld16_natl_cocd_delim.txt",  # 115th Congress: FL, NC and VA redrawn
    2019: "cdsld18_natl_cocd_delim.txt",  # 116th Congress: PA redrawn
    # 117th Congress: Census published no file. Only NC was redrawn, so this is the 116th file
    # with NC's rows replaced (see STATE_CROSSWALK_REPLACEMENTS). Census confirms only NC changed:
    # https://www.census.gov/programs-surveys/decennial-census/about/rdo/congressional-districts.117th_Congress.html
    2021: "cdsld18_natl_cocd_delim.txt",
    2023: "tab20_cd11820_county20_natl.txt",  # 118th Congress
    2025: "tab20_cd11920_county20_natl.txt",  # 119th Congress: AL, GA, LA, NC and NY redrawn
}
# The pre-2020 files are comma-separated State,County,District with two title rows, list
# pre-2020 county codes, and (except the 110th file) omit single-district states, DC and
# territories. See load_legacy_county_crosswalk.
LEGACY_CROSSWALK_FILES = {2009, 2013, 2017, 2019, 2021}
# Per crosswalk year, a state whose rows come from another file (state_fips,county,district_num
# columns). North Carolina's 2020 court-ordered map (Session Law 2019-249) was used only for the
# 117th Congress; nc_cd117_county.csv is built from the NC General Assembly's block assignment file
# for the enacted plan: https://webservices.ncleg.gov/ViewBillDocument/2019/6950/0/Blockfile
STATE_CROSSWALK_REPLACEMENTS = {2021: ("37", "nc_cd117_county.csv")}
# County FIPS codes in the legacy files that later changed, mapped to their 2020 codes. Only
# multi-district states need entries: single-district states take their 2020 county list.
LEGACY_COUNTY_FIPS_CHANGES = {"51515": "51019"}  # VA Bedford city merged into Bedford County (2013)
# Counties a legacy file leaves out, by crosswalk year. The 110th file predates Broomfield
# County, CO (created 2001); Census's 111th Congress ZCTA relationship file
# (geo/docs/maps-data/data/rel/zcta_cd111_rel_10.txt) places all of its ZCTAs in CO-02.
LEGACY_MISSING_COUNTIES = {2009: [("08", "08014", "02")]}
CD_GEOID_COL = "cd_geoid"
CROSSWALK_YEAR_COL = "crosswalk_year"
CENSUS_TERRITORY_ATLARGE_CODE = "98"  # Census crosswalk code for non-voting at-large territory districts
LEGISLATORS_ATLARGE_CODE = "00"  # unitedstates.io code for at-large territory delegates (district=0 → "00")
CAWP_POP_PCT_COL = "cawp_population_pct"
CAWP_POP_COL = "cawp_population"
CONGRESSIONAL_DISTRICTS_COL = "us_congress_districts"
STLEG_TOTALS_FILE_COUNT_COL = "total_state_leg_count"  # header in data/cawp/cawp_state_leg_{fips}.csv

# every column of an office starts with its topic, so the frontend maps a metric to its topic by prefix
CAWP_TOPIC_PREFIXES = ["us_congress", "state_leg", "governor", "lt_governor", "executive", CAWP_POP_COL]


def get_stleg_url(id: str):
    """
    Constructs the needed url for each state's table that contains the
    total number of state legislators per year. These tables are on the
    state info pages, for example:
    https://cawp.rutgers.edu/facts/state-state-information/alabama
    """
    return f"https://cawp.rutgers.edu/tablefield/export/paragraph/{id}/field_table/und/0"


CAWP_MULTI = "Multiracial Alone"

# CAWP labels
CAWP_RACE_GROUPS_TO_STANDARD = {
    "Asian American/Pacific Islander": Race.ASIAN_PAC.value,
    "Latina": Race.HISP.value,
    "Middle Eastern/North African": Race.MENA.value,
    "Native American/Alaska Native/Native Hawaiian": Race.AIANNH.value,
    "Black": Race.BLACK.value,
    "White": Race.WHITE.value,
    "Unavailable": Race.UNKNOWN.value,
    "Other": Race.OTHER_STANDARD.value,
    # will combine CAWP's "Multiracial Alone" with women who selected more than one specific race
    CAWP_MULTI: Race.MULTI.value,
}


AIAN_API_RACES = [
    "Asian American/Pacific Islander",
    "Native American/Alaska Native/Native Hawaiian",
]


RACE_ETH = "race_ethnicity"
NAME = "name"
FIRST = "first"
LAST = "last"
TYPE = "type"
ID = "ID"
CONGRESS_JSON_ID = "id"  # unitedstates.io JSON uses lowercase "id"
STATE = "state"
TERMS = "terms"
START = "start"
END = "end"
DISTRICT = "District"
FIRST_NAME = "First Name"
LAST_NAME = "Last Name"
NICKNAME = "nickname"
GENDER = "gender"
LEGISLATOR_FIRST = "legislator_first"
LEGISLATOR_LAST = "legislator_last"
LEGISLATOR_NICKNAME = "legislator_nickname"
POSITION = "Position"
LEVEL = "Level"
YEAR = "Years Served"

CONGRESS = "Congress"
STATE_LEG = "State Legislative"
TERRITORY_LEG = "Territorial/D.C."
GOVERNOR = "Governor"
LT_GOVERNOR = "Lt. Governor"
CAWP_LT_GOV_OFFICES_FILE = "cawp_lt_gov_offices.csv"

# The 50 states and 5 inhabited territories each have one governor; DC has a mayor instead.
# Each place counts from statehood (AK, HI) or its first popularly elected governor
# (territories); places not listed here count from the scaffold's first year.
GOVERNOR_FIPS = [*FIPS_TO_STATE_TABLE_MAP.keys(), "60", "66", "69", "72", "78"]
GOVERNOR_FIRST_YEAR = {
    "02": 1959,  # Alaska statehood
    "15": 1959,  # Hawaii statehood
    "60": 1978,  # American Samoa
    "66": 1971,  # Guam
    "69": 1978,  # Northern Mariana Islands
    "72": 1949,  # Puerto Rico
    "78": 1971,  # U.S. Virgin Islands
}

STATE_COLS = [std_col.STATE_FIPS_COL, std_col.STATE_POSTAL_COL, std_col.STATE_NAME_COL]

MERGE_COLS = [std_col.TIME_PERIOD_COL, *STATE_COLS, RACE_ETH]

POSITION_LABELS = {
    CONGRESS: {
        "U.S. Representative": "U.S. Rep.",
        "rep": "U.S. Rep.",
        "sen": "U.S. Sen.",
        "U.S. Senator": "U.S. Sen.",
        "U.S. Delegate": "U.S. Del.",
    },
    STATE_LEG: {
        "State Representative": "State Rep.",
        "State Senator": "State Sen.",
        "Territorial/D.C. Representative": "Rep.",
        "Territorial/D.C. Senator": "Sen.",
    },
    GOVERNOR: {
        "Governor": "Gov.",
        "Territorial Governor": "Gov.",
    },
    LT_GOVERNOR: {
        "Lt. Governor": "Lt. Gov.",
    },
}

# per level of government: (this race count, this race names, all races count, all races names)
LEVEL_WOMEN_COLS = {
    CONGRESS: (
        std_col.W_THIS_RACE_CONGRESS_COUNT,
        std_col.W_THIS_RACE_CONGRESS_NAMES,
        std_col.W_ALL_RACES_CONGRESS_COUNT,
        std_col.W_ALL_RACES_CONGRESS_NAMES,
    ),
    STATE_LEG: (
        std_col.W_THIS_RACE_STLEG_COUNT,
        std_col.W_THIS_RACE_STLEG_NAMES,
        std_col.W_ALL_RACES_STLEG_COUNT,
        std_col.W_ALL_RACES_STLEG_NAMES,
    ),
    GOVERNOR: (
        std_col.W_THIS_RACE_GOV_COUNT,
        std_col.W_THIS_RACE_GOV_NAMES,
        std_col.W_ALL_RACES_GOV_COUNT,
        std_col.W_ALL_RACES_GOV_NAMES,
    ),
    LT_GOVERNOR: (
        std_col.W_THIS_RACE_LT_GOV_COUNT,
        std_col.W_THIS_RACE_LT_GOV_NAMES,
        std_col.W_ALL_RACES_LT_GOV_COUNT,
        std_col.W_ALL_RACES_LT_GOV_NAMES,
    ),
}


class CAWPData(DataSource):
    @staticmethod
    def get_id():
        return "CAWP_DATA"

    @staticmethod
    def get_table_name():
        return "cawp_data"

    def upload_to_gcs(self, _, **attrs):
        raise NotImplementedError("upload_to_gcs should not be called for CAWPData")

    def write_to_bq(self, dataset: str, gcs_bucket: str, write_local_instead_of_bq=False, **attrs) -> None:
        try:
            state_leg_totals_df = get_state_leg_totals_df()
        except Exception as e:
            print(f"ERROR in get_state_leg_totals_df(): {e}")
            print(f"Full error details: {str(e)}")
            raise

        recent_year = get_data_recent_year(state_leg_totals_df)
        members_df = get_us_congress_members_df(last_year=recent_year)
        base_df = self.generate_base_df(members_df.copy(), state_leg_totals_df, recent_year)
        df_names = base_df.copy()
        df_names = self.generate_names_breakdown(df_names)
        column_types = gcs_to_bq_util.get_bq_column_types(df_names, [])
        # adds a df of legislator names for user download
        gcs_to_bq_util.add_df_to_bq(
            df_names,
            dataset,
            "race_and_ethnicity_state_historical_names",
            column_types=column_types,
            table_meta=make_table_meta(topic_time_periods(df_names, CAWP_TOPIC_PREFIXES)),
        )

        for geo_level in [STATE_LEVEL, NATIONAL_LEVEL]:
            df = base_df.copy()
            df = self.generate_breakdown(df, geo_level)
            df = df.drop(columns=[std_col.RACE_CATEGORY_ID_COL])

            # make _historical table with limited cols
            df_historical = df.copy()
            df_historical = df_historical.drop(
                columns=[
                    std_col.CONGRESS_COUNT,
                    std_col.W_THIS_RACE_CONGRESS_COUNT,
                    std_col.PCT_OF_W_CONGRESS,
                    std_col.STLEG_COUNT,
                    std_col.W_THIS_RACE_STLEG_COUNT,
                    std_col.PCT_OF_W_STLEG,
                    std_col.GOV_COUNT,
                    std_col.W_THIS_RACE_GOV_COUNT,
                    std_col.PCT_OF_W_GOV,
                    std_col.LT_GOV_COUNT,
                    std_col.W_THIS_RACE_LT_GOV_COUNT,
                    std_col.PCT_OF_W_LT_GOV,
                    std_col.EXEC_COUNT,
                    std_col.W_THIS_RACE_EXEC_COUNT,
                    std_col.PCT_OF_W_EXEC,
                    CAWP_POP_COL,
                    CAWP_POP_PCT_COL,
                ]
            )
            float_cols = [
                std_col.PCT_OF_CONGRESS,
                std_col.W_CONGRESS_PCT_INEQUITY,
                std_col.PCT_OF_STLEG,
                std_col.W_STLEG_PCT_INEQUITY,
                std_col.PCT_OF_GOV,
                std_col.W_GOV_PCT_INEQUITY,
                std_col.PCT_OF_LT_GOV,
                std_col.W_LT_GOV_PCT_INEQUITY,
                std_col.PCT_OF_EXEC,
                std_col.W_EXEC_PCT_INEQUITY,
            ]

            column_types = gcs_to_bq_util.get_bq_column_types(df_historical, float_cols)
            df_historical = df_historical.drop_duplicates()
            gcs_to_bq_util.add_df_to_bq(
                df_historical,
                dataset,
                gcs_to_bq_util.make_bq_table_id(std_col.RACE_OR_HISPANIC_COL, geo_level, HISTORICAL),
                column_types=column_types,
                table_meta=make_table_meta(topic_time_periods(df_historical, CAWP_TOPIC_PREFIXES)),
            )

            # make _current table with limited rows
            df_current = df.copy()
            df_current = df_current.drop(
                columns=[
                    std_col.W_CONGRESS_PCT_INEQUITY,
                    std_col.W_STLEG_PCT_INEQUITY,
                    std_col.W_GOV_PCT_INEQUITY,
                    std_col.W_LT_GOV_PCT_INEQUITY,
                    std_col.W_EXEC_PCT_INEQUITY,
                ]
            )
            # drop unneeded rows from current
            df_current, time_periods = build_current_table(df_current, CAWP_TOPIC_PREFIXES)

            float_cols = [
                std_col.CONGRESS_COUNT,
                std_col.W_THIS_RACE_CONGRESS_COUNT,
                std_col.PCT_OF_CONGRESS,
                std_col.PCT_OF_W_CONGRESS,
                std_col.STLEG_COUNT,
                std_col.W_THIS_RACE_STLEG_COUNT,
                std_col.PCT_OF_STLEG,
                std_col.PCT_OF_W_STLEG,
                std_col.GOV_COUNT,
                std_col.W_THIS_RACE_GOV_COUNT,
                std_col.PCT_OF_GOV,
                std_col.PCT_OF_W_GOV,
                std_col.LT_GOV_COUNT,
                std_col.W_THIS_RACE_LT_GOV_COUNT,
                std_col.PCT_OF_LT_GOV,
                std_col.PCT_OF_W_LT_GOV,
                std_col.EXEC_COUNT,
                std_col.W_THIS_RACE_EXEC_COUNT,
                std_col.PCT_OF_EXEC,
                std_col.PCT_OF_W_EXEC,
                CAWP_POP_COL,
                CAWP_POP_PCT_COL,
            ]

            column_types = gcs_to_bq_util.get_bq_column_types(df_current, float_cols)
            df_current = df_current.drop_duplicates()
            gcs_to_bq_util.add_df_to_bq(
                df_current,
                dataset,
                gcs_to_bq_util.make_bq_table_id(std_col.RACE_OR_HISPANIC_COL, geo_level, CURRENT),
                column_types=column_types,
                table_meta=make_table_meta(time_periods),
            )

        # --- county-level tables (Congress only) ---
        county_df = generate_county_breakdown(members_df.copy(), recent_year)
        county_df = county_df.drop(columns=[std_col.RACE_CATEGORY_ID_COL, std_col.CONGRESS_NAMES])

        county_historical = county_df.drop(
            columns=[
                std_col.CONGRESS_COUNT,
                std_col.W_THIS_RACE_CONGRESS_COUNT,
                std_col.W_THIS_RACE_CONGRESS_NAMES,
                std_col.PCT_OF_W_CONGRESS,
                CAWP_POP_COL,
                CAWP_POP_PCT_COL,
                CONGRESSIONAL_DISTRICTS_COL,
            ]
        )
        float_cols = [std_col.PCT_OF_CONGRESS, std_col.W_CONGRESS_PCT_INEQUITY]
        column_types = gcs_to_bq_util.get_bq_column_types(county_historical, float_cols)
        county_historical = county_historical.drop_duplicates()
        gcs_to_bq_util.add_df_to_bq(
            county_historical,
            dataset,
            gcs_to_bq_util.make_bq_table_id(std_col.RACE_OR_HISPANIC_COL, COUNTY_LEVEL, HISTORICAL),
            column_types=column_types,
            table_meta=make_table_meta(topic_time_periods(county_historical, CAWP_TOPIC_PREFIXES)),
        )

        county_current = county_df.drop(columns=[std_col.W_CONGRESS_PCT_INEQUITY])
        county_current, time_periods = build_current_table(county_current, CAWP_TOPIC_PREFIXES)
        float_cols = [
            std_col.CONGRESS_COUNT,
            std_col.W_THIS_RACE_CONGRESS_COUNT,
            std_col.PCT_OF_CONGRESS,
            std_col.PCT_OF_W_CONGRESS,
            CAWP_POP_COL,
            CAWP_POP_PCT_COL,
        ]
        column_types = gcs_to_bq_util.get_bq_column_types(county_current, float_cols)
        county_current = county_current.drop_duplicates()
        gcs_to_bq_util.add_df_to_bq(
            county_current,
            dataset,
            gcs_to_bq_util.make_bq_table_id(std_col.RACE_OR_HISPANIC_COL, COUNTY_LEVEL, CURRENT),
            column_types=column_types,
            table_meta=make_table_meta(time_periods),
        )

    # CLASS METHODS

    def generate_base_df(self, members_df: pd.DataFrame, state_leg_totals_df: pd.DataFrame, recent_year: int):
        """Creates a dataframe with the raw counts by state by year by race of:
        all congress members, all women congress members,
        and women congress members of the row's race (and likewise for state
        legislatures, governors, and lieutenant governors)"""

        try:
            women_us_congress_df, women_state_leg_df, women_governor_df, women_lt_governor_df = get_women_dfs()
        except Exception as e:
            print(f"ERROR in get_women_dfs(): {e}")
            print(f"Full error details: {str(e)}")
            raise

        try:
            us_congress_totals_df = get_us_congress_totals_df(members_df)
        except Exception as e:
            print(f"ERROR in get_us_congress_totals_df(): {e}")
            print(f"Full error details: {str(e)}")
            raise

        # create ROWS for the "All" race
        df_alls_rows = build_base_rows_df(
            us_congress_totals_df,
            state_leg_totals_df,
            women_us_congress_df,
            women_state_leg_df,
            women_governor_df,
            women_lt_governor_df,
            [Race.ALL.value],
            last_year=recent_year,
        )

        # create ROWS for each CAWP race group
        df_by_races_rows = build_base_rows_df(
            us_congress_totals_df,
            state_leg_totals_df,
            women_us_congress_df,
            women_state_leg_df,
            women_governor_df,
            women_lt_governor_df,
            list(CAWP_RACE_GROUPS_TO_STANDARD.keys()),
            last_year=recent_year,
        )

        # append ROWS for combo race AIAN_API
        df_by_races_rows = add_aian_api_rows(df_by_races_rows, recent_year)

        # combine ROWS together from ALLS ROWS and BY RACES rows
        df = pd.concat([df_alls_rows, df_by_races_rows])

        # governors and lieutenant governors combined: seats and women counts add across
        # the two offices; null only where a place has neither office that year
        for exec_col, gov_col, lt_gov_col in [
            (std_col.EXEC_COUNT, std_col.GOV_COUNT, std_col.LT_GOV_COUNT),
            (std_col.W_THIS_RACE_EXEC_COUNT, std_col.W_THIS_RACE_GOV_COUNT, std_col.W_THIS_RACE_LT_GOV_COUNT),
            (std_col.W_ALL_RACES_EXEC_COUNT, std_col.W_ALL_RACES_GOV_COUNT, std_col.W_ALL_RACES_LT_GOV_COUNT),
        ]:
            df[exec_col] = df[[gov_col, lt_gov_col]].sum(axis=1, min_count=1)

        # standardize race labels
        df[std_col.RACE_CATEGORY_ID_COL] = df[RACE_ETH].apply(
            lambda x: ("ALL" if x == Race.ALL.value else CAWP_RACE_GROUPS_TO_STANDARD.get(x, x))
        )
        std_col.add_race_columns_from_category_id(df)
        df = df.drop(columns=[RACE_ETH])

        df = df.sort_values(by=[std_col.TIME_PERIOD_COL, *STATE_COLS, std_col.RACE_OR_HISPANIC_COL]).reset_index(
            drop=True
        )

        df = df.drop(
            [
                std_col.W_ALL_RACES_CONGRESS_NAMES,
                std_col.W_ALL_RACES_STLEG_NAMES,
                std_col.W_ALL_RACES_GOV_NAMES,
                std_col.W_ALL_RACES_LT_GOV_NAMES,
            ],
            axis=1,
        )

        names_cols = [
            std_col.CONGRESS_NAMES,
            std_col.W_THIS_RACE_CONGRESS_NAMES,
            std_col.W_THIS_RACE_STLEG_NAMES,
            std_col.W_THIS_RACE_GOV_NAMES,
            std_col.W_THIS_RACE_LT_GOV_NAMES,
        ]

        for col in names_cols:
            # Replace nulls with empty lists
            df.loc[df[col].isnull(), col] = df.loc[df[col].isnull(), col].apply(lambda x: [])
            # Convert lists to comma-separated strings
            df[col] = df[col].apply(lambda item: ",".join(map(str, item)))

        # remove brackets and inner quotes, leaving just comma separated names
        df[names_cols] = df[names_cols].replace(["'", "[", "]"], "")

        # Set CONGRESS_NAMES to None where RACE_CATEGORY_ID_COL is not ALL
        df.loc[df[std_col.RACE_CATEGORY_ID_COL] != Race.ALL.value, std_col.CONGRESS_NAMES] = None

        return df

    def generate_breakdown(self, _df, geo_level: str):
        """Takes df with rows per year/race incl ALL/state and calculates the metrics
        shown on the frontend

        Parameters:
            df: with columns for state info, CAWP "race_ethnicity",
                "time_period" years, along with the raw counts for total,
                all women, and women of each race
            geo_level:
                "national" or "state"
        Returns [df, bq_table_name]:
            df: with calculated columns for share of congress,
                share of women in congress, percent relative inequity
            bq_table_name: string name used for writing each breakdown to bq"""

        df = _df.copy()

        # we don't need the names columns anymore
        df = df.drop(
            [
                std_col.CONGRESS_NAMES,
                std_col.W_THIS_RACE_CONGRESS_NAMES,
                std_col.W_THIS_RACE_STLEG_NAMES,
                std_col.W_THIS_RACE_GOV_NAMES,
                std_col.W_THIS_RACE_LT_GOV_NAMES,
            ],
            axis=1,
        )

        if geo_level == NATIONAL_LEVEL:
            df = combine_states_to_national(df)

        # calculate rates of representation
        df[std_col.PCT_OF_CONGRESS] = round(
            df[std_col.W_THIS_RACE_CONGRESS_COUNT] / df[std_col.CONGRESS_COUNT] * 100, 1
        )
        df[std_col.PCT_OF_W_CONGRESS] = round(
            df[std_col.W_THIS_RACE_CONGRESS_COUNT] / df[std_col.W_ALL_RACES_CONGRESS_COUNT] * 100,
            1,
        ).fillna(0)
        df[std_col.PCT_OF_STLEG] = round(df[std_col.W_THIS_RACE_STLEG_COUNT] / df[std_col.STLEG_COUNT] * 100, 1)
        df[std_col.PCT_OF_W_STLEG] = round(
            df[std_col.W_THIS_RACE_STLEG_COUNT] / df[std_col.W_ALL_RACES_STLEG_COUNT] * 100,
            1,
        )
        df[std_col.PCT_OF_GOV] = round(df[std_col.W_THIS_RACE_GOV_COUNT] / df[std_col.GOV_COUNT] * 100, 1)
        df[std_col.PCT_OF_W_GOV] = round(
            df[std_col.W_THIS_RACE_GOV_COUNT] / df[std_col.W_ALL_RACES_GOV_COUNT] * 100,
            1,
        )
        df[std_col.PCT_OF_EXEC] = round(df[std_col.W_THIS_RACE_EXEC_COUNT] / df[std_col.EXEC_COUNT] * 100, 1)
        df[std_col.PCT_OF_W_EXEC] = round(
            df[std_col.W_THIS_RACE_EXEC_COUNT] / df[std_col.W_ALL_RACES_EXEC_COUNT] * 100,
            1,
        )
        df[std_col.PCT_OF_LT_GOV] = round(df[std_col.W_THIS_RACE_LT_GOV_COUNT] / df[std_col.LT_GOV_COUNT] * 100, 1)
        df[std_col.PCT_OF_W_LT_GOV] = round(
            df[std_col.W_THIS_RACE_LT_GOV_COUNT] / df[std_col.W_ALL_RACES_LT_GOV_COUNT] * 100,
            1,
        )

        # drop the ALL WOMEN counts since that data is available on the "All" race rows
        df = df.drop(
            columns=[
                std_col.W_ALL_RACES_CONGRESS_COUNT,
                std_col.W_ALL_RACES_STLEG_COUNT,
                std_col.W_ALL_RACES_GOV_COUNT,
                std_col.W_ALL_RACES_LT_GOV_COUNT,
                std_col.W_ALL_RACES_EXEC_COUNT,
            ]
        )

        df = merge_utils.merge_yearly_pop_numbers(df, RACE, cast(GEO_TYPE, geo_level))

        df = generate_pct_rel_inequity_col(
            df,
            std_col.PCT_OF_W_CONGRESS,
            std_col.POPULATION_PCT_COL,
            std_col.W_CONGRESS_PCT_INEQUITY,
        )
        df = zero_out_pct_rel_inequity(
            df,
            cast(GEO_TYPE, geo_level),
            RACE,
            {std_col.PCT_OF_CONGRESS: std_col.W_CONGRESS_PCT_INEQUITY},
            std_col.POPULATION_PCT_COL,
        )

        df = generate_pct_rel_inequity_col(
            df,
            std_col.PCT_OF_W_STLEG,
            std_col.POPULATION_PCT_COL,
            std_col.W_STLEG_PCT_INEQUITY,
        )
        df = zero_out_pct_rel_inequity(
            df,
            cast(GEO_TYPE, geo_level),
            RACE,
            {std_col.PCT_OF_STLEG: std_col.W_STLEG_PCT_INEQUITY},
            std_col.POPULATION_PCT_COL,
        )

        df = generate_pct_rel_inequity_col(
            df,
            std_col.PCT_OF_W_GOV,
            std_col.POPULATION_PCT_COL,
            std_col.W_GOV_PCT_INEQUITY,
        )
        df = zero_out_pct_rel_inequity(
            df,
            cast(GEO_TYPE, geo_level),
            RACE,
            {std_col.PCT_OF_GOV: std_col.W_GOV_PCT_INEQUITY},
            std_col.POPULATION_PCT_COL,
        )

        df = generate_pct_rel_inequity_col(
            df,
            std_col.PCT_OF_W_LT_GOV,
            std_col.POPULATION_PCT_COL,
            std_col.W_LT_GOV_PCT_INEQUITY,
        )
        df = zero_out_pct_rel_inequity(
            df,
            cast(GEO_TYPE, geo_level),
            RACE,
            {std_col.PCT_OF_LT_GOV: std_col.W_LT_GOV_PCT_INEQUITY},
            std_col.POPULATION_PCT_COL,
        )

        df = generate_pct_rel_inequity_col(
            df,
            std_col.PCT_OF_W_EXEC,
            std_col.POPULATION_PCT_COL,
            std_col.W_EXEC_PCT_INEQUITY,
        )
        df = zero_out_pct_rel_inequity(
            df,
            cast(GEO_TYPE, geo_level),
            RACE,
            {std_col.PCT_OF_EXEC: std_col.W_EXEC_PCT_INEQUITY},
            std_col.POPULATION_PCT_COL,
        )

        sort_cols = [std_col.TIME_PERIOD_COL, *STATE_COLS, std_col.RACE_CATEGORY_ID_COL]

        df = df.sort_values(by=sort_cols).reset_index(drop=True)

        # don't keep pct_rates for AIAN_API
        mask = df[std_col.RACE_CATEGORY_ID_COL] == Race.AIAN_API.value
        df.loc[mask, std_col.PCT_OF_CONGRESS] = None
        df.loc[mask, std_col.PCT_OF_STLEG] = None
        df.loc[mask, std_col.PCT_OF_GOV] = None
        df.loc[mask, std_col.PCT_OF_LT_GOV] = None
        df.loc[mask, std_col.PCT_OF_EXEC] = None

        df = df.rename(
            columns={
                std_col.POPULATION_COL: CAWP_POP_COL,
                std_col.POPULATION_PCT_COL: CAWP_POP_PCT_COL,
            }
        )

        return df

    def generate_names_breakdown(self, df: pd.DataFrame):
        """Create the state-level, names-only df which will be available for download
        but not displayed on the tracker

        Parameters:
            df: The generate_base_df created previously that contains columns
                for both _counts and _names along with year and state info
        Returns:
            the same df with the _counts removed, only the _names, state
                and year cols remaining"""

        df = df[
            [
                std_col.TIME_PERIOD_COL,
                std_col.STATE_FIPS_COL,
                std_col.STATE_NAME_COL,
                std_col.RACE_OR_HISPANIC_COL,
                std_col.RACE_CATEGORY_ID_COL,
                std_col.CONGRESS_NAMES,
                std_col.W_THIS_RACE_CONGRESS_NAMES,
                std_col.W_THIS_RACE_STLEG_NAMES,
                std_col.W_THIS_RACE_GOV_NAMES,
                std_col.W_THIS_RACE_LT_GOV_NAMES,
            ]
        ]

        return df


# HELPER FUNCTIONS


def scaffold_df_by_year_by_state_by_race_list(race_list: List[str], first_year: int, last_year: int | None = None):
    """Creates the scaffold df with a row for every STATE/YEAR/RACE_ETH IN race_list combo
    Parameters:
        race_list: list of strings to serve as values in the "race_ethnicity" column
        first_year: int year to start building the scaffold e.g. 1983
        last_year: optional final year; derived from source data if not provided
    Returns:
        df with a row for every combo of `race_list` race, years, and state/territories
        including columns for "state_name", "state_postal" and "state_fips" """
    # start with single column of all state-level fips as our df template
    fips_list = get_state_level_fips()
    df = pd.DataFrame(
        {
            std_col.STATE_FIPS_COL: [*fips_list],
        }
    )

    # explode to every combo of state/year
    years = get_consecutive_time_periods(first_year=first_year, last_year=last_year)
    df[std_col.TIME_PERIOD_COL] = [years] * len(df)
    df = df.explode(std_col.TIME_PERIOD_COL).reset_index(drop=True)

    # merge in FIPS codes to the scaffold df
    df = merge_utils.merge_state_ids(df, keep_postal=True)
    df[RACE_ETH] = [race_list] * len(df)
    df = df.explode(RACE_ETH)

    return df


def load_county_crosswalk() -> pd.DataFrame:
    """Loads every county-to-congressional-district crosswalk in COUNTY_CD_CROSSWALK_FILES.

    Returns df with columns: cd_geoid, county_fips, state_fips, district_num, crosswalk_year."""
    dfs = []
    for crosswalk_year, filename in COUNTY_CD_CROSSWALK_FILES.items():
        if crosswalk_year in LEGACY_CROSSWALK_FILES:
            continue
        df = pd.read_csv(
            os.path.join(gcs_to_bq_util.DATA_DIR, "cawp", filename),
            sep="|",
            dtype=str,
            encoding="utf-8-sig",
            # the district column is named for its Congress, e.g. GEOID_CD118_20
            usecols=lambda col: col.startswith("GEOID_CD") or col == "GEOID_COUNTY_20",
        )
        dfs.append(normalize_county_crosswalk(df, crosswalk_year))
    # legacy files borrow county lists from the earliest 2020-based crosswalk
    reference_df = min(dfs, key=lambda df: df[CROSSWALK_YEAR_COL].iloc[0])
    for crosswalk_year in sorted(LEGACY_CROSSWALK_FILES):
        df = pd.read_csv(
            os.path.join(gcs_to_bq_util.DATA_DIR, "cawp", COUNTY_CD_CROSSWALK_FILES[crosswalk_year]),
            skiprows=2,
            header=None,
            names=["state_fips", "county", "district_num"],
            dtype=str,
        )
        if crosswalk_year in STATE_CROSSWALK_REPLACEMENTS:
            state_fips, filename = STATE_CROSSWALK_REPLACEMENTS[crosswalk_year]
            replacement = pd.read_csv(os.path.join(gcs_to_bq_util.DATA_DIR, "cawp", filename), dtype=str)
            df = pd.concat([df[df["state_fips"].str.strip() != state_fips], replacement], ignore_index=True)
        dfs.append(normalize_legacy_county_crosswalk(df, crosswalk_year, reference_df))
    return pd.concat(dfs, ignore_index=True)


def normalize_legacy_county_crosswalk(
    df: pd.DataFrame, crosswalk_year: int, reference_df: pd.DataFrame
) -> pd.DataFrame:
    """Standardizes one pre-2020 Census crosswalk (state_fips, county, district_num cols).

    States the file lists only as at-large (00, or 98 for DC) or leaves out entirely had a
    single district that Congress, so each gets every county it has in `reference_df` (a
    normalized 2020-based crosswalk) with district 00. That also replaces the legacy files'
    pre-2020 county codes in Alaska and South Dakota.

    Returns df with columns: cd_geoid, county_fips, state_fips, district_num, crosswalk_year."""
    df = df.dropna().apply(lambda col: col.str.strip())
    df[std_col.COUNTY_FIPS_COL] = (df["state_fips"] + df["county"]).replace(LEGACY_COUNTY_FIPS_CHANGES)
    missing = pd.DataFrame(
        LEGACY_MISSING_COUNTIES.get(crosswalk_year, []), columns=["state_fips", std_col.COUNTY_FIPS_COL, "district_num"]
    )
    df = pd.concat([df, missing], ignore_index=True)

    numbered_states = set(df.loc[~df["district_num"].isin([LEGISLATORS_ATLARGE_CODE, "98"]), "state_fips"])
    numbered = df[df["state_fips"].isin(numbered_states)]
    at_large = reference_df.loc[
        ~reference_df["state_fips"].isin(numbered_states), ["state_fips", std_col.COUNTY_FIPS_COL]
    ].drop_duplicates()
    at_large["district_num"] = LEGISLATORS_ATLARGE_CODE

    df = pd.concat([numbered, at_large], ignore_index=True)
    df[CD_GEOID_COL] = df["state_fips"] + df["district_num"]
    df[CROSSWALK_YEAR_COL] = crosswalk_year
    return df[
        [CD_GEOID_COL, std_col.COUNTY_FIPS_COL, "state_fips", "district_num", CROSSWALK_YEAR_COL]
    ].drop_duplicates()


def normalize_county_crosswalk(df: pd.DataFrame, crosswalk_year: int) -> pd.DataFrame:
    """Standardizes one Census crosswalk file (GEOID_CD{congress}_20 and GEOID_COUNTY_20 cols).

    Returns df with columns: cd_geoid, county_fips, state_fips, district_num, crosswalk_year."""
    cd_col = next(col for col in df.columns if col.startswith("GEOID_CD"))
    df = df.rename(columns={cd_col: CD_GEOID_COL, "GEOID_COUNTY_20": std_col.COUNTY_FIPS_COL})
    df["state_fips"] = df[CD_GEOID_COL].str[:2]
    df["district_num"] = df[CD_GEOID_COL].str[2:]
    # Census uses CENSUS_TERRITORY_ATLARGE_CODE for non-voting at-large territory districts,
    # but unitedstates.io stores territory delegates with district=0 → LEGISLATORS_ATLARGE_CODE.
    # Normalize so the join works.
    territory_mask = df["state_fips"].isin(TERRITORY_FIPS_LIST) & (df["district_num"] == CENSUS_TERRITORY_ATLARGE_CODE)
    df.loc[territory_mask, "district_num"] = LEGISLATORS_ATLARGE_CODE
    df.loc[territory_mask, CD_GEOID_COL] = df.loc[territory_mask, "state_fips"] + LEGISLATORS_ATLARGE_CODE
    df[CROSSWALK_YEAR_COL] = crosswalk_year
    return df


def get_crosswalk_years(time_periods: pd.Series, crosswalk_df: pd.DataFrame) -> pd.Series:
    """Maps each `time_period` year to the start year of the crosswalk whose district
    boundaries were in effect: the newest crosswalk starting on or before that year.
    Years before the earliest crosswalk (only the lookback year that
    get_women_congress_by_county_df keeps for January exits, which is dropped from county
    output) use the earliest one."""
    crosswalk_years = sorted(crosswalk_df[CROSSWALK_YEAR_COL].unique())

    def pick(year: int) -> int:
        in_effect = [cw_year for cw_year in crosswalk_years if cw_year <= year]
        return in_effect[-1] if in_effect else crosswalk_years[0]

    return time_periods.astype(int).map(pick)


def merge_reps_to_counties(reps: pd.DataFrame, crosswalk_df: pd.DataFrame) -> pd.DataFrame:
    """Attributes each House rep to every county their district overlaps, using the
    crosswalk in effect for the rep's year. At-large reps are attributed to every county
    in their state. `reps` needs `state_fips`, `time_period` and a district column.
    Reps in multi-district states with a non-numeric or blank district can't be placed
    and are dropped."""
    reps = reps.copy()
    reps[CROSSWALK_YEAR_COL] = get_crosswalk_years(reps[std_col.TIME_PERIOD_COL], crosswalk_df)

    # A rep is at-large when their state has a single district in the crosswalk that year, or
    # when their own district is coded at-large (0 in congress-legislators; "AL" or "00" in
    # other sources). The second case covers a state whose seat count changed after the
    # crosswalk in effect was published, so the rep is at-large but the crosswalk is not.
    at_large = crosswalk_df.groupby([CROSSWALK_YEAR_COL, "state_fips"])["district_num"].agg(
        lambda districts: set(districts) == {LEGISLATORS_ATLARGE_CODE}
    )
    at_large_keys = set(at_large[at_large].index)
    district_num = pd.to_numeric(reps[DISTRICT], errors="coerce")
    is_at_large = pd.Series(
        [key in at_large_keys for key in zip(reps[CROSSWALK_YEAR_COL], reps["state_fips"])], index=reps.index
    )
    is_at_large |= (district_num == 0) | (reps[DISTRICT].astype(str).str.upper() == "AL")
    is_numbered = ~is_at_large & district_num.notna()

    keys = [CROSSWALK_YEAR_COL, "state_fips", std_col.COUNTY_FIPS_COL]
    state_counties = crosswalk_df[keys].drop_duplicates()
    at_large_county = reps[is_at_large].merge(state_counties, on=[CROSSWALK_YEAR_COL, "state_fips"], how="left")

    numbered = reps[is_numbered].copy()
    numbered[CD_GEOID_COL] = numbered["state_fips"] + district_num[is_numbered].astype(int).astype(str).str.zfill(2)
    numbered_county = numbered.merge(
        crosswalk_df[[CD_GEOID_COL, CROSSWALK_YEAR_COL, std_col.COUNTY_FIPS_COL]],
        on=[CD_GEOID_COL, CROSSWALK_YEAR_COL],
        how="left",
    )

    return pd.concat([at_large_county, numbered_county], ignore_index=True)


def expand_members_to_counties(members_df: pd.DataFrame, crosswalk_df: pd.DataFrame) -> pd.DataFrame:
    """Expands a per-member-per-year df to per-member-per-county-per-year.

    Senators are attributed to all counties in their state.
    House reps are attributed to every county whose district overlaps theirs.

    Each year uses the district boundaries in effect that year (see COUNTY_CD_CROSSWALK_FILES).

    Returns df with columns: time_period, county_fips, state_fips, name."""
    members_df = merge_utils.merge_state_ids(members_df, keep_postal=True)

    state_to_counties = crosswalk_df[[std_col.COUNTY_FIPS_COL, "state_fips"]].drop_duplicates()

    sens = members_df[members_df[TYPE] == "sen"].copy()
    sens_county = sens.merge(state_to_counties, on="state_fips", how="left")

    reps_county = merge_reps_to_counties(members_df[members_df[TYPE] == "rep"], crosswalk_df)

    keep_cols = [std_col.TIME_PERIOD_COL, std_col.COUNTY_FIPS_COL, "state_fips", NAME]
    combined = pd.concat([sens_county[keep_cols], reps_county[keep_cols]])
    return combined.dropna(subset=[std_col.COUNTY_FIPS_COL])


def load_women_line_items(extra_cols: List[str] | None = None, include_statewide_exec: bool = False) -> pd.DataFrame:
    """Loads CAWP's line items (one row per woman per year per office) with
    state FIPS/postal codes and a string time_period.

    Parameters:
        extra_cols: CAWP columns to load beyond the shared set (e.g. District)
        include_statewide_exec: also load the statewide executive export (governors,
            lieutenant governors), which CAWP's unfiltered export omits"""
    usecols = [ID, YEAR, STATE, FIRST_NAME, LAST_NAME, POSITION, RACE_ETH, *(extra_cols or [])]
    files = [CAWP_LINE_ITEMS_FILE, CAWP_STATEWIDE_EXEC_FILE] if include_statewide_exec else [CAWP_LINE_ITEMS_FILE]
    df = pd.concat([gcs_to_bq_util.load_csv_as_df_from_data_dir("cawp", f, usecols=usecols) for f in files])

    # keep only valid rows
    df = df.dropna(subset=[STATE, RACE_ETH])

    # CAWP repeats a woman's rows when she changed party (or her party is spelled two ways),
    # which would count her twice in the same office and year. The repeats agree on
    # race_ethnicity in the current export. Some also differ on District, but only for
    # state legislators, whose district is never used, so keeping the first loses nothing.
    df = df.drop_duplicates(subset=[ID, YEAR, POSITION, STATE])

    # standardize postal codes (can't just swap codes because Michigan is also MI)
    df[STATE] = df[STATE].replace(
        {
            "Northern Mariana Islands - MI": "Northern Mariana Islands - MP",
            "American Samoa - AM": "American Samoa - AS",
        }
    )
    df[std_col.STATE_POSTAL_COL] = df[STATE].str[-2:]

    # merge in FIPS codes
    df = merge_utils.merge_state_ids(df, keep_postal=True)
    df = df.drop(columns=[STATE])

    # rename year
    df = df.rename(columns={YEAR: std_col.TIME_PERIOD_COL})
    df[std_col.TIME_PERIOD_COL] = df[std_col.TIME_PERIOD_COL].astype(str)

    return df


def _name_tokens(name) -> set:
    """Lowercase ASCII tokens of a name, plus the whole name joined, so "Brown-Waite",
    "Brown Waite" and "Waite" all share a token."""
    if not isinstance(name, str) or not name:
        return set()
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    parts = [re.sub("[^a-z]", "", part) for part in re.split(r"[\s\-]+", ascii_name)]
    return {part for part in [*parts, "".join(parts)] if part}


def assign_legislator_districts(women_reps: pd.DataFrame, members_df: pd.DataFrame) -> pd.DataFrame:
    """Replaces CAWP's House district with the one congress-legislators records that year.

    CAWP lists each member's most recent district for every year she served, so years
    before a redistricting carry the wrong district. Each CAWP row is matched to the woman
    who held a House seat in the same state and year with a shared last name; first name
    or nickname breaks ties (Loretta and Linda Sanchez). Rows from years the members data
    doesn't cover are dropped, as are rows for a member who left in the first week of
    January, since the totals don't count that year either.

    Raises ValueError for any other row that matches no one or more than one member, so a
    spelling change can't silently drop or misplace a member."""
    women_reps = women_reps.drop(columns=[DISTRICT], errors="ignore")
    women_reps = women_reps[women_reps[std_col.TIME_PERIOD_COL].isin(members_df[std_col.TIME_PERIOD_COL])]
    house_women = members_df[(members_df[TYPE] == "rep") & (members_df[GENDER] == "F")]

    keys = [std_col.STATE_POSTAL_COL, std_col.TIME_PERIOD_COL]
    pairs = (
        women_reps.reset_index(drop=True)
        .reset_index()
        .merge(house_women[[*keys, DISTRICT, LEGISLATOR_FIRST, LEGISLATOR_LAST, LEGISLATOR_NICKNAME]], on=keys)
    )
    pairs = pairs[
        [bool(_name_tokens(cawp) & _name_tokens(leg)) for cawp, leg in zip(pairs[LAST_NAME], pairs[LEGISLATOR_LAST])]
    ]
    first_match = pd.Series(
        [
            bool(_name_tokens(cawp) & (_name_tokens(first) | _name_tokens(nick)))
            for cawp, first, nick in zip(pairs[FIRST_NAME], pairs[LEGISLATOR_FIRST], pairs[LEGISLATOR_NICKNAME])
        ],
        index=pairs.index,
        dtype=bool,
    )
    shares_last_name = pairs.groupby("index")["index"].transform("size") > 1
    # several members share her last name and her first name picks out none or several
    first_name_matches = first_match[shares_last_name].groupby(pairs.loc[shares_last_name, "index"]).sum()
    pairs = pairs[~shares_last_name | first_match]

    ambiguous_rows = set(first_name_matches[first_name_matches != 1].index)
    ambiguous = women_reps.reset_index(drop=True).loc[sorted(ambiguous_rows)]
    if not ambiguous.empty:
        raise ValueError(f"CAWP House rows match more than one legislator:\n{ambiguous[[ID, *keys, LAST_NAME]]}")

    matched = pairs.drop(columns=["index", LEGISLATOR_FIRST, LEGISLATOR_LAST, LEGISLATOR_NICKNAME])
    unmatched = women_reps.reset_index(drop=True).drop(index=pairs["index"])
    matched_member_years = set(zip(matched[ID], matched[std_col.TIME_PERIOD_COL].astype(int)))
    # Assumes each person has one name in both sources, so a name mismatch fails her first
    # in-range year, which has no earlier match to excuse it.
    left_in_january = [
        (member_id, int(year) - 1) in matched_member_years
        for member_id, year in zip(unmatched[ID], unmatched[std_col.TIME_PERIOD_COL])
    ]
    unexplained = unmatched[[not left for left in left_in_january]]
    if not unexplained.empty:
        raise ValueError(f"CAWP House rows match no legislator:\n{unexplained[[ID, *keys, FIRST_NAME, LAST_NAME]]}")

    return matched


def get_women_congress_by_county_df(crosswalk_df: pd.DataFrame, members_df: pd.DataFrame) -> pd.DataFrame:
    """Loads CAWP women Congress data and expands to county level. House districts come
    from members_df (see assign_legislator_districts), not CAWP.

    Returns df with columns: time_period, county_fips, race_ethnicity, name."""
    df = load_women_line_items()

    df = df[df[POSITION].isin(POSITION_LABELS[CONGRESS].keys())].copy()
    df[POSITION] = df[POSITION].apply(lambda x: POSITION_LABELS[CONGRESS][x])
    df[NAME] = df[POSITION] + " " + df[FIRST_NAME] + " " + df[LAST_NAME]

    state_to_counties = crosswalk_df[[std_col.COUNTY_FIPS_COL, "state_fips"]].drop_duplicates()

    sens = df[df[POSITION] == POSITION_LABELS[CONGRESS]["sen"]].copy()
    sens_county = sens.merge(state_to_counties, on="state_fips", how="left")

    # territory delegates represent entire territory (like senators represent entire state)
    delegates = df[df[POSITION] == POSITION_LABELS[CONGRESS]["U.S. Delegate"]].copy()
    delegates_county = delegates.merge(state_to_counties, on="state_fips", how="left")

    # County data starts at ACS_EARLIEST_YEAR; the year before is kept so a member who left
    # in the first week of January that year is still recognized as having served before.
    reps = df[
        (df[POSITION] == POSITION_LABELS[CONGRESS]["rep"])
        & (df[std_col.TIME_PERIOD_COL].astype(int) >= int(ACS_EARLIEST_YEAR) - 1)
    ]
    reps = assign_legislator_districts(reps, members_df)
    reps_county = merge_reps_to_counties(reps, crosswalk_df)

    keep_cols = [std_col.TIME_PERIOD_COL, std_col.COUNTY_FIPS_COL, RACE_ETH, NAME]
    combined = pd.concat([sens_county[keep_cols], delegates_county[keep_cols], reps_county[keep_cols]])
    return combined.dropna(subset=[std_col.COUNTY_FIPS_COL])


def generate_county_breakdown(members_df: pd.DataFrame, last_year: int) -> pd.DataFrame:
    """Builds county-level congressional representation data by race.

    Covers US Congress (House + Senate) only; state legislature has no
    national county-to-district crosswalk.

    members_df: US Congress members per year, from get_us_congress_members_df()
    last_year: most recent year of CAWP data. Years after ACS_CURRENT_YEAR are kept and
      merged with the most recent ACS population, as at state and national level.

    Returns df with one row per county x year (ACS_EARLIEST_YEAR through last_year) x race
    with Congress metrics and a us_congress_districts column (comma-separated district numbers)."""
    crosswalk_df = load_county_crosswalk()
    # each crosswalk covers its Congress's two years; later years would silently reuse its boundaries
    newest_crosswalk_end_year = int(crosswalk_df[CROSSWALK_YEAR_COL].max()) + 1
    if last_year > newest_crosswalk_end_year:
        raise ValueError(
            f"CAWP data runs through {last_year} but the newest county crosswalk in "
            f"COUNTY_CD_CROSSWALK_FILES covers through {newest_crosswalk_end_year}; add the new Congress's crosswalk"
        )
    county_years = get_consecutive_time_periods(first_year=int(ACS_EARLIEST_YEAR), last_year=last_year)

    # --- total congress members per county per year ---
    members_county = expand_members_to_counties(members_df.copy(), crosswalk_df)
    members_county = members_county[members_county[std_col.TIME_PERIOD_COL].isin(county_years)]

    congress_totals = (
        members_county.groupby([std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL])[NAME]
        .apply(list)
        .reset_index()
        .rename(columns={NAME: std_col.CONGRESS_NAMES})
    )
    congress_totals[std_col.CONGRESS_COUNT] = congress_totals[std_col.CONGRESS_NAMES].apply(len).astype(float)

    # --- districts per county (used only in _current table, so from the most recent year's crosswalk) ---
    latest_crosswalk_year = get_crosswalk_years(pd.Series([county_years[-1]]), crosswalk_df).iloc[0]
    latest_crosswalk = crosswalk_df[crosswalk_df[CROSSWALK_YEAR_COL] == latest_crosswalk_year]
    # exclude non-numeric district codes (e.g. "ZZ" for territories without voting districts)
    crosswalk_voting = latest_crosswalk[pd.to_numeric(latest_crosswalk["district_num"], errors="coerce").notna()]
    county_districts = (
        crosswalk_voting.groupby(std_col.COUNTY_FIPS_COL)["district_num"]
        .apply(lambda ds: ",".join("At-Large" if d == "00" else str(int(d)) for d in sorted(ds)))
        .reset_index()
        .rename(columns={"district_num": CONGRESSIONAL_DISTRICTS_COL})
    )

    # --- women congress members per county per year per race ---
    women_county = get_women_congress_by_county_df(crosswalk_df, members_df)
    women_county = women_county[women_county[std_col.TIME_PERIOD_COL].isin(county_years)]

    # all-races women count and names per county per year
    women_all = women_county.groupby([std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL])[NAME].apply(list).reset_index()
    women_all[std_col.W_ALL_RACES_CONGRESS_COUNT] = women_all[NAME].apply(len).astype(float)
    women_all[std_col.W_ALL_RACES_CONGRESS_NAMES] = women_all[NAME].apply(lambda names: ",".join(names))
    women_all = women_all.drop(columns=[NAME])

    # per-race women count and names per county per year
    women_county = handle_other_and_multi_races(women_county)
    women_by_race = (
        women_county.groupby([std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL, RACE_ETH])[NAME]
        .apply(list)
        .reset_index()
        .rename(columns={NAME: std_col.W_THIS_RACE_CONGRESS_NAMES})
    )
    women_by_race[std_col.W_THIS_RACE_CONGRESS_COUNT] = (
        women_by_race[std_col.W_THIS_RACE_CONGRESS_NAMES].apply(len).astype(float)
    )
    women_by_race[std_col.W_THIS_RACE_CONGRESS_NAMES] = women_by_race[std_col.W_THIS_RACE_CONGRESS_NAMES].apply(
        lambda names: ",".join(names)
    )

    # --- scaffold: county x year x race ---
    race_groups = list(CAWP_RACE_GROUPS_TO_STANDARD.keys()) + [Race.ALL.value]
    all_county_fips = crosswalk_df[std_col.COUNTY_FIPS_COL].unique().tolist()
    scaffold = pd.DataFrame({std_col.COUNTY_FIPS_COL: all_county_fips})
    scaffold[std_col.TIME_PERIOD_COL] = [county_years] * len(scaffold)
    scaffold = scaffold.explode(std_col.TIME_PERIOD_COL).reset_index(drop=True)
    scaffold[RACE_ETH] = [race_groups] * len(scaffold)
    scaffold = scaffold.explode(RACE_ETH).reset_index(drop=True)

    # derive state_fips from county_fips, then merge in state/county names
    scaffold["state_fips"] = scaffold[std_col.COUNTY_FIPS_COL].str[:2]
    scaffold = merge_utils.merge_state_ids(scaffold, keep_postal=True)
    scaffold = merge_utils.merge_county_names(scaffold)

    # --- merge totals and women counts ---
    df = scaffold.merge(congress_totals, on=[std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL], how="left")
    df[std_col.CONGRESS_COUNT] = df[std_col.CONGRESS_COUNT].fillna(0)

    df = df.merge(women_all, on=[std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL], how="left")
    df[std_col.W_ALL_RACES_CONGRESS_COUNT] = df[std_col.W_ALL_RACES_CONGRESS_COUNT].fillna(0)
    df[std_col.W_ALL_RACES_CONGRESS_NAMES] = df[std_col.W_ALL_RACES_CONGRESS_NAMES].fillna("")

    # for ALL race rows, copy all-races count to this_race count
    df = df.merge(
        women_by_race,
        on=[std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL, RACE_ETH],
        how="left",
    )
    df[std_col.W_THIS_RACE_CONGRESS_COUNT] = df[std_col.W_THIS_RACE_CONGRESS_COUNT].fillna(0)
    df[std_col.W_THIS_RACE_CONGRESS_NAMES] = df[std_col.W_THIS_RACE_CONGRESS_NAMES].replace("", float("nan"))
    all_mask = df[RACE_ETH] == Race.ALL.value
    df.loc[all_mask, std_col.W_THIS_RACE_CONGRESS_COUNT] = df.loc[all_mask, std_col.W_ALL_RACES_CONGRESS_COUNT]
    df.loc[all_mask, std_col.W_THIS_RACE_CONGRESS_NAMES] = df.loc[all_mask, std_col.W_ALL_RACES_CONGRESS_NAMES]

    # --- standardize race columns ---
    df[std_col.RACE_CATEGORY_ID_COL] = df[RACE_ETH].apply(
        lambda x: "ALL" if x == Race.ALL.value else CAWP_RACE_GROUPS_TO_STANDARD.get(x, x)
    )
    std_col.add_race_columns_from_category_id(df)
    df = df.drop(columns=[RACE_ETH, "state_fips"])

    # --- compute pct metrics ---
    df[std_col.PCT_OF_CONGRESS] = round(df[std_col.W_THIS_RACE_CONGRESS_COUNT] / df[std_col.CONGRESS_COUNT] * 100, 1)
    df[std_col.PCT_OF_W_CONGRESS] = round(
        df[std_col.W_THIS_RACE_CONGRESS_COUNT] / df[std_col.W_ALL_RACES_CONGRESS_COUNT] * 100, 1
    ).fillna(0)

    df = df.drop(columns=[std_col.W_ALL_RACES_CONGRESS_COUNT, std_col.W_ALL_RACES_CONGRESS_NAMES])

    df = merge_utils.merge_yearly_pop_numbers(df, RACE, cast(GEO_TYPE, COUNTY_LEVEL))
    df = generate_pct_rel_inequity_col(
        df,
        std_col.PCT_OF_W_CONGRESS,
        std_col.POPULATION_PCT_COL,
        std_col.W_CONGRESS_PCT_INEQUITY,
    )
    df = zero_out_pct_rel_inequity(
        df,
        cast(GEO_TYPE, COUNTY_LEVEL),
        RACE,
        {std_col.PCT_OF_CONGRESS: std_col.W_CONGRESS_PCT_INEQUITY},
        std_col.POPULATION_PCT_COL,
    )

    df = df.rename(
        columns={
            std_col.POPULATION_COL: CAWP_POP_COL,
            std_col.POPULATION_PCT_COL: CAWP_POP_PCT_COL,
        }
    )

    # add districts column (static from crosswalk)
    df = df.merge(county_districts, on=std_col.COUNTY_FIPS_COL, how="left")

    sort_cols = [
        std_col.TIME_PERIOD_COL,
        std_col.COUNTY_FIPS_COL,
        std_col.RACE_CATEGORY_ID_COL,
    ]
    return df.sort_values(by=sort_cols).reset_index(drop=True)


def _build_congress_member_entries(raw_legislators_json: list, years: list) -> list:
    """Iterates over legislators and terms to produce one entry per member per year served.

    Returns:
        list of dicts with keys: ID, NAME, TYPE, STATE_POSTAL_COL, TIME_PERIOD_COL, DISTRICT.
        DISTRICT is the House district number (int) for representatives, None for senators."""
    entries = []
    seen_keys: set = set()
    for legislator in raw_legislators_json:
        for term in legislator[TERMS]:
            term_years = extract_term_years(term)
            for year in term_years:
                year = str(year)
                if year not in years:
                    continue
                govtrack_id = legislator[CONGRESS_JSON_ID]["govtrack"]
                key = (govtrack_id, year)
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                title = (
                    f"{POSITION_LABELS[CONGRESS][term[TYPE]]}" if term[STATE] not in TERRITORY_POSTALS else "U.S. Del."
                )
                full_name = f"{title} {legislator[NAME][FIRST]} {legislator[NAME][LAST]}"
                entries.append(
                    {
                        ID: govtrack_id,
                        NAME: full_name,
                        TYPE: term[TYPE],
                        std_col.STATE_POSTAL_COL: term[STATE],
                        std_col.TIME_PERIOD_COL: year,
                        DISTRICT: term.get("district"),
                        GENDER: legislator.get("bio", {}).get(GENDER),
                        LEGISLATOR_FIRST: legislator[NAME][FIRST],
                        LEGISLATOR_LAST: legislator[NAME][LAST],
                        LEGISLATOR_NICKNAME: legislator[NAME].get(NICKNAME),
                    }
                )
    return entries


def get_us_congress_members_df(last_year: int | None = None):
    """Fetches historic and current Congress data and returns one row per member per year,
    preserving the House district number for use in county-level joins.

    Parameters:
        last_year: optional final year for the time range; derived from source data if not provided
    Returns:
        df with columns: ID, NAME, TYPE, state_postal, time_period, DISTRICT.
        DISTRICT is an int for House members, None for senators."""
    raw_historical = gcs_to_bq_util.fetch_json_from_web(US_CONGRESS_HISTORICAL_URL)
    raw_current = gcs_to_bq_util.fetch_json_from_web(US_CONGRESS_CURRENT_URL)
    years = get_consecutive_time_periods(last_year=last_year)
    entries = _build_congress_member_entries([*raw_historical, *raw_current], years)
    return pd.DataFrame.from_dict(entries)


def get_us_congress_totals_df(members_df: pd.DataFrame):
    """Aggregates the pre-fetched members df to one row per state-year.

    Returns df with columns: time_period, state_postal, CONGRESS_NAMES, CONGRESS_COUNT"""
    df = members_df.copy()
    df = df.groupby([std_col.STATE_POSTAL_COL, std_col.TIME_PERIOD_COL])[NAME].apply(list).reset_index()
    df = df.rename(columns={NAME: std_col.CONGRESS_NAMES})
    df[std_col.CONGRESS_COUNT] = df[std_col.CONGRESS_NAMES].apply(len).astype(float)
    return df


def merge_total_cols(scaffold_congress_df, scaffold_stleg_df, us_congress_df, state_leg_df):
    """Merges previously made congress df and state_leg_df info into the incoming scaffold df
    Parameters:
        scaffold_congress_df: df containing a row for every combo of
            "time_period" for valid us congress totals X "state_postal" X "race_ethnicity
        scaffold_stleg_df: df containing a row for every combo of
            "time_period" for valid state leg totals X "state_postal" X "race_ethnicity
        congress_df: df containing a row for every legislator-term
        state_leg_df: df containing a row for every "time_period" X "state_fips"

    Returns:
        df with a column "us_congress_total_count" ints count of total members in the state/year,
        and column "us_congress_total_names" a string list of those same members"""

    # merge in CONGRESS calculated counts and name lists by state/year where they exist;
    df_congress_totals = pd.merge(
        scaffold_congress_df,
        us_congress_df,
        on=[std_col.TIME_PERIOD_COL, std_col.STATE_POSTAL_COL],
        how="left",
    )
    # fill counts with 0 and names with empty string where no info available
    df_congress_totals[std_col.CONGRESS_COUNT] = df_congress_totals[std_col.CONGRESS_COUNT].fillna(0)
    df_congress_totals[std_col.CONGRESS_NAMES] = df_congress_totals[std_col.CONGRESS_NAMES].fillna("")

    # merge in STATE LEG counts by state/year where they exist;
    df_stateleg_totals = pd.merge(
        scaffold_stleg_df,
        state_leg_df,
        on=[std_col.TIME_PERIOD_COL, std_col.STATE_FIPS_COL],
        how="left",
    )

    df = pd.merge(df_congress_totals, df_stateleg_totals, on=MERGE_COLS, how="left")

    # fill counts with null where no info available
    df[std_col.STLEG_COUNT] = df[std_col.STLEG_COUNT].astype(float)

    return df


def get_women_dfs():
    """Fetches CAWP data counts of women by race by year by state,
    generates three dfs, each with rows for every woman
    in U.S. Congress, state/territory legislature, governor's office, or lieutenant
    governor's office in any year

    Returns :
        [women_us_congress_df, women_state_leg_df, women_governor_df, women_lt_governor_df]
            each with rows
            per woman officeholder, columns "time_period" by year and "state_postal",
            "race_ethnicity" with specific CAWP race strings"""

    df = load_women_line_items(include_statewide_exec=True)

    women_dfs = []

    for gov_level in [CONGRESS, STATE_LEG, GOVERNOR, LT_GOVERNOR]:
        # keep only line items for this level of government
        df_gov_level = df.copy().loc[df[POSITION].isin(POSITION_LABELS[gov_level].keys())]
        # standardize gov. titles between sources
        df_gov_level[POSITION] = df_gov_level[POSITION].apply(lambda x: POSITION_LABELS[gov_level][x])
        # consolidate name columns
        df_gov_level[NAME] = df_gov_level[POSITION] + " " + df_gov_level[FIRST_NAME] + " " + df_gov_level[LAST_NAME]
        df_gov_level = df_gov_level.drop(columns=[FIRST_NAME, LAST_NAME, POSITION])
        women_dfs.append(df_gov_level)
    return women_dfs


def merge_women_cols(scaffold_df, women_df, gov_level: str, preserve_races: bool = False):
    """Merges previously made CAWP df info into the incoming scaffold df
    Parameters:
        scaffold_df: df containing a row for every combo of
            "time_period" X "state_postal" X "race_ethnicity
        women_df: df containing a row for every woman in US Congress, State Leg, or governor's office
        gov_level: string to choose the level of government to add cols for,
            one of CONGRESS, STATE_LEG, GOVERNOR, or LT_GOVERNOR
        preserve_races (optional boolean): if True will calculate the counts and names
            per race and merge "_this_race" cols, if False will perform the
            calculations for the Race.ALL.value race group and merge the "_all_races" cols

    Returns:
        df with rows for "time_period" X "state_postal" X (optional RACE_ETH), and
        _count cols for state_leg and us_congress of total women members in
            the state/year/each race or all races
        and _names cols with string lists of those same members"""

    df = women_df.copy()

    groupby_cols = [*STATE_COLS, std_col.TIME_PERIOD_COL]

    needed_cols = groupby_cols[:]
    needed_cols.append(NAME)

    names_col = None
    count_col = None

    if preserve_races:
        df = handle_other_and_multi_races(df)
        needed_cols.append(RACE_ETH)
        groupby_cols.append(RACE_ETH)

        count_col, names_col, _, _ = LEVEL_WOMEN_COLS[gov_level]
    else:
        _, _, count_col, names_col = LEVEL_WOMEN_COLS[gov_level]

    # remove unneeded cols
    df = df[needed_cols]

    # collapse yr/state/race rows, combine names into a list
    df = df.groupby(groupby_cols)[NAME].apply(list).reset_index()
    df = df.rename(columns={NAME: names_col})

    # generate counts by counting the # of names
    df[count_col] = df[names_col].apply(lambda list: len(list)).astype(float)

    df = pd.merge(scaffold_df, df, on=groupby_cols, how="left")
    df[count_col] = df[count_col].fillna(0)
    df[names_col] = df[names_col].fillna("")

    return df


def get_state_leg_totals_df():
    """Loads state legislature denominator tables from locally-cached CSV files
    (data/cawp/cawp_state_leg_{fips}.csv). Files are maintained by
    frontend/scripts/refresh_cawp_data.ts and committed to the repo.

    Returns: df with "time_period", "state_fips", and state_leg_total_count cols
    """
    all_fips = list(FIPS_TO_STATE_TABLE_MAP.keys()) + list(TERRITORY_FIPS_LIST)
    dfs = []
    for fips in all_fips:
        df = gcs_to_bq_util.load_csv_as_df_from_data_dir(
            "cawp",
            f"cawp_state_leg_{fips}.csv",
            dtype={"state_fips": str, "time_period": str},
        )
        dfs.append(df)

    df = pd.concat(dfs).rename(columns={STLEG_TOTALS_FILE_COUNT_COL: std_col.STLEG_COUNT})
    # Strip footnote markers (e.g. "1982*") so years join cleanly against the scaffold.
    df[std_col.TIME_PERIOD_COL] = df[std_col.TIME_PERIOD_COL].str.extract(r"(\d{4})")[0]
    df = df.dropna(subset=[std_col.TIME_PERIOD_COL])
    return df.sort_values(by=[std_col.TIME_PERIOD_COL, std_col.STATE_FIPS_COL]).reset_index(drop=True)


def get_data_recent_year(state_leg_df: pd.DataFrame) -> int:
    """Returns the most recent year for which all CAWP source data is available.

    Takes the minimum of:
    - max "Years Served" in the CAWP numerator CSV, capped at the current calendar year
      (the CSV contains future projected terms for already-elected members)
    - min of the max time_period for each state/territory in the denominator CSVs
      (ensures all populations have data for the returned year)

    Capping at today's year prevents including future election cycles that exist
    in the source data but have not yet occurred."""
    current_year = datetime.date.today().year
    numerator_df = gcs_to_bq_util.load_csv_as_df_from_data_dir("cawp", CAWP_LINE_ITEMS_FILE, usecols=[YEAR])
    max_numerator = min(int(numerator_df[YEAR].max()), current_year)
    # For each state/territory, find its max year; then take the minimum across all states.
    # This ensures we only claim a year is "current" when all states have data for it.
    per_state_max_years = state_leg_df.groupby(std_col.STATE_FIPS_COL)[std_col.TIME_PERIOD_COL].max().astype(int)
    max_stleg = min(int(per_state_max_years.min()), current_year)
    return min(max_numerator, max_stleg)


def combine_states_to_national(df):
    """Takes the df that contains rows for every year/race by state and territory,
    and combines those rows into a national dataset

    Parameters:
        df: dataframe containing a row for every combination of state/race/year
    Output:
        df same dataframe summed to a national level with a row per race/year"""

    state_cols = [*STATE_COLS]
    groupby_cols = [
        std_col.TIME_PERIOD_COL,
        std_col.RACE_CATEGORY_ID_COL,
        std_col.RACE_OR_HISPANIC_COL,
    ]
    df_counts = df.copy().drop(state_cols, axis=1)
    df_counts = df_counts.groupby(groupby_cols, as_index=False)[
        [
            std_col.CONGRESS_COUNT,
            std_col.W_ALL_RACES_CONGRESS_COUNT,
            std_col.W_THIS_RACE_CONGRESS_COUNT,
            std_col.STLEG_COUNT,
            std_col.W_ALL_RACES_STLEG_COUNT,
            std_col.W_THIS_RACE_STLEG_COUNT,
            std_col.GOV_COUNT,
            std_col.W_ALL_RACES_GOV_COUNT,
            std_col.W_THIS_RACE_GOV_COUNT,
            std_col.LT_GOV_COUNT,
            std_col.W_ALL_RACES_LT_GOV_COUNT,
            std_col.W_THIS_RACE_LT_GOV_COUNT,
            std_col.EXEC_COUNT,
            std_col.W_ALL_RACES_EXEC_COUNT,
            std_col.W_THIS_RACE_EXEC_COUNT,
        ]
    ].agg("sum", min_count=1)

    df_counts[std_col.STATE_FIPS_COL] = US_FIPS
    df_counts[std_col.STATE_NAME_COL] = US_NAME
    df_counts[std_col.STATE_POSTAL_COL] = US_ABBR

    return df_counts


def get_consecutive_time_periods(first_year: int = DEFAULT_CONGRESS_FIRST_YR, last_year: int | None = None):
    """Generates a list of consecutive time periods in the "YYYY" format

    Parameters:
        first_year: optional int to start the list; defaults to 1915
            which is two years before the first woman in US Congress
        last_year: optional int to be the last element in the list;
            defaults to get_data_recent_year() when not provided
    Returns:
        a list of string years (e.g. ["1999", "2000", "2001"])"""
    if last_year is None:
        last_year = get_data_recent_year(get_state_leg_totals_df())
    return [str(x) for x in list(range(first_year, last_year + 1))]


def get_state_level_fips():
    """Returns list of 2-letter strings for state and territory fips codes"""
    return STATE_LEVEL_FIPS_LIST


def add_aian_api_rows(df, last_year: int):
    """Adds new rows for the combined AIAN_API race group

    df: rows by CAWP race group, with each level of government's names and denominator cols
    last_year: most recent year of CAWP data. Years after ACS_CURRENT_YEAR are kept: they merge
      with the most recent ACS population, like every other race group."""

    # only keep rows with years that will get population
    target_time_periods = get_consecutive_time_periods(first_year=int(ACS_EARLIEST_YEAR), last_year=last_year)
    df_aian_api_rows = df[df[std_col.TIME_PERIOD_COL].isin(target_time_periods)]

    # only keep rows with races to be combined
    df_aian_api_rows = df_aian_api_rows.loc[df_aian_api_rows[RACE_ETH].isin(AIAN_API_RACES)]

    level_denom_cols_map = {
        CONGRESS: [
            std_col.CONGRESS_COUNT,
            std_col.CONGRESS_NAMES,
            std_col.W_ALL_RACES_CONGRESS_COUNT,
            std_col.W_ALL_RACES_CONGRESS_NAMES,
        ],
        STATE_LEG: [
            std_col.STLEG_COUNT,
            std_col.W_ALL_RACES_STLEG_COUNT,
            std_col.W_ALL_RACES_STLEG_NAMES,
        ],
        GOVERNOR: [
            std_col.GOV_COUNT,
            std_col.W_ALL_RACES_GOV_COUNT,
            std_col.W_ALL_RACES_GOV_NAMES,
        ],
        LT_GOVERNOR: [
            std_col.LT_GOV_COUNT,
            std_col.W_ALL_RACES_LT_GOV_COUNT,
            std_col.W_ALL_RACES_LT_GOV_NAMES,
        ],
    }

    aian_api_dfs = []

    for gov_level in [CONGRESS, STATE_LEG, GOVERNOR, LT_GOVERNOR]:
        # specific columns needed for this level of government
        count_col, names_col, _, _ = LEVEL_WOMEN_COLS[gov_level]
        level_denom_cols = level_denom_cols_map[gov_level]

        # only keep needed columns
        df_aian_api_rows_gov_level = df_aian_api_rows.copy()[
            [std_col.TIME_PERIOD_COL, *STATE_COLS, names_col]
        ].reset_index(drop=True)

        # combine the race rows, and their lists of names
        df_aian_api_rows_gov_level = df_aian_api_rows_gov_level.groupby(
            [std_col.TIME_PERIOD_COL, *STATE_COLS], as_index=False
        )[names_col].agg(lambda nested_list: [x for list in nested_list for x in list])

        # remove any duplicates if a women was in both of the combined race groups
        df_aian_api_rows_gov_level[names_col] = df_aian_api_rows_gov_level[names_col].apply(set).apply(list)

        df_aian_api_rows_gov_level[count_col] = (
            df_aian_api_rows_gov_level[names_col].apply(lambda list: len(list)).astype(float)
        )
        df_aian_api_rows_gov_level[RACE_ETH] = Race.AIAN_API.value
        df_aian_api_rows_gov_level = df_aian_api_rows_gov_level.reset_index(drop=True)

        # re-merge with this to preserve the non-summed rows like "total_congress_count", etc
        # could use either Asian or AIAN, the totals would be the same
        orig_df = df.copy()
        df_denom_cols_aian_api_rows = orig_df.copy().loc[orig_df[RACE_ETH] == "Asian American/Pacific Islander"]

        denom_cols = [std_col.TIME_PERIOD_COL, *STATE_COLS, *level_denom_cols]

        df_denom_cols = df_denom_cols_aian_api_rows[denom_cols].reset_index(drop=True)

        # add back on the COLUMNS that didn't need to sum
        df_aian_api_rows_gov_level = pd.merge(
            df_aian_api_rows_gov_level,
            df_denom_cols,
            on=[std_col.TIME_PERIOD_COL, *STATE_COLS],
        ).reset_index(drop=True)

        # store for later merging on cols
        aian_api_dfs.append(df_aian_api_rows_gov_level)

    # merge combo race rows cols from each level of government
    df_aian_api_rows = aian_api_dfs[0]
    for df_level in aian_api_dfs[1:]:
        df_aian_api_rows = pd.merge(
            df_aian_api_rows,
            df_level,
            on=[std_col.TIME_PERIOD_COL, *STATE_COLS, RACE_ETH],
        )
    df_aian_api_rows = df_aian_api_rows.reset_index(drop=True)

    # add COMBO AIAN_API RACE ROWS onto the original race groups ROWS
    df = pd.concat([df, df_aian_api_rows], axis="rows").reset_index(drop=True)

    return df


def build_base_rows_df(
    us_congress_totals_df,
    state_leg_totals_df,
    women_us_congress_df,
    women_state_leg_df,
    women_governor_df,
    women_lt_governor_df,
    race_list: List[str],
    last_year: int | None = None,
):
    """Builds out a scaffold of rows with YEAR/STATE/RACE combos,
    then merges columns for:
    - TOTAL CONGRESS, WOMEN IN CONGRESS, WOMEN THIS RACE IN CONGRESS
    - TOTAL STATE LEG, WOMEN IN STATE LEG, WOMEN THIS RACE STATE LEG
    - TOTAL GOVERNORS, WOMEN GOVERNORS, WOMEN THIS RACE GOVERNORS
    - TOTAL LT. GOVERNORS, WOMEN LT. GOVERNORS, WOMEN THIS RACE LT. GOVERNORS

    Parameters:
        us_congress_totals_df: prev. processed df with congress info from unitedstates project
        state_leg_totals_df: prev. processed df with state leg info from CAWP state info pages
        women_us_congress_df: prev. processed df with women in US Congress info from CAWP database
        women_state_leg_df: prev. processed df with women in state leg. info from CAWP database
        women_governor_df: prev. processed df with women governors info from CAWP database
        women_lt_governor_df: prev. processed df with women lt. governors info from CAWP database
        race_list: a list of strings representing which races should be included in this base chunk
        last_year: optional final year for the scaffold; derived from source data if not provided

    Returns: a df with rows per year/state/race from race list, with columns incl.
        US CONGRESS, STATE LEG, GOVERNOR, and LT. GOVERNOR counts for TOTAL, WOMEN ALL RACE, and WOMEN THIS RACE
    """

    # create chunks with needed COLUMNS
    df_congress_scaffold = scaffold_df_by_year_by_state_by_race_list(
        race_list, DEFAULT_CONGRESS_FIRST_YR, last_year=last_year
    )
    df_stleg_scaffold = scaffold_df_by_year_by_state_by_race_list(
        race_list, DEFAULT_STLEG_FIRST_YR, last_year=last_year
    )

    df_total_cols = merge_total_cols(
        df_congress_scaffold.copy(),
        df_stleg_scaffold,
        us_congress_totals_df,
        state_leg_totals_df,
    )

    df_w_any_race_us_congress_cols = merge_women_cols(df_congress_scaffold.copy(), women_us_congress_df, CONGRESS)

    # intentionally merging onto congress scaffold because we can have
    #  STLEG WOMEN COUNTS back further than the STLEG TOTALS
    df_w_any_race_state_leg_cols = merge_women_cols(df_congress_scaffold.copy(), women_state_leg_df, STATE_LEG)

    # for the ALL rows, the ALL_W cols will be the same as the W_THIS_RACE cols
    # so don't need to waste time recalculating them
    if race_list == [Race.ALL.value]:
        df_w_this_race_us_congress_cols = df_w_any_race_us_congress_cols.copy().rename(
            columns={
                std_col.W_ALL_RACES_CONGRESS_NAMES: std_col.W_THIS_RACE_CONGRESS_NAMES,
                std_col.W_ALL_RACES_CONGRESS_COUNT: std_col.W_THIS_RACE_CONGRESS_COUNT,
            }
        )
        df_w_this_race_state_leg_cols = df_w_any_race_state_leg_cols.copy().rename(
            columns={
                std_col.W_ALL_RACES_STLEG_NAMES: std_col.W_THIS_RACE_STLEG_NAMES,
                std_col.W_ALL_RACES_STLEG_COUNT: std_col.W_THIS_RACE_STLEG_COUNT,
            }
        )
    else:
        df_w_this_race_us_congress_cols = merge_women_cols(
            df_congress_scaffold.copy(),
            women_us_congress_df,
            CONGRESS,
            preserve_races=True,
        )
        df_w_this_race_state_leg_cols = merge_women_cols(
            df_congress_scaffold.copy(),
            women_state_leg_df,
            STATE_LEG,
            preserve_races=True,
        )

    # combine COLUMN chunks
    df = pd.merge(df_congress_scaffold, df_total_cols, on=MERGE_COLS)
    df = pd.merge(df, df_w_any_race_us_congress_cols, on=MERGE_COLS)
    df = pd.merge(df, df_w_this_race_us_congress_cols, on=MERGE_COLS)
    df = pd.merge(df, df_w_any_race_state_leg_cols, on=MERGE_COLS)
    df = pd.merge(df, df_w_this_race_state_leg_cols, on=MERGE_COLS)

    # executive offices: one seat per place per year, so totals derive from the scaffold
    for gov_level, women_df in [(GOVERNOR, women_governor_df), (LT_GOVERNOR, women_lt_governor_df)]:
        this_count_col, this_names_col, all_count_col, all_names_col = LEVEL_WOMEN_COLS[gov_level]
        df_w_any_race_cols = merge_women_cols(df_congress_scaffold.copy(), women_df, gov_level)
        if race_list == [Race.ALL.value]:
            df_w_this_race_cols = df_w_any_race_cols.copy().rename(
                columns={all_names_col: this_names_col, all_count_col: this_count_col}
            )
        else:
            df_w_this_race_cols = merge_women_cols(
                df_congress_scaffold.copy(), women_df, gov_level, preserve_races=True
            )
        df = pd.merge(df, df_w_any_race_cols, on=MERGE_COLS)
        df = pd.merge(df, df_w_this_race_cols, on=MERGE_COLS)

    df[std_col.GOV_COUNT] = get_governor_totals(df)
    df[std_col.LT_GOV_COUNT] = get_lt_governor_totals(df)

    return df


def get_office_totals(df: pd.DataFrame, women_all_races_count_col: str, first_year_by_fips: dict) -> pd.Series:
    """Executive offices have one seat per place per year. CAWP lists a woman for every year she
    served any part of, so a mid-term succession between two women puts two in the same
    place-year; the denominator rises to match so the share stays within 100%.

    Parameters:
        df: rows per year/state/race with the women all races count column for this office
        women_all_races_count_col: that count column
        first_year_by_fips: first year each place has the office; places not listed never do
    Returns:
        series of total seat counts, null where the place has no such office that year"""
    totals = df[women_all_races_count_col].clip(lower=1).astype(float)
    first_year = df[std_col.STATE_FIPS_COL].map(first_year_by_fips)
    has_office = first_year.notna() & (df[std_col.TIME_PERIOD_COL].astype(int) >= first_year)
    return totals.where(has_office)


def get_governor_totals(df: pd.DataFrame) -> pd.Series:
    """Governor seats per state/territory/year, null for DC and for years before a place's
    first counted governor (see GOVERNOR_FIRST_YEAR)"""
    first_year_by_fips = {fips: GOVERNOR_FIRST_YEAR.get(fips, 0) for fips in GOVERNOR_FIPS}
    return get_office_totals(df, std_col.W_ALL_RACES_GOV_COUNT, first_year_by_fips)


def get_lt_governor_totals(df: pd.DataFrame) -> pd.Series:
    """Lieutenant governor seats per state/year from the committed reference file
    (data/cawp/cawp_lt_gov_offices.csv), null where a state has no statewide-elected
    lieutenant governor that year"""
    offices = gcs_to_bq_util.load_csv_as_df_from_data_dir("cawp", CAWP_LT_GOV_OFFICES_FILE, dtype={"state_fips": str})
    first_year_by_fips = dict(zip(offices["state_fips"], offices["first_year"]))
    totals = get_office_totals(df, std_col.W_ALL_RACES_LT_GOV_COUNT, first_year_by_fips)
    last_year = df[std_col.STATE_FIPS_COL].map(dict(zip(offices["state_fips"], offices["last_year"])))
    return totals.where(last_year.isna() | (df[std_col.TIME_PERIOD_COL].astype(int) <= last_year))


def handle_other_and_multi_races(df):
    """
    Parameters:
        df which includes rows per women legislator, with a RACE_ETH column
           containing a string of either: a single CAWP race or multiple
           CAWP races separated by commas

    Returns:
        df where the original comma-containing "multiple specific race" rows have their
        RACE_ETH value replaced by a list of specific CAWP races. Equivalent rows
        are added with race labeled as MULTI_OTHER_TMP, and "Multiracial Alone"
        are renamed, allowing these 2 types of multi- to be combined in the aggregation
    """
    # convert comma separated names string into list, doesn't affect single race strings
    df[RACE_ETH] = df[RACE_ETH].str.split(", ")

    # rows with multiple specific races will sum later with
    # CAWP's incoming "multiracial alone"
    # (after the split, every value is a list; a list of 2+ races is a multiracial woman).
    # Skip lists that already name CAWP_MULTI: the explode below gives those women
    # their multiracial row, and tagging them too would count them twice.
    df_multiple_specific = df[
        df[RACE_ETH].apply(lambda x: isinstance(x, list) and len(x) > 1 and CAWP_MULTI not in x)
    ].copy()
    df_multiple_specific[RACE_ETH] = CAWP_MULTI
    df = pd.concat([df, df_multiple_specific])

    # create individual race rows from multiple specific rows
    df = df.explode(RACE_ETH)

    return df


def extract_term_years(term):
    """
    Extract years from a term, with special handling for those finishing their term in the first weeks of January.

    Args:
        term (dict): Dictionary containing start and end date keys

    Returns:
        list: Years of the term
    """
    term_years = list(range(int(term[START][:4]), int(term[END][:4]) + 1))

    # If the term ended the first week of January, don't count that year (to align with CAWP)
    if term[END][5:7] == "01" and int(term[END][9:]) <= 7:
        term_years = term_years[:-1]

    return term_years
