from unittest import mock
import os
import pandas as pd
from pandas._testing import assert_frame_equal
import json
import pytest

import ingestion.standardized_columns as std_col
from datasources.cawp import (
    handle_other_and_multi_races,
    get_governor_totals,
    get_lt_governor_totals,
    load_women_line_items,
    CAWPData,
    US_CONGRESS_HISTORICAL_URL,
    US_CONGRESS_CURRENT_URL,
    get_consecutive_time_periods,
    get_data_recent_year,
    extract_term_years,
    get_us_congress_members_df,
    DISTRICT,
    CONGRESSIONAL_DISTRICTS_COL,
    FIPS_TO_STATE_TABLE_MAP,
    LEGISLATORS_ATLARGE_CODE,
    CD_GEOID_COL,
    CROSSWALK_YEAR_COL,
    normalize_county_crosswalk,
    normalize_legacy_county_crosswalk,
    get_crosswalk_years,
    merge_reps_to_counties,
    assign_legislator_districts,
    GENDER,
    LEGISLATOR_FIRST,
    LEGISLATOR_LAST,
    LEGISLATOR_NICKNAME,
    FIRST_NAME,
    LAST_NAME,
    ID,
    generate_county_breakdown,
    load_county_crosswalk,
    COUNTY_CD_CROSSWALK_FILES,
    NAME,
    TYPE,
    get_state_leg_totals_df,
    add_aian_api_rows,
    LEVEL_WOMEN_COLS,
    RACE_ETH,
)
from ingestion import gcs_to_bq_util
from ingestion.constants import TERRITORY_FIPS_LIST
from test_utils import load_golden_df

FIPS_TO_TEST = ["02", "60"]

# UNIT TESTS


def test_extract_term_years():

    entry_with_jan = {
        "type": "rep",
        "start": "2017-01-03",
        "end": "2019-01-03",
        "state": "MI",
        "district": 5,
        "party": "Democrat",
        "phone": "202-225-3611",
        "url": "https://dankildee.house.gov",
        "rss_url": "http://dankildee.house.gov/rss.xml",
        "address": "227 Cannon House Office Building; Washington DC 20515-2205",
        "office": "227 Cannon House Office Building",
        "fax": "202-225-6393",
    }

    term_years_excluding_jan = extract_term_years(entry_with_jan)
    assert term_years_excluding_jan == [2017, 2018]

    entry_special_election = {
        "type": "sen",
        "start": "2023-01-23",
        "end": "2024-11-05",
        "how": "appointment",
        "end-type": "special-election",
        "state": "NE",
        "class": 2,
        "state_rank": "junior",
        "party": "Republican",
        "url": "https://www.ricketts.senate.gov",
        "address": "139 Russell Senate Office Building Washington DC 20510",
        "office": "139 Russell Senate Office Building",
        "phone": "202-224-4224",
    }

    term_years_special_election = extract_term_years(entry_special_election)
    assert term_years_special_election == [2023, 2024]


@mock.patch("datasources.cawp.get_data_recent_year", return_value=2025)
@mock.patch("datasources.cawp.get_state_leg_totals_df", return_value=pd.DataFrame())
def test_get_consecutive_time_periods(_mock_stleg, _mock_recent_year):
    assert get_consecutive_time_periods(2020, 2022) == ["2020", "2021", "2022"]
    default_time_periods = get_consecutive_time_periods()
    assert default_time_periods[0] == "1915"
    assert default_time_periods[-1] == "2025"


def _load_test_legislators_json(url, *_args, **_kwargs):
    if url == US_CONGRESS_HISTORICAL_URL:
        filename = "test_legislators-historical.json"
    elif url == US_CONGRESS_CURRENT_URL:
        filename = "test_legislators-current.json"
    else:
        raise ValueError(f"Unexpected URL in test: {url}")
    with open(os.path.join(TEST_DIR, filename)) as f:
        return json.load(f)


