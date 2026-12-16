# pylint: disable=unused-argument
from unittest import mock
from unittest.mock import Mock
import pytest
import os
import google.cloud.exceptions
from flask.testing import FlaskClient
from google.cloud import bigquery  # type: ignore
import pandas as pd

import json
from main import app, STATE_LEVEL_FIPS_LIST, build_manifest, export_alls, get_table_name, has_multi_demographics

# UNIT TESTS

# has multiple (acs, census_pop)
assert has_multi_demographics("health_insurance_multi_race_age_county")
assert has_multi_demographics("multi_race_and_ethnicity_age_state")
# has only one
assert not has_multi_demographics("age_state")
# has no demographic (geo_context)
assert not has_multi_demographics("county")

# age adjust special case
assert not has_multi_demographics("race_national_current-with_age_adjust")


NUM_STATES_AND_TERRITORIES = len(STATE_LEVEL_FIPS_LIST)

TEST_TABLES = [
    bigquery.Table("my-project.my-dataset.t1-sex"),
    bigquery.Table("my-project.my-dataset.t2-age"),
    bigquery.Table("my-project.my-dataset.t3-age"),
    bigquery.Table("my-project.my-county-dataset.t4-age"),
]

TABLE_META_DESCRIPTION = json.dumps({"topics": {"hiv_prep": {"min": "2017", "max": "2022"}}})


def describe_tables(mock_bq_instance, descriptions=None):
    """Has get_table return each table with metadata, or with `descriptions[table_id]`."""
    descriptions = descriptions or {}
    mock_bq_instance.get_table.side_effect = lambda ref: Mock(
        description=descriptions.get(ref.table_id, TABLE_META_DESCRIPTION)
    )


os.environ["PROJECT_ID"] = "my-project"
os.environ["EXPORT_BUCKET"] = "my-bucket"


@pytest.fixture
def client():
    """Creates a Flask test client for each test."""
    app.config["TESTING"] = True
    with app.test_client() as app_client:
        yield app_client


# TEST FULL FILE EXTRACT CALLS


@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables(mock_bq_client: mock.MagicMock, mock_split_county: mock.MagicMock, client: FlaskClient):
    # Set up mocks
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = TEST_TABLES
    describe_tables(mock_bq_instance)
    # None signals a successful county split (no error to propagate)
    mock_split_county.return_value = None

    payload = {"dataset_name": "my-dataset", "demographic": "age"}
    response = client.post("/", json=payload)

    assert response.status_code == 204
    # called once per "age" table
    assert mock_bq_instance.extract_table.call_count == 3
    # called once per "age" table, only continues for county level files
    assert mock_split_county.call_count == 3


@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables_InvalidInput(
    mock_bq_client: mock.MagicMock, mock_split_county: mock.MagicMock, client: FlaskClient
):
    response = client.post("/", json={})
    assert response.status_code == 400
    assert mock_split_county.call_count == 0


@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables_AllsWithoutDemographic(
    mock_bq_client: mock.MagicMock, mock_split_county: mock.MagicMock, client: FlaskClient
):
    # should_export_as_alls requires a demographic; a missing one (or the
    # action's empty-string default) must fail loudly before any BQ work.
    for demographic in ({}, {"demographic": ""}):
        payload = {"dataset_name": "my-dataset", "should_export_as_alls": True, **demographic}
        response = client.post("/", json=payload)

        assert response.status_code == 400
        assert b"should_export_as_alls" in response.data
    assert mock_bq_client.call_count == 0
    assert mock_split_county.call_count == 0


@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables_NoTables(
    mock_bq_client: mock.MagicMock, mock_split_county: mock.MagicMock, client: FlaskClient
):
    # Set up mocks
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = iter(())

    payload = {"dataset_name": "my-dataset", "demographic": "age"}
    response = client.post("/", json=payload)

    assert response.status_code == 500
    assert mock_split_county.call_count == 0


@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables_ExtractJobFailure(
    mock_bq_client: mock.MagicMock, mock_split_county: mock.MagicMock, client: FlaskClient
):
    # Set up mocks
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = TEST_TABLES
    describe_tables(mock_bq_instance)
    mock_split_county.return_value = None
    mock_extract_job = Mock()
    mock_bq_instance.extract_table.return_value = mock_extract_job
    mock_extract_job.result.side_effect = google.cloud.exceptions.InternalServerError("Internal")

    payload = {"dataset_name": "my-dataset", "demographic": "age"}
    response = client.post("/", json=payload)

    assert response.status_code == 500
    assert mock_split_county.call_count == 1


