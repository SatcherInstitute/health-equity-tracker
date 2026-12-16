# pylint: disable=unused-argument
import os
from unittest import mock
import pandas as pd
from datasources.decia_2010_territory_population import Decia2010TerritoryPopulationData

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
REAL_DATA_DIR = os.path.abspath(os.path.join(THIS_DIR, os.pardir, os.pardir, os.pardir, "data"))


def _load_json_as_df_from_real_data_dir(directory, filename, dtype=None):
    return pd.read_json(os.path.join(REAL_DATA_DIR, directory, filename), dtype=dtype)


@mock.patch("ingestion.gcs_to_bq_util.load_json_as_df_from_data_dir", side_effect=_load_json_as_df_from_real_data_dir)
@mock.patch("ingestion.gcs_to_bq_util.add_df_to_bq", return_value=None)
def testWriteToBqTableMeta(mock_bq: mock.MagicMock, mock_json: mock.MagicMock):
    Decia2010TerritoryPopulationData().write_to_bq("dataset", "gcs_bucket")

    # every table holds the 2010 Decennial Census of the Island Areas
    assert mock_bq.call_count == 3
    for call in mock_bq.call_args_list:
        assert call.kwargs["table_meta"] == {"topics": {"population": {"min": "2010", "max": "2010"}}}