@mock.patch(
    "ingestion.gcs_to_bq_util.fetch_json_from_web",
    side_effect=_load_test_legislators_json,
)
def test_get_us_congress_members_df(mock_fetch):
    df = get_us_congress_members_df(last_year=2025)

    assert DISTRICT in df.columns

    reps = df[df["type"] == "rep"]
    sens = df[df["type"] == "sen"]

    assert not reps.empty, "expected at least one House member row"
    assert not sens.empty, "expected at least one Senate member row"
    assert reps[DISTRICT].notna().all(), "all House reps should have a district number"
    assert sens[DISTRICT].isna().all(), "all senators should have district=None"

    assert mock_fetch.call_count == 2


@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir")
def test_get_state_leg_totals_df_strips_footnote_markers(mock_load):
    """Years like '1982*' from manual CAWP downloads must be cleaned to '1982'
    so they join against the scaffold correctly."""
    mock_load.return_value = pd.DataFrame(
        {
            "time_period": ["2020", "1982*", "2019*", "bad"],
            "state_fips": ["01", "01", "01", "01"],
            "total_state_leg_count": [140, 130, 135, 0],
        }
    )
    df = get_state_leg_totals_df()
    assert set(df["time_period"].unique()) == {"1982", "2019", "2020"}
    assert "1982*" not in df["time_period"].values
    assert "bad" not in df["time_period"].values


# INTEGRATION TEST SETUP

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_DIR = os.path.join(THIS_DIR, os.pardir, "data", "cawp")
GOLDEN_DIR = os.path.join(TEST_DIR, "golden_data")

FIPS_TIME_DTYPE = {"state_fips": str, "time_period": str}


def _get_consecutive_time_periods(*args, **kwargs):
    print("mocking with reduced years", args, kwargs)
    # NOTE: ensure this end date is updated to reflect current test data set's last year
    return get_consecutive_time_periods(first_year=2018, last_year=2024)


def _fetch_json_from_web(*args):
    [url] = args
    file_name = ""
    if url == US_CONGRESS_HISTORICAL_URL:
        file_name = "test_legislators-historical.json"
    elif url == US_CONGRESS_CURRENT_URL:
        file_name = "test_legislators-current.json"
    print(f"reading mock US CONGRESS: {file_name}")
    with open(os.path.join(TEST_DIR, file_name)) as file:
        return json.load(file)


def _load_csv_as_df_from_data_dir(*args, **kwargs):
    [_folder, filename] = args

    print("MOCK READ FROM /data:", filename, kwargs)

    usecols = kwargs.get("usecols", None)

    if filename == "cawp_lt_gov_offices.csv":
        return pd.read_csv(os.path.join(TEST_DIR, f"test_input_{filename}"), dtype=kwargs.get("dtype"))

    if filename in ("cawp-by_race_and_ethnicity_time_series.csv", "cawp-statewide_executive_time_series.csv"):
        test_input_data_types = {
            "id": str,
            "year": str,
            "first_name": str,
            "middle_name": str,
            "last_name": str,
            "party": str,
            "level": str,
            "position": str,
            "state": str,
            "district": str,
            "race_ethnicity": str,
        }
        return pd.read_csv(
            os.path.join(TEST_DIR, f"test_input_{filename}"),
            dtype=test_input_data_types,
            index_col=False,
            usecols=usecols,
        )
    else:
        # fips 02 and 60 have specific fixtures; everything else uses a generic stub
        if filename not in ("cawp_state_leg_02.csv", "cawp_state_leg_60.csv"):
            filename = "cawp_state_leg_ZZ_territory.csv"
        test_input_data_types = {"state_fips": str, "time_period": str}
        return pd.read_csv(
            os.path.join(TEST_DIR, "mock_territory_leg_tables", filename),
            dtype=test_input_data_types,
            index_col=False,
        )


def _load_csv_strict_for_data_recent_year(*args, **kwargs):
    """Strict CSV loader for test_get_data_recent_year: only accepts the numerator fixture."""
    [_folder, filename] = args
    usecols = kwargs.get("usecols", None)

    if filename == "cawp-by_race_and_ethnicity_time_series.csv":
        test_input_data_types = {
            "id": str,
            "year": str,
            "first_name": str,
            "middle_name": str,
            "last_name": str,
            "party": str,
            "level": str,
            "position": str,
            "state": str,
            "district": str,
            "race_ethnicity": str,
        }
        return pd.read_csv(
            os.path.join(TEST_DIR, f"test_input_{filename}"),
            dtype=test_input_data_types,
            index_col=False,
            usecols=usecols,
        )
    else:
        raise ValueError(f"Unexpected CSV filename in test_get_data_recent_year: {filename}")