@mock.patch("main.export_alls")
@mock.patch("main.export_split_county_tables")
@mock.patch("google.cloud.bigquery.Client")
def testExportDatasetTables_TableWithoutMetadataWarnsAndExports(
    mock_bq_client: mock.MagicMock,
    mock_split_county: mock.MagicMock,
    mock_export_alls: mock.MagicMock,
    client: FlaskClient,
):
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = TEST_TABLES
    # t2 has no description, t3 one that isn't table metadata; t1 isn't an "age" table
    describe_tables(mock_bq_instance, {"t1-sex": None, "t2-age": None, "t3-age": "not json"})
    mock_split_county.return_value = None
    mock_export_alls.return_value = None

    payload = {"dataset_name": "my-dataset", "demographic": "age", "should_export_as_alls": True}
    response = client.post("/", json=payload)

    assert response.status_code == 200
    assert b"t2-age, t3-age." in response.data
    assert b"t1-sex" not in response.data
    # a leftover table doesn't block the rest of the source's export
    assert mock_bq_instance.extract_table.call_count == 3
    assert mock_split_county.call_count == 3
    assert mock_export_alls.call_count == 3


# TEST ADDITIONAL COUNTY-LEVEL DATASET SPLIT FUNCTIONS

_test_query_results_df = pd.DataFrame(
    {
        "county_fips": ["01001", "01002", "01003"],
        "some_condition_per_100k": [None, 1, 2],
    }
)


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch("main.get_query_results_as_df", return_value=_test_query_results_df)
@mock.patch("google.cloud.bigquery.Client")
def testExportSplitCountyTables(
    mock_bq_client: mock.MagicMock,
    mock_query_df: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
    client: FlaskClient,
):

    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = TEST_TABLES
    describe_tables(mock_bq_instance)

    payload = {"dataset_name": "my-dataset", "demographic": "age"}
    client.post("/", json=payload)

    # ensure initial call to bq client and county-level calls per state/terr
    assert mock_bq_client.call_count == 1
    assert mock_query_df.call_count == NUM_STATES_AND_TERRITORIES
    assert mock_prepare_blob.call_count == NUM_STATES_AND_TERRITORIES
    assert mock_export.call_count == NUM_STATES_AND_TERRITORIES

    # ensure generated ndjson for bq.storage matches expected ndjson
    generated_nd_json = mock_export.call_args[0][1]
    assert sorted(generated_nd_json) == sorted(_test_query_results_df.to_json(orient="records", lines=True))

    bucket_name = mock_prepare_bucket.call_args[0][0]
    assert bucket_name == os.environ["EXPORT_BUCKET"]

    # for each state/terr
    for i, fips in enumerate(STATE_LEVEL_FIPS_LIST):

        generated_query_string = mock_query_df.call_args_list[i][0][1]

        table_names = [get_table_name(x) for x in TEST_TABLES]
        expected_query_string = f"""
            SELECT *
            FROM `{table_names[3]}`
            WHERE county_fips LIKE '{fips}___'
            """

        # ensure query string is generated correctly only for county dataset
        assert generated_query_string == expected_query_string

        # ensure county level files are named as expected
        state_file_name = mock_prepare_blob.call_args_list[i][0][1]
        table = TEST_TABLES[3]
        expected_file_name = f"{table.dataset_id}-{table.table_id}-{fips}.json"
        assert state_file_name == expected_file_name


# TEST ALLS EXPORT


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch(
    "main.get_query_results_as_df",
    side_effect=lambda *_: pd.DataFrame({"sex": ["All"], "county_fips": ["01001"], "value": [1]}),
)
def testExportAllsCountyWritesPerStateSplitFiles(
    mock_query_df: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
):
    # County alls tables must be split by state so the frontend can request
    # phrma_data-alls_county_current-XX rather than the full national file.
    table = bigquery.Table("my-project.phrma_data.sex_county_current")
    export_alls(mock.Mock(), table, "my-bucket", "sex")

    blob_names = [call.args[1] for call in mock_prepare_blob.call_args_list]
    # national alls file + one per state/territory
    assert "phrma_data-alls_county_current.json" in blob_names
    assert "phrma_data-alls_county_current-01.json" in blob_names
    assert len(blob_names) == 1 + len(STATE_LEVEL_FIPS_LIST)

    # per-state queries must filter to ALLS rows and the correct state FIPS prefix
    all_queries = [call.args[1] for call in mock_query_df.call_args_list]
    state_queries = all_queries[1:]  # first is the national query
    assert all("county_fips LIKE" in q for q in state_queries)
    assert all("= 'All'" in q for q in state_queries)


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch("main.get_query_results_as_df", return_value=pd.DataFrame({"sex": ["All"], "value": [1]}))
def testExportAllsBacktickQuotesHyphenatedTable(
    mock_query_df: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
):
    # Hyphenated table ids (e.g. `non-behavioral_health_...`) must be backtick-quoted
    # or BigQuery rejects the query as a syntax error.
    table = bigquery.Table("my-project.my-dataset.non-behavioral_health_sex_national_current")
    export_alls(mock.Mock(), table, "my-bucket", "sex")

    generated_query_string = mock_query_df.call_args[0][1]
    assert f"FROM `{get_table_name(table)}`" in generated_query_string
    # The manifest gives the alls file its source table's years
    assert mock_prepare_blob.return_value.metadata == {"source_table": table.table_id}


