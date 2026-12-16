from unittest import mock
import os
import pandas as pd
from pandas._testing import assert_frame_equal
from datasources.age_adjust_cdc_hiv import AgeAdjustCDCHiv

# Current working directory.
THIS_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_DIR = os.path.join(THIS_DIR, os.pardir, "data", "cdc_hiv_age_adjustment")

GOLDEN_INTEGRATION_DATA_NATIONAL = os.path.join(
    TEST_DIR, "golden_data", "race_and_ethnicity_national_current-with_age_adjust.csv"
)
GOLDEN_INTEGRATION_DATA_STATE = os.path.join(
    TEST_DIR, "golden_data", "race_and_ethnicity_state_current-with_age_adjust.csv"
)


def _load_df_from_bigquery(*args, **kwargs):
    dataset, table_name = args
    print("mocking read of HET tables (pre age-adjusted):", f"{dataset}-{table_name}")
    # BigQuery returns the STRING time_period column as str
    dtype = {**kwargs["dtype"], "time_period": str}
    race_age_df = pd.read_csv(os.path.join(TEST_DIR, f"{table_name}.csv"), dtype=dtype)

    return race_age_df


SOURCE_TABLE_META = {"topics": {"hiv_deaths": {"min": "2022", "max": "2022"}}}


# Integration tests
@mock.patch("ingestion.gcs_to_bq_util.load_table_meta_from_bigquery", return_value=SOURCE_TABLE_META)
@mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None)
@mock.patch("ingestion.gcs_to_bq_util.load_df_from_bigquery", side_effect=_load_df_from_bigquery)
def testWriteToBq(
    mock_race_age: mock.MagicMock,
    mock_bq: mock.MagicMock,
    mock_meta: mock.MagicMock,
):
    adjust = AgeAdjustCDCHiv()
    kwargs = {
        "filename": "test_file.csv",
        "metadata_table_id": "test_metadata",
        "table_name": "output_table",
    }

    adjust.write_to_bq("dataset", "gcs_bucket", **kwargs)

    # (RACE/AGE + RACE) X (STATE + NATIONAL)
    assert mock_race_age.call_count == 4
    called_bq_tables = [call[0][1] for call in mock_race_age.call_args_list]
    assert called_bq_tables == [
        "multi_race_age_national",
        "race_and_ethnicity_national_current",
        "multi_race_age_state",
        "race_and_ethnicity_state_current",
    ]

    # NATIONAL + STATE
    assert mock_bq.call_count == 2

    dtype = {
        "state_fips": str,
        "time_period": str,
        "death_ratio_age_adjusted": float,
    }

    national_df, _national_dataset, national_table_name = mock_bq.call_args_list[0][0]
    # national_df.to_csv(national_table_name, index=False)
    assert national_table_name == "race_and_ethnicity_national_current-with_age_adjust"
    expected_national_df = pd.read_csv(GOLDEN_INTEGRATION_DATA_NATIONAL, dtype=dtype, index_col=False)
    assert_frame_equal(national_df, expected_national_df, check_like=True)

    state_df, _state_dataset, state_table_name = mock_bq.call_args_list[1][0]
    # state_df.to_csv(state_table_name, index=False)
    assert state_table_name == "race_and_ethnicity_state_current-with_age_adjust"
    expected_state_df = pd.read_csv(GOLDEN_INTEGRATION_DATA_STATE, dtype=dtype, index_col=False)
    assert_frame_equal(state_df, expected_state_df, check_like=True)

    # the current race tables carry time_period, so it must survive the merge and stay STRING
    for call in mock_bq.call_args_list:
        assert call[1]["column_types"]["time_period"] == "STRING"

    # each age-adjusted table carries its source race table's years
    assert [call.args for call in mock_meta.call_args_list] == [
        ("cdc_hiv_data", "race_and_ethnicity_national_current"),
        ("cdc_hiv_data", "race_and_ethnicity_state_current"),
    ]
    for call in mock_bq.call_args_list:
        assert call.kwargs["table_meta"] == SOURCE_TABLE_META