def _load_county_crosswalk():
    print("mocking load_county_crosswalk from mock_county_crosswalk.txt")
    df = pd.read_csv(
        os.path.join(TEST_DIR, "mock_county_crosswalk.txt"),
        sep="|",
        dtype=str,
        encoding="utf-8-sig",
        usecols=["GEOID_CD118_20", "GEOID_COUNTY_20"],
    )
    return normalize_county_crosswalk(df, 2023)


def _two_congress_crosswalk():
    """AL-02 covers Escambia County under 118th boundaries and Montgomery County under 119th."""
    cw_118 = pd.DataFrame({"GEOID_CD118_20": ["0102", "6098", "5000"], "GEOID_COUNTY_20": ["01053", "60010", "50001"]})
    cw_119 = pd.DataFrame({"GEOID_CD119_20": ["0102", "6098", "5000"], "GEOID_COUNTY_20": ["01101", "60010", "50001"]})
    return pd.concat(
        [normalize_county_crosswalk(cw_118, 2023), normalize_county_crosswalk(cw_119, 2025)], ignore_index=True
    )


def test_normalize_county_crosswalk():
    df = _two_congress_crosswalk()
    assert list(df[CD_GEOID_COL]) == ["0102", "6000", "5000"] * 2
    assert list(df["district_num"]) == ["02", LEGISLATORS_ATLARGE_CODE, LEGISLATORS_ATLARGE_CODE] * 2
    assert list(df[CROSSWALK_YEAR_COL]) == [2023] * 3 + [2025] * 3


def test_get_crosswalk_years():
    years = pd.Series(["2009", "2022", "2023", "2024", "2025", "2026"])
    # before the earliest crosswalk falls back to it; otherwise the newest one in effect
    assert list(get_crosswalk_years(years, _two_congress_crosswalk())) == [2023, 2023, 2023, 2023, 2025, 2025]


def _house_member(state, year, first, last, district, gender="F", nickname=None):
    return {
        TYPE: "rep",
        GENDER: gender,
        std_col.STATE_POSTAL_COL: state,
        std_col.TIME_PERIOD_COL: year,
        DISTRICT: district,
        LEGISLATOR_FIRST: first,
        LEGISLATOR_LAST: last,
        LEGISLATOR_NICKNAME: nickname,
    }


def _cawp_rep(cawp_id, state, year, first, last):
    return {
        ID: cawp_id,
        std_col.STATE_POSTAL_COL: state,
        std_col.TIME_PERIOD_COL: year,
        FIRST_NAME: first,
        LAST_NAME: last,
    }


def test_assign_legislator_districts():
    members = pd.DataFrame(
        [
            _house_member("CA", "2009", "Nancy", "Pelosi", 8),
            _house_member("CA", "2013", "Nancy", "Pelosi", 12),
            _house_member("CA", "2009", "Linda", "Sánchez", 39),
            _house_member("CA", "2009", "Loretta", "Sanchez", 47),
            _house_member("CA", "2009", "Brad", "Sherman", 27, gender="M"),
            _house_member("FL", "2009", "Virginia", "Brown-Waite", 5, nickname="Ginny"),
            _house_member("NY", "2008", "Kirsten", "Gillibrand", 20),
        ]
    )
    women = pd.DataFrame(
        [
            # CAWP gives her most recent district for every year
            {**_cawp_rep("p", "CA", "2009", "Nancy", "Pelosi"), DISTRICT: "11"},
            {**_cawp_rep("p", "CA", "2013", "Nancy", "Pelosi"), DISTRICT: "11"},
            # sisters in the same state and year: first name breaks the tie, accents ignored
            {**_cawp_rep("li", "CA", "2009", "Linda", "Sanchez"), DISTRICT: "38"},
            {**_cawp_rep("lo", "CA", "2009", "Loretta", "Sanchez"), DISTRICT: "46"},
            {**_cawp_rep("bw", "FL", "2009", "Ginny", "Brown Waite"), DISTRICT: "5"},
            # left in the first week of January 2009, so 2009 isn't a House year for her
            {**_cawp_rep("g", "NY", "2008", "Kirsten", "Gillibrand"), DISTRICT: "20"},
            {**_cawp_rep("g", "NY", "2009", "Kirsten", "Gillibrand"), DISTRICT: "20"},
            # before the members data starts
            {**_cawp_rep("old", "NY", "1990", "Old", "Member"), DISTRICT: "1"},
        ]
    )
    result = assign_legislator_districts(women, members)
    assert sorted(zip(result[ID], result[std_col.TIME_PERIOD_COL], result[DISTRICT])) == [
        ("bw", "2009", 5),
        ("g", "2008", 20),
        ("li", "2009", 39),
        ("lo", "2009", 47),
        ("p", "2009", 8),
        ("p", "2013", 12),
    ]


