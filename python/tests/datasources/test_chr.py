from unittest import mock
from pandas._testing import assert_frame_equal
from datasources.chr import CHRData, CHR_DIR, CHR_FILE_LOOKUP
from ingestion.chr_utils import get_primary_data_year_for_topic
import ingestion.standardized_columns as std_col
import pandas as pd
import os
from test_utils import _load_xlsx_as_df_from_real_data_dir

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_DIR = os.path.join(THIS_DIR, os.pardir, "data")
GOLDEN_DIR = os.path.join(TEST_DIR, CHR_DIR, "golden_data")

GOLDEN_DATA = {
    "race_and_ethnicity_county_current": os.path.join(GOLDEN_DIR, "race_and_ethnicity_county_current.csv"),
    "race_and_ethnicity_county_historical": os.path.join(GOLDEN_DIR, "race_and_ethnicity_county_historical.csv"),
}
EXP_DTYPE = {"state_fips": str, "county_fips": str, "time_period": str}


@mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None)
@mock.patch(
    "ingestion.gcs_to_bq_util.load_xlsx_as_df_from_data_dir",
    side_effect=_load_xlsx_as_df_from_real_data_dir,
)
def test_write_to_bq_race_county(
    mock_xlsx_data_dir: mock.MagicMock,
    mock_bq: mock.MagicMock,
):
    subset_dict = {
        "2011": CHR_FILE_LOOKUP["2011"],
        "2024": CHR_FILE_LOOKUP["2024"],
        "2025": CHR_FILE_LOOKUP["2025"],
    }

    with mock.patch.dict("datasources.chr.CHR_FILE_LOOKUP", subset_dict, clear=True):
        datasource = CHRData()
        datasource.write_to_bq("dataset", "gcs_bucket", demographic="race_and_ethnicity")

    assert mock_xlsx_data_dir.call_count == 2 * 3  # only testing subset; 3 years of source files

    # calls writing COUNTY CURRENT and COUNTY HISTORICAL to bq
    assert mock_bq.call_count == 2

    actual_current_df, _, table_name = mock_bq.call_args_list[0][0]
    expected_current_df = pd.read_csv(GOLDEN_DATA[table_name], dtype=EXP_DTYPE)
    assert table_name == "race_and_ethnicity_county_current"
    # actual_current_df.to_csv(GOLDEN_DATA[table_name], index=False)

    assert_frame_equal(
        actual_current_df,
        expected_current_df,
        check_like=True,
    )

    actual_historical_df, _, table_name = mock_bq.call_args_list[1][0]
    expected_historical_df = pd.read_csv(GOLDEN_DATA[table_name], dtype=EXP_DTYPE)
    assert table_name == "race_and_ethnicity_county_historical"
    # actual_historical_df.to_csv(GOLDEN_DATA[table_name], index=False)

    assert_frame_equal(
        actual_historical_df,
        expected_historical_df,
        check_like=True,
    )


def test_preventable_hosp_skips_per_1k_releases():
    # Releases 2015-2018 report discharges per 1,000 Medicare enrollees, a different measure
    for release_year in ["2015", "2016", "2017", "2018"]:
        assert get_primary_data_year_for_topic(std_col.PREVENTABLE_HOSP_PREFIX, release_year) is None
    assert get_primary_data_year_for_topic(std_col.PREVENTABLE_HOSP_PREFIX, "2019") == "2016"
