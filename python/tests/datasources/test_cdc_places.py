import os
from unittest import mock
import pandas as pd
import pytest
from pandas._testing import assert_frame_equal
from datasources.cdc_places import CDCPlacesData
from test_utils import load_golden_df

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_DIR = os.path.join(THIS_DIR, os.pardir, "data")
GOLDEN_DIR = os.path.join(TEST_DIR, CDCPlacesData.DIRECTORY, "golden_data")
EXP_DTYPE = {"county_fips": str, "state_fips": str, "time_period": str}


def _load_test_csv(directory, filename, dtype=None, usecols=None, **_kwargs):
    # fixtures are slices of the real files. 2025 release: the 11 metro Atlanta counties, one Alabama
    # county and the national row PLACES includes (which the datasource must drop). 2024 release:
    # Miami-Dade and Broward (Florida skipped the module in 2023), Clayton and the national row.
    return pd.read_csv(os.path.join(TEST_DIR, directory, filename), dtype=dtype, usecols=usecols)


@mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None)
@mock.patch("ingestion.gcs_to_bq_util.load_csv_as_df_from_data_dir", side_effect=_load_test_csv)
def test_write_to_bq_alls_county(mock_csv: mock.MagicMock, mock_bq: mock.MagicMock):
    CDCPlacesData().write_to_bq("dataset", "gcs_bucket", demographic="alls", geographic="county")

    assert mock_csv.called
    assert mock_bq.call_count == 1

    actual_df, _, table_name = mock_bq.call_args_list[0][0]
    assert table_name == "alls_county_current"
    assert mock_bq.call_args_list[0][1]["column_types"] == {
        "time_period": "STRING",
        "county_fips": "STRING",
        "state_fips": "STRING",
        "state_name": "STRING",
        "county_name": "STRING",
        "lack_reliable_transportation_pct_rate": "FLOAT64",
    }

    # national row dropped; crude values only (Clayton 15.5 crude vs 15.4 age-adjusted)
    assert "59" not in actual_df["county_fips"].values
    rates = actual_df.set_index("county_fips")["lack_reliable_transportation_pct_rate"]

    # Georgia is in the 2025 release, so its 2024-release value (19.0) is not used
    assert actual_df["county_fips"].value_counts()["13063"] == 1
    assert rates["13063"] == 15.5

    # Florida is only in the 2024 release, so its counties come from there
    assert rates["12086"] == 13.1
    assert rates["12011"] == 9.9
    years = actual_df.set_index("county_fips")["time_period"]
    assert years["12086"] == "2022"
    assert years["13063"] == "2023"

    # the topic spans the years of every state's latest release
    assert mock_bq.call_args_list[0][1]["table_meta"] == {
        "topics": {"lack_reliable_transportation": {"min": "2022", "max": "2023"}}
    }

    # actual_df.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
    assert_frame_equal(actual_df, load_golden_df(GOLDEN_DIR, table_name, EXP_DTYPE), check_like=True)


def test_write_to_bq_rejects_breakdowns():
    with pytest.raises(ValueError):
        CDCPlacesData().write_to_bq("dataset", "gcs_bucket", demographic="race_and_ethnicity", geographic="county")