def test_assign_legislator_districts_fails_loudly():
    members = pd.DataFrame(
        [
            _house_member("CA", "2009", "Linda", "Sanchez", 39),
            _house_member("CA", "2009", "Loretta", "Sanchez", 47),
        ]
    )
    with pytest.raises(ValueError, match="match no legislator"):
        assign_legislator_districts(pd.DataFrame([_cawp_rep("x", "CA", "2009", "Nancy", "Pelosy")]), members)
    with pytest.raises(ValueError, match="more than one legislator"):
        assign_legislator_districts(pd.DataFrame([_cawp_rep("x", "CA", "2009", "L.", "Sanchez")]), members)


def test_merge_reps_to_counties_uses_boundaries_in_effect():
    reps = pd.DataFrame(
        {
            "time_period": ["2024", "2025", "2025"],
            "state_fips": ["01", "01", "01"],
            DISTRICT: ["2", "2", None],
            "name": ["Rep A", "Rep B", "Rep without district"],
        }
    )
    result = merge_reps_to_counties(reps, _two_congress_crosswalk())
    # the same district number lands in different counties once the 119th boundaries apply
    assert list(zip(result["name"], result[std_col.COUNTY_FIPS_COL])) == [("Rep A", "01053"), ("Rep B", "01101")]


def test_merge_reps_to_counties_at_large_states():
    # CAWP codes Vermont's at-large seat "01" or "AL"; unitedstates.io and Census use "00"
    reps = pd.DataFrame(
        {
            "time_period": ["2024", "2024", "2024"],
            "state_fips": ["50", "50", "50"],
            DISTRICT: ["01", "AL", "0"],
            "name": ["CAWP 01", "CAWP AL", "unitedstates.io 0"],
        }
    )
    result = merge_reps_to_counties(reps, _two_congress_crosswalk())
    assert list(result[std_col.COUNTY_FIPS_COL]) == ["50001", "50001", "50001"]


def test_merge_reps_to_counties_at_large_rep_in_multi_district_crosswalk():
    """Montana was at-large through 2022 but has two districts in the 2023 crosswalk that
    earlier years use. Its at-large rep (district 0) represents every county in the state."""
    crosswalk = normalize_county_crosswalk(
        pd.DataFrame({"GEOID_CD118_20": ["3001", "3002"], "GEOID_COUNTY_20": ["30063", "30111"]}), 2023
    )
    reps = pd.DataFrame({"time_period": ["2020", "2020"], "state_fips": ["30", "30"], DISTRICT: [0, "AL"]})
    result = merge_reps_to_counties(reps, crosswalk)
    assert sorted(result[std_col.COUNTY_FIPS_COL]) == ["30063", "30063", "30111", "30111"]


def test_normalize_legacy_county_crosswalk():
    """Pre-2020 files list multi-district states by district, code single-district states 00
    (or 98 for DC) or leave them out, and use county codes that changed after 2010."""
    reference = normalize_county_crosswalk(
        pd.DataFrame(
            {
                "GEOID_CD118_20": ["0201", "0201", "1198", "3001", "3002", "5105"],
                "GEOID_COUNTY_20": ["02158", "02063", "11001", "30063", "30111", "51019"],
            }
        ),
        2023,
    )
    legacy = pd.DataFrame(
        {
            "state_fips": ["02", "02", "11", "51", "51"],
            "county": ["270", "261", "001", "515", "019"],
            "district_num": ["00", "00", "98", "05", "06"],
        }
    )
    result = normalize_legacy_county_crosswalk(legacy, 2009, reference).set_index(std_col.COUNTY_FIPS_COL)

    # Alaska and DC take the 2020 county codes; Montana, absent from the file, is at-large
    assert result.loc[["02063", "02158", "11001", "30063", "30111"], CD_GEOID_COL].tolist() == [
        "0200",
        "0200",
        "1100",
        "3000",
        "3000",
    ]
    # Bedford city (51515) maps to Bedford County, which then lies in two districts
    assert sorted(result.loc["51019", CD_GEOID_COL]) == ["5105", "5106"]
    assert set(result[CROSSWALK_YEAR_COL]) == {2009}


