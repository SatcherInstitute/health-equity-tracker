import os
from unittest import mock
import pandas as pd
import pytest
from pandas._testing import assert_frame_equal
from datasources.cdc_cdi import CDCCdiData
from test_utils import load_golden_df

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_DIR = os.path.join(THIS_DIR, os.pardir, "data")
GOLDEN_DIR = os.path.join(TEST_DIR, CDCCdiData.DIRECTORY, "golden_data")

RATE = "lack_reliable_transportation_pct_rate"
SUPPRESSED = "lack_reliable_transportation_pct_rate_is_suppressed"
RATIO = "lack_reliable_transportation_ratio_age_adjusted"


def _load_test_csv(directory, filename, dtype=None, usecols=None, **_kwargs):
    # fixture is a slice of the real file: Georgia (full), Florida (module not used in 2023),
    # Rhode Island (a "##" 0.0% estimate), Pennsylvania ("*" no data) and the United States
    return pd.read_csv(os.path.join(TEST_DIR, directory, filename), dtype=dtype, usecols=usecols)


def _run(demographic: str, geographic: str):
    with mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None) as mock_bq, mock.patch(
        "ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_test_csv
    ):
        CDCCdiData().write_to_bq("dataset", "gcs_bucket", demographic=demographic, geographic=geographic)
    return {call[0][2]: (call[0][0], call[1]["column_types"]) for call in mock_bq.call_args_list}


@pytest.mark.parametrize(
    "demographic,geographic",
    [
        ("alls", "state"),
        ("alls", "national"),
        ("race_and_ethnicity", "state"),
        ("race_and_ethnicity", "national"),
        ("sex", "state"),
        ("sex", "national"),
        ("age", "state"),
        ("age", "national"),
    ],
)
def test_write_to_bq_matches_golden(demographic: str, geographic: str):
    tables = _run(demographic, geographic)

    current_suffix = "-with_age_adjust" if demographic == "race_and_ethnicity" else ""
    expected_names = {
        f"{demographic}_{geographic}_current{current_suffix}",
        f"{demographic}_{geographic}_historical",
    }
    assert set(tables) == expected_names

    for table_name, (df, col_types) in tables.items():
        # add_df_to_bq rejects a schema that does not match the frame's columns
        assert set(col_types) == set(df.columns)
        assert col_types[RATE] == "FLOAT64"
        assert col_types[SUPPRESSED] == "BOOL"
        assert (RATIO in df.columns) == table_name.endswith("-with_age_adjust")

        # df.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
        assert_frame_equal(
            df.reset_index(drop=True),
            load_golden_df(GOLDEN_DIR, table_name),
            check_like=True,
        )


def test_georgia_race_current_values():
    df, _ = _run("race_and_ethnicity", "state")["race_and_ethnicity_state_current-with_age_adjust"]
    ga = df[df["state_fips"] == "13"].set_index("race_and_ethnicity")

    assert ga.loc["All", RATE] == 9.2
    assert ga.loc["Black or African American (NH)", RATE] == 14.4
    # 15.8 / 6.2 age-adjusted prevalence
    assert ga.loc["Black or African American (NH)", RATIO] == 2.55
    assert ga.loc["White (NH)", RATIO] == 1.0
    assert pd.isna(ga.loc["All", RATIO])

    # suppressed groups: no rate, flag True
    assert pd.isna(ga.loc["Asian (NH)", RATE])
    assert ga.loc["Asian (NH)", SUPPRESSED] is True


def test_missing_and_zero_footnotes():
    df, _ = _run("sex", "state")["sex_state_historical"]
    all_rows = df[df["sex"] == "All"].set_index(["state_fips", "time_period"])

    # "#": Florida did not field the module in 2023, so missing rather than suppressed
    assert pd.isna(all_rows.loc[("12", "2023"), RATE])
    assert all_rows.loc[("12", "2023"), SUPPRESSED] is False
    # Florida 2022 has a value
    assert not pd.isna(all_rows.loc[("12", "2022"), RATE])

    sex_rows = df.set_index(["state_fips", "time_period", "sex"])
    # "*": Pennsylvania 2023 has no data available, also missing rather than suppressed
    assert pd.isna(sex_rows.loc[("42", "2023", "All"), RATE])
    assert sex_rows.loc[("42", "2023", "All"), SUPPRESSED] is False