# TEST THAT SWALLOWED FAILURES NOW SURFACE AS 500


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch("main.get_query_results_as_df", side_effect=Exception("boom"))
@mock.patch("google.cloud.bigquery.Client")
def testExportAllsFailureReturns500(
    mock_bq_client: mock.MagicMock,
    mock_query_df: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
    client: FlaskClient,
):
    # An ALLs export failure must fail the request (and thus the DAG step),
    # not be swallowed while the endpoint reports success.
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = [
        bigquery.Table("my-project.my-dataset.non-behavioral_health_sex_national_current")
    ]
    describe_tables(mock_bq_instance)

    payload = {"dataset_name": "my-dataset", "demographic": "sex", "should_export_as_alls": True}
    response = client.post("/", json=payload)

    assert response.status_code == 500
    assert b"ALLS rows" in response.data


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch("main.get_query_results_as_df", side_effect=Exception("boom"))
@mock.patch("google.cloud.bigquery.Client")
def testExportSplitCountyFailureReturns500(
    mock_bq_client: mock.MagicMock,
    mock_query_df: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
    client: FlaskClient,
):
    # A county-split failure must likewise fail the request.
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = [bigquery.Table("my-project.my-county-dataset.t4-age")]
    describe_tables(mock_bq_instance)

    payload = {"dataset_name": "my-dataset", "demographic": "age"}
    response = client.post("/", json=payload)

    assert response.status_code == 500
    assert b"county" in response.data


# TEST MANIFEST PUBLISH

RACE_YEARS = {"hiv_prep": {"min": "2017", "max": "2021"}}
SEX_YEARS = {"hiv_prep": {"min": "2018", "max": "2022"}}


def testBuildManifestGivesAllsIdsTheirSourceTablesYears():
    table_topics = {
        "race_and_ethnicity_national_current": RACE_YEARS,
        "sex_national_current": SEX_YEARS,
    }
    alls_sources = {
        "alls_national_current": "sex_national_current",
        "alls_state_current": "sex_state_current",  # source table has no metadata
    }

    assert build_manifest("cdc_hiv_data", table_topics, alls_sources) == [
        {"id": "cdc_hiv_data-alls_national_current", "topics": SEX_YEARS},
        {"id": "cdc_hiv_data-race_and_ethnicity_national_current", "topics": RACE_YEARS},
        {"id": "cdc_hiv_data-sex_national_current", "topics": SEX_YEARS},
    ]


@mock.patch("main.export_nd_json_to_blob")
@mock.patch("main.prepare_blob")
@mock.patch("main.prepare_bucket")
@mock.patch("google.cloud.bigquery.Client")
def testPublishManifestReadsTableDescriptions(
    mock_bq_client: mock.MagicMock,
    mock_prepare_bucket: mock.MagicMock,
    mock_prepare_blob: mock.MagicMock,
    mock_export: mock.MagicMock,
    client: FlaskClient,
):
    tables = {
        "race_and_ethnicity_national_current": json.dumps({"topics": RACE_YEARS}),
        "age_national_current": None,
        "sex_national_current": "not json",
    }
    mock_bq_instance = mock_bq_client.return_value
    mock_bq_instance.list_tables.return_value = [
        bigquery.Table(f"my-project.my-dataset.{table_id}") for table_id in tables
    ]
    mock_bq_instance.get_table.side_effect = lambda ref: Mock(description=tables[ref.table_id])
    blob_metadata = {
        "my-dataset-race_and_ethnicity_national_current.json": None,
        "my-dataset-alls_national_current.json": {"source_table": "race_and_ethnicity_national_current"},
        "my-dataset-alls_county_current-06.json": None,
    }
    blobs = []
    for name, metadata in blob_metadata.items():
        blob = Mock(metadata=metadata)
        blob.name = name  # Mock(name=...) names the mock itself, not the attribute
        blobs.append(blob)
    mock_prepare_bucket.return_value.list_blobs.return_value = blobs

    response = client.post("/publish", json={"dataset_name": "my-dataset"})

    assert response.status_code == 204
    assert mock_prepare_blob.call_args.args[1] == "my-dataset-manifest.json"
    rows = [json.loads(line) for line in mock_export.call_args.args[1].splitlines()]
    assert rows == [
        {"id": "my-dataset-alls_national_current", "topics": RACE_YEARS},
        {"id": "my-dataset-race_and_ethnicity_national_current", "topics": RACE_YEARS},
    ]


@mock.patch("main.prepare_bucket", side_effect=Exception("boom"))
@mock.patch("google.cloud.bigquery.Client")
def testPublishManifestFailureReturns500(
    mock_bq_client: mock.MagicMock, mock_prepare_bucket: mock.MagicMock, client: FlaskClient
):
    mock_bq_client.return_value.list_tables.return_value = []

    response = client.post("/publish", json={"dataset_name": "my-dataset"})

    assert response.status_code == 500
    assert b"manifest" in response.data


def testPublishManifestInvalidInput(client: FlaskClient):
    response = client.post("/publish", json={})
    assert response.status_code == 400