@mock.patch("datasources.cawp.load_county_crosswalk", side_effect=_two_congress_crosswalk)
@mock.patch("datasources.cawp.get_women_congress_by_county_df")
def test_generate_county_breakdown_reaches_years_after_acs(mock_women: mock.MagicMock, _mock_crosswalk):
    """County rows run through the latest CAWP year, past ACS_CURRENT_YEAR, and each year
    places House reps with the district boundaries in effect that year."""
    members = pd.DataFrame(
        {
            "id": ["a", "a", "b", "b"],
            NAME: ["Rep. A", "Rep. A", "Sen. B", "Sen. B"],
            TYPE: ["rep", "rep", "sen", "sen"],
            std_col.STATE_POSTAL_COL: ["AL"] * 4,
            std_col.TIME_PERIOD_COL: ["2024", "2026", "2024", "2026"],
            DISTRICT: [2, 2, None, None],
        }
    )
    mock_women.return_value = pd.DataFrame(
        {
            std_col.TIME_PERIOD_COL: ["2026"],
            std_col.COUNTY_FIPS_COL: ["01101"],
            RACE_ETH: ["White"],
            NAME: ["U.S. Rep. A"],
        }
    )

    df = generate_county_breakdown(members, last_year=2026)
    all_rows = df[df[std_col.RACE_CATEGORY_ID_COL] == "ALL"].set_index(
        [std_col.COUNTY_FIPS_COL, std_col.TIME_PERIOD_COL]
    )

    assert "2026" in set(df[std_col.TIME_PERIOD_COL])
    # AL-02 covers Escambia (01053) under 118th boundaries and Montgomery (01101) under 119th
    assert all_rows.loc[("01053", "2024"), std_col.CONGRESS_COUNT] == 2.0
    assert all_rows.loc[("01053", "2026"), std_col.CONGRESS_COUNT] == 1.0
    assert all_rows.loc[("01101", "2026"), std_col.CONGRESS_COUNT] == 2.0
    assert all_rows.loc[("01101", "2026"), std_col.PCT_OF_CONGRESS] == 50.0


@mock.patch("datasources.cawp.load_county_crosswalk", side_effect=_two_congress_crosswalk)
def test_generate_county_breakdown_requires_crosswalk_for_latest_year(_mock_crosswalk):
    """A year past the newest crosswalk's Congress fails loudly instead of reusing its boundaries."""
    members = pd.DataFrame(columns=["id", NAME, TYPE, std_col.STATE_POSTAL_COL, std_col.TIME_PERIOD_COL, DISTRICT])
    with pytest.raises(ValueError, match="add the new Congress's crosswalk"):
        generate_county_breakdown(members, last_year=2027)


def test_load_county_crosswalk_committed_files():
    """The committed Census files parse: every crosswalk loads, at-large states use code 00."""
    with mock.patch.object(gcs_to_bq_util, "DATA_DIR", os.path.join(THIS_DIR, os.pardir, os.pardir, os.pardir, "data")):
        df = load_county_crosswalk()

    assert set(df[CROSSWALK_YEAR_COL]) == set(COUNTY_CD_CROSSWALK_FILES)
    assert df[CD_GEOID_COL].notna().all()
    for crosswalk_year in COUNTY_CD_CROSSWALK_FILES:
        delaware = df[(df[CROSSWALK_YEAR_COL] == crosswalk_year) & (df["state_fips"] == "10")]
        assert set(delaware["district_num"]) == {LEGISLATORS_ATLARGE_CODE}
        # every county in the newest crosswalk is covered each year, so no county loses its senators
        assert set(df.loc[df[CROSSWALK_YEAR_COL] == crosswalk_year, std_col.COUNTY_FIPS_COL]) == set(
            df.loc[df[CROSSWALK_YEAR_COL] == max(COUNTY_CD_CROSSWALK_FILES), std_col.COUNTY_FIPS_COL]
        )

    # 2021-2022 use North Carolina's 2020 map: Guilford County whole in NC-06, which the 116th
    # Congress map split between NC-06 and NC-13
    guilford = df[df[std_col.COUNTY_FIPS_COL] == "37081"].groupby(CROSSWALK_YEAR_COL)["district_num"].agg(set)
    assert guilford[2019] == {"06", "13"}
    assert guilford[2021] == {"06"}