def test_rejects_unsupported_breakdowns():
    with pytest.raises(ValueError):
        CDCCdiData().write_to_bq("dataset", "gcs_bucket", demographic="race_and_ethnicity", geographic="county")


def test_no_ratio_beside_suppressed_rate():
    df, _ = _run("race_and_ethnicity", "state")["race_and_ethnicity_state_current-with_age_adjust"]
    # Rhode Island multiracial: crude suppressed, age-adjusted published
    ri_multi = df[(df["state_fips"] == "44") & (df["race_and_ethnicity"] == "Two or more races (NH)")]
    assert ri_multi[SUPPRESSED].tolist() == [True]
    assert pd.isna(ri_multi[RATIO].iloc[0])


def test_current_uses_each_states_most_recent_year():
    df, _ = _run("sex", "state")["sex_state_current"]
    all_rows = df[df["sex"] == "All"].set_index("state_fips")

    # Georgia fielded the module in 2023: 2023 value
    assert all_rows.loc["13", RATE] == 9.2
    # Florida skipped 2023, so its 2022 value is current
    historical, _ = _run("sex", "state")["sex_state_historical"]
    fl_2022 = historical[
        (historical["state_fips"] == "12") & (historical["time_period"] == "2022") & (historical["sex"] == "All")
    ]
    assert all_rows.loc["12", RATE] == fl_2022[RATE].iloc[0]
    assert pd.isna(all_rows.loc["12", SUPPRESSED])
    # Pennsylvania has no data in either year: still listed, as missing rather than suppressed
    assert pd.isna(all_rows.loc["42", RATE])
    assert all_rows.loc["42", SUPPRESSED] is False
    # one row per place and group, each saying which year it is from
    assert not df.duplicated(subset=["state_fips", "sex"]).any()
    years = df[df["sex"] == "All"].set_index("state_fips")["time_period"]
    assert years.to_dict() == {"12": "2022", "13": "2023", "42": "2023", "44": "2023"}


def test_alls_have_only_overall_rows():
    df, _ = _run("alls", "state")["alls_state_current"]
    assert not {"race_and_ethnicity", "race_category_id", "sex", "age"} & set(df.columns)
    assert not df.duplicated(subset=["state_fips"]).any()
    assert df.set_index("state_fips").loc["13", RATE] == 9.2


SHARE = "lack_reliable_transportation_pct_share"
POP_SHARE = "cdi_18plus_population_pct"


def test_shares_only_for_complete_groups():
    df, _ = _run("age", "state")["age_state_current"]
    ga = df[df["state_fips"] == "13"].set_index("age")
    # 13.4% of 3,961,648 adults 18-44, of 794,689 estimated across the three bins
    assert ga.loc["18-44", SHARE] == 66.8
    assert ga.loc["18-44", POP_SHARE] == 47.8
    assert ga.loc["All", SHARE] == 100.0

    def _load_without_ga_65(*args, **kwargs):
        source = _load_test_csv(*args, **kwargs)
        is_ga_65 = (source["locationid"].astype(str) == "13") & (source["stratificationid1"] == "AGE65P")
        source.loc[is_ga_65, "datavalue"] = None
        source.loc[is_ga_65, "datavaluefootnotesymbol"] = "****"
        return source

    with mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None) as mock_bq, mock.patch(
        "ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_without_ga_65
    ):
        CDCCdiData().write_to_bq("dataset", "gcs_bucket", demographic="age", geographic="state")
    df = next(call[0][0] for call in mock_bq.call_args_list if call[0][2] == "age_state_current")

    # a suppressed 65+ rate would leave two bins summing to 100%, so Georgia gets no shares
    ga = df[df["state_fips"] == "13"]
    assert ga[[SHARE, POP_SHARE]].isna().all().all()
    assert ga.set_index("age").loc["18-44", RATE] == 13.4
    # other states are unaffected
    assert df.set_index(["state_fips", "age"]).loc[("44", "18-44"), SHARE] == 61.9


def test_race_has_no_shares():
    df, _ = _run("race_and_ethnicity", "national")["race_and_ethnicity_national_current-with_age_adjust"]
    assert not {SHARE, POP_SHARE} & set(df.columns)