def test_add_aian_api_rows_keeps_years_after_acs():
    """Years after the latest ACS year get the combined group too (they merge with the
    most recent ACS population), so it doesn't stop a year or more before the other groups."""
    rows = []
    for year in ["2024", "2026"]:
        for race, names in [
            ("Asian American/Pacific Islander", ["Rep. A"]),
            ("Native American/Alaska Native/Native Hawaiian", ["Rep. B"]),
            ("White", ["Rep. C"]),
        ]:
            row = {
                std_col.TIME_PERIOD_COL: year,
                std_col.STATE_FIPS_COL: "02",
                std_col.STATE_POSTAL_COL: "AK",
                std_col.STATE_NAME_COL: "Alaska",
                RACE_ETH: race,
                std_col.CONGRESS_COUNT: 3.0,
                std_col.CONGRESS_NAMES: ["Rep. A", "Rep. B", "Rep. C"],
                std_col.STLEG_COUNT: 60.0,
                std_col.GOV_COUNT: 1.0,
                std_col.LT_GOV_COUNT: 1.0,
            }
            for count_col, names_col, all_count_col, all_names_col in LEVEL_WOMEN_COLS.values():
                row.update(
                    {
                        count_col: float(len(names)),
                        names_col: names,
                        all_count_col: 3.0,
                        all_names_col: ["Rep. A", "Rep. B", "Rep. C"],
                    }
                )
            rows.append(row)

    df = add_aian_api_rows(pd.DataFrame(rows), last_year=2026)
    combined = df[df[RACE_ETH] == "AIAN_API"].sort_values(std_col.TIME_PERIOD_COL)

    assert list(combined[std_col.TIME_PERIOD_COL]) == ["2024", "2026"]
    assert list(combined[std_col.W_THIS_RACE_CONGRESS_COUNT]) == [2.0, 2.0]
    assert sorted(combined[std_col.W_THIS_RACE_CONGRESS_NAMES].iloc[-1]) == ["Rep. A", "Rep. B"]
    assert list(combined[std_col.CONGRESS_COUNT]) == [3.0, 3.0]


def test_get_governor_totals():
    df = pd.DataFrame(
        {
            # AK: no woman; AZ: one woman; CA: two women in one year (succession);
            # AS 2020: territory with an elected governor;
            # DC: no governor; HI 1958: before statehood; AS 1977: before first elected governor
            "state_fips": ["02", "04", "06", "60", "11", "15", "60"],
            "time_period": ["2020", "2020", "2020", "2020", "2020", "1958", "1977"],
            "women_all_races_governor_count": [0.0, 1.0, 2.0, 0.0, 0.0, 0.0, 0.0],
        }
    )
    result = get_governor_totals(df)
    assert result.tolist()[:4] == [1.0, 1.0, 2.0, 1.0]
    assert result.iloc[4:].isna().all()


def test_handle_other_and_multi_races():
    df = pd.DataFrame({"name": ["A", "B"], "race_ethnicity": ["Black, Latina", "White"]})
    result = handle_other_and_multi_races(df)
    races_for_a = sorted(result.loc[result["name"] == "A", "race_ethnicity"])
    # a woman listing two races counts in each, and in the multiracial group
    assert races_for_a == ["Black", "Latina", "Multiracial Alone"]
    assert result.loc[result["name"] == "B", "race_ethnicity"].tolist() == ["White"]


@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_csv_as_df_from_data_dir)
def test_get_lt_governor_totals(_mock_load):
    df = pd.DataFrame(
        {
            # CA: office predates series; CA 2020 with two women (succession);
            # NJ before/after 2010 creation; AK before 1970 rename; ME, TN: no
            # statewide-elected office; PR: territory, not tracked
            "state_fips": ["06", "06", "34", "34", "02", "23", "47", "72"],
            "time_period": ["1915", "2020", "2009", "2010", "1969", "2020", "2020", "2020"],
            "women_all_races_lt_governor_count": [0.0, 2.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0],
        }
    )
    result = get_lt_governor_totals(df).tolist()
    assert result[:2] == [1.0, 2.0]
    assert pd.isna(result[2]) and result[3] == 1.0
    assert all(pd.isna(x) for x in result[4:])


def test_handle_other_and_multi_races_counts_listed_multiracial_once():
    # CAWP sometimes lists "Multiracial Alone" alongside a specific race
    df = pd.DataFrame({"name": ["A"], "race_ethnicity": ["Multiracial Alone, Latina"]})
    result = handle_other_and_multi_races(df)
    assert sorted(result["race_ethnicity"]) == ["Latina", "Multiracial Alone"]


@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir")
def test_load_women_line_items_drops_party_change_repeats(mock_load):
    # the same woman, office and year, listed once per party label
    mock_load.return_value = pd.DataFrame(
        {
            "ID": [1, 1, 2],
            "Years Served": [2020, 2020, 2020],
            "state": ["Georgia - GA", "Georgia - GA", "Georgia - GA"],
            "First Name": ["Ann", "Ann", "Bea"],
            "Last Name": ["Ash", "Ash", "Bell"],
            "Position": ["State Representative"] * 3,
            "race_ethnicity": ["Black", "Black", "White"],
        }
    )
    result = load_women_line_items()
    assert result["ID"].tolist() == [1, 2]


@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_csv_strict_for_data_recent_year)
def test_get_data_recent_year(_mock_load):
    state_leg_df = pd.DataFrame(
        {
            "state_fips": ["02", "02", "60", "60"],
            "time_period": ["2024", "2023", "2025", "2024"],
            "total_state_leg_count": [60, 60, 39, 39],
        }
    )
    result = get_data_recent_year(state_leg_df)
    # Fixture max year: AK (02) = 2024, AS (60) = 2025. min(2024, 2025) = 2024.
    # (Test numerator max is 2028, but current_year caps at today; min(today, 2024) = 2024 if today >= 2024.)
    assert result == 2024


@mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None)
@mock.patch("ingestion.gcs_to_bq_util.fetch_json_from_web", side_effect=_fetch_json_from_web)
@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_csv_as_df_from_data_dir)
@mock.patch("datasources.cawp.get_consecutive_time_periods", side_effect=_get_consecutive_time_periods)
@mock.patch("datasources.cawp.get_state_level_fips", return_value=FIPS_TO_TEST)
@mock.patch("datasources.cawp.load_county_crosswalk", side_effect=_load_county_crosswalk)
def testWriteToBq(
    mock_county_crosswalk: mock.MagicMock,  # county crosswalk file from TEST_DIR
    mock_test_fips: mock.MagicMock,  # only use a restricted set of FIPS codes in test
    mock_test_time_periods: mock.MagicMock,  # only use a restricted number of years in test
    mock_data_dir: mock.MagicMock,  # CAWP line items CSV + all 50-state + 6-territory leg CSVs
    mock_json_from_web: mock.MagicMock,  # reading CONGRESS TOTALS from UNITEDSTATES.IO
    mock_bq: mock.MagicMock,  # writing HET tables to HET BQ
):
    """Test overall tables output from write_to_bq method.
    Since the code generates a base_df first and then creates other state/national/names
     tables from that base, it doesn't make sense to split across multiple dag steps"""
    print("testWriteToBq()")

    kwargs_for_bq = {
        "filename": "test_file.csv",
        "metadata_table_id": "test_metadata",
        "table_name": "output_table",
    }
    cawp_data = CAWPData()
    cawp_data.write_to_bq("dataset", "gcs_bucket", **kwargs_for_bq)

    # (CONGRESS + STATE LEG) * (BY RACES + BY ALL)
    assert mock_test_fips.call_count == 4

    # CONGRESS TOTALS + ADD AIANAPI +
    # SCAFFOLD CONGRESS BY ALL + SCAFFOLD CONGRESS BY RACE +
    # SCAFFOLD STATELEG BY ALL + SCAFFOLD STATELEG BY RACE +
    # COUNTY BREAKDOWN ACS YEARS
    assert mock_test_time_periods.call_count == 7

    # CAWP LINE ITEM CSV + STATEWIDE EXEC CSV + 50 STATE LEG CSVS + 6 TERRITORY LEG CSVS +
    # get_data_recent_year() numerator CSV (usecols=[YEAR]) +
    # LT GOV OFFICES CSV (BY ALL + BY RACE) +
    # COUNTY: CAWP LINE ITEM CSV in get_women_congress_by_county_df
    assert mock_data_dir.call_count == 2 + len(FIPS_TO_STATE_TABLE_MAP) + len(TERRITORY_FIPS_LIST) + 1 + 2 + 1

    # CURRENT + HISTORICAL CONGRESS TOTALS (fetched once in write_to_bq, passed down)
    assert mock_json_from_web.call_count == 2

    # [ NATIONAL+STATE X CURRENT+HISTORICAL ] + STATE NAMES + [ COUNTY X CURRENT+HISTORICAL ]
    assert mock_bq.call_count == 7

    assert mock_county_crosswalk.call_count == 1

    (
        names_call,
        state_historical_call,
        state_current_call,
        national_historical_call,
        national_current_call,
        county_historical_call,
        county_current_call,
    ) = mock_bq.call_args_list

    # NAMES TABLE (can't really test df content due to csv weirdness)
    (_df_names, _dataset, table_name_names), _bq_types = names_call
    assert table_name_names == "race_and_ethnicity_state_historical_names"

    # STATE HISTORICAL
    (df_state_historical, _dataset, table_name), _bq_types = state_historical_call
    assert table_name == "race_and_ethnicity_state_historical"
    # df_state_historical.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(df_state_historical, load_golden_df(GOLDEN_DIR, table_name, FIPS_TIME_DTYPE), check_like=True)

    # STATE CURRENT
    (df_state_current, _dataset, table_name), _bq_types = state_current_call
    assert table_name == "race_and_ethnicity_state_current"
    # df_state_current.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(df_state_current, load_golden_df(GOLDEN_DIR, table_name, FIPS_TIME_DTYPE), check_like=True)

    # NATIONAL HISTORICAL
    (df_national_historical, _dataset, table_name), _bq_types = national_historical_call
    assert table_name == "race_and_ethnicity_national_historical"
    # df_national_historical.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(df_national_historical, load_golden_df(GOLDEN_DIR, table_name, FIPS_TIME_DTYPE), check_like=True)

    # NATIONAL CURRENT
    (df_national_current, _dataset, table_name), _bq_types = national_current_call
    assert table_name == "race_and_ethnicity_national_current"
    # df_national_current.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(df_national_current, load_golden_df(GOLDEN_DIR, table_name, FIPS_TIME_DTYPE), check_like=True)

    # COUNTY HISTORICAL
    (df_county_historical, _dataset, table_name), _bq_types = county_historical_call
    assert table_name == "race_and_ethnicity_county_historical"
    assert std_col.COUNTY_FIPS_COL in df_county_historical.columns
    assert CONGRESSIONAL_DISTRICTS_COL not in df_county_historical.columns
    # df_county_historical.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(
        df_county_historical,
        load_golden_df(GOLDEN_DIR, table_name, {std_col.COUNTY_FIPS_COL: str, std_col.TIME_PERIOD_COL: str}),
        check_like=True,
    )

    # COUNTY CURRENT
    (df_county_current, _dataset, table_name), _bq_types = county_current_call
    assert table_name == "race_and_ethnicity_county_current"
    assert std_col.COUNTY_FIPS_COL in df_county_current.columns
    assert CONGRESSIONAL_DISTRICTS_COL in df_county_current.columns
    # df_county_current.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(
        df_county_current,
        load_golden_df(GOLDEN_DIR, table_name, {std_col.COUNTY_FIPS_COL: str, std_col.TIME_PERIOD_COL: str}),
        check_like=True,
        check_exact=False,
    )
