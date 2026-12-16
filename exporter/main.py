import json
import logging
import os
from flask import Flask, request
from google.cloud import bigquery, storage  # type: ignore


app = Flask(__name__)


@app.route("/", methods=["POST"])
def export_dataset_tables():
    """Exports the tables in the given dataset to GCS.

    Request form must include the dataset name."""
    data = request.get_json()

    if data.get("dataset_name") is None:
        return ("Request must include dataset name.", 400)

    demographic = None
    if data.get("demographic") is not None:
        demographic = data.get("demographic")

    category = None
    if data.get("category") is not None:
        category = data.get("category")
    should_export_as_alls = data.get("should_export_as_alls", False)

    # The ALLs export filters on and renames the demographic column, so it
    # cannot run without one. Fail loudly on a misconfigured DAG rather than
    # silently skipping the alls file (which the frontend fallback relies on).
    if should_export_as_alls and not demographic:
        return (
            'Request set "should_export_as_alls" but did not include a "demographic". '
            "Add the demographic input to the DAG's export step.",
            400,
        )

    dataset_name = data["dataset_name"]
    project_id = os.environ.get("PROJECT_ID")
    export_bucket = os.environ.get("EXPORT_BUCKET")
    dataset_id = f"{project_id}.{dataset_name}"
    bq_client = bigquery.Client()
    dataset = bq_client.get_dataset(dataset_id)
    tables = list(bq_client.list_tables(dataset))

    if demographic is not None:
        tables = [
            table for table in tables if (not has_multi_demographics(table.table_id) and demographic in table.table_id)
        ]

    # filter out non-category tables if category arg is present
    if category is not None:
        tables = [table for table in tables if category in table.table_id]

    # If there are no tables in the dataset, return an error so the pipeline will alert
    # and a human can look into any potential issues.
    if not tables:
        return (f'Dataset has no tables with "{demographic}" and "{category}" in the table_id.', 500)

    # Card footers read each exported dataset's years from the source's manifest, built from
    # the table metadata (#5426). A table without it still exports, so a leftover table can't
    # block a source's fresh data; the response flags it for the DAG step to surface.
    warning = find_tables_without_metadata(bq_client, tables)

    for table in tables:
        # split up county-level tables by state and export those individually.
        # Propagate any error so the DAG step fails instead of reporting success.
        if not has_multi_demographics(table.table_id):
            error = export_split_county_tables(bq_client, table, export_bucket)
            if error is not None:
                return error

        # export the full table
        dest_uri = f"gs://{export_bucket}/{dataset_name}-{table.table_id}.json"
        table_ref = dataset.table(table.table_id)
        try:
            export_table(bq_client, table_ref, dest_uri, "NEWLINE_DELIMITED_JSON")

        except Exception as err:
            logging.error(err)
            return (
                f"Error exporting table {table.table_id} to {dest_uri}:\n{err}",
                500,
            )

        # Propagate any ALLs export error; a swallowed failure here silently
        # drops the file the frontend fallback depends on.
        if should_export_as_alls:
            error = export_alls(bq_client, table, export_bucket, demographic)
            if error is not None:
                return error

    if warning is not None:
        return (warning, 200)
    return ("", 204)


MANIFEST_FILE_ID = "manifest"
# GCS object metadata on each alls file naming the table it came from, for the manifest
ALLS_SOURCE_TABLE_KEY = "source_table"


@app.route("/publish", methods=["POST"])
def publish_manifest():
    """Writes the dataset's manifest: the table metadata of each exported dataset id.

    The metadata comes from the BigQuery table descriptions the pipeline writes
    (`python/ingestion/table_metadata.py`). Each DAG calls this in a final job after every
    export job, so the manifest is complete, and a failed run publishes nothing. Written as
    NDJSON, one `{"id", "topics"}` row per dataset id, so it is served like any dataset."""
    data = request.get_json()

    if data.get("dataset_name") is None:
        return ("Request must include dataset name.", 400)

    dataset_name = data["dataset_name"]
    project_id = os.environ.get("PROJECT_ID")
    export_bucket = os.environ.get("EXPORT_BUCKET")
    bq_client = bigquery.Client()

    try:
        table_topics = {}
        for table in bq_client.list_tables(f"{project_id}.{dataset_name}"):
            # Listing tables doesn't return descriptions
            topics = parse_table_topics(bq_client.get_table(table.reference).description)
            if topics is not None:
                table_topics[table.table_id] = topics

        bucket = prepare_bucket(export_bucket)
        alls_sources = {
            blob.name.removeprefix(f"{dataset_name}-").removesuffix(".json"): blob.metadata[ALLS_SOURCE_TABLE_KEY]
            for blob in bucket.list_blobs(prefix=f"{dataset_name}-")
            if (blob.metadata or {}).get(ALLS_SOURCE_TABLE_KEY)
        }
        manifest = build_manifest(dataset_name, table_topics, alls_sources)

        blob = prepare_blob(bucket, f"{dataset_name}-{MANIFEST_FILE_ID}.json")
        export_nd_json_to_blob(blob, "\n".join(json.dumps(row, sort_keys=True) for row in manifest))
    except Exception as err:
        message = f"Error publishing the {dataset_name} manifest:\n{err}"
        logging.error(message)
        return (message, 500)

    logging.info(f"Published the {dataset_name} manifest with {len(manifest)} dataset ids.")
    return ("", 204)


def find_tables_without_metadata(bq_client, tables):
    """A warning naming each table without table metadata, or None when all have it."""
    # Listing tables doesn't return descriptions
    missing = [
        table.table_id
        for table in tables
        if parse_table_topics(bq_client.get_table(table.reference).description) is None
    ]
    if not missing:
        return None
    message = (
        f"Tables without table metadata: {', '.join(missing)}. Every exported table needs its "
        "topic years in its BigQuery description (python/AGENTS.md, Table metadata). A table "
        "the pipeline no longer writes is left over from a rename or move: delete it (/abandoned)."
    )
    logging.error(message)
    return message


def parse_table_topics(description):
    """Each topic's years from a table description, or None for a table without metadata."""
    if not description:
        return None
    try:
        topics = json.loads(description).get("topics")
    except (ValueError, AttributeError):
        return None
    return topics if isinstance(topics, dict) and topics else None


def build_manifest(dataset_name, table_topics, alls_sources):
    """Manifest rows for each table with metadata, and for each exported `alls` file.

    An `alls` file holds the "All" rows of the one table it was exported from
    (`alls_sources`, alls id to table id), so it gets that table's years.
    """
    rows = dict(table_topics)
    for alls_id, table_id in alls_sources.items():
        if table_id in table_topics:
            rows[alls_id] = table_topics[table_id]
    return [{"id": f"{dataset_name}-{dataset_id}", "topics": rows[dataset_id]} for dataset_id in sorted(rows)]


def export_table(bq_client, table_ref, dest_uri, dest_fmt):
    """Run the extract job to export the given table to the given destination and wait for completion"""
    job_config = bigquery.ExtractJobConfig(destination_format=dest_fmt)
    extract_job = bq_client.extract_table(table_ref, dest_uri, location="US", job_config=job_config)
    extract_job.result()
    logging.info(f"Exported {table_ref.table_id} to {dest_uri}")


def export_split_county_tables(bq_client: bigquery.Client, table: bigquery.Table, export_bucket: str):
    """Split county-level table by parent state FIPS,
    and export as individual blobs to the given destination and wait for completion"""

    table_name = get_table_name(table)
    if "county" not in table_name:
        return

    logging.info(f"Exporting county-level data from {table_name} into additional files, split by state/territory.")
    try:
        bucket = prepare_bucket(export_bucket)
    except Exception as err:
        message = f"Error preparing bucket for county-level table {table_name}:\n {err}"
        logging.error(message)
        return (message, 500)

    # Backticks required so hyphens in the project id / table id don't break the query.
    return _write_county_splits(
        bq_client,
        bucket,
        table.dataset_id,
        table.table_id,
        lambda fips: f"""
            SELECT *
            FROM `{table_name}`
            WHERE county_fips LIKE '{fips}___'
            """,
    )


def _write_county_splits(bq_client, bucket, dataset_id, table_id, build_query, post_process_df=None):
    """Write per-state JSON files by filtering to each state's county_fips prefix."""
    for fips in STATE_LEVEL_FIPS_LIST:
        state_file_name = f"{dataset_id}-{table_id}-{fips}.json"
        try:
            blob = prepare_blob(bucket, state_file_name)
            state_df = get_query_results_as_df(bq_client, build_query(fips))
            if post_process_df is not None:
                post_process_df(state_df)
            nd_json = state_df.to_json(orient="records", lines=True)
            export_nd_json_to_blob(blob, nd_json)
        except Exception as err:
            message = f"Error splitting county {table_id} into {state_file_name}:\n {err}"
            logging.error(message)
            return (message, 500)


def has_multi_demographics(table_id: str):
    """Determines if a table has more than one demographic breakdown
    (e.g. `...multi_race_age...` or `...sex_age_race...`)

    ARGS:
    table_id: string table name that may contain demographic breakdowns as substrings

    RETURNS:
    boolean of whether there is more than one demographic substring found"""

    # Age adjusted tables are still just by race/eth.
    if table_id.endswith("with_age_adjust"):
        return False

    return (
        "multi_" in table_id
        or ("age" in table_id and "sex" in table_id)
        or ("age" in table_id and "race" in table_id)
        or ("sex" in table_id and "race" in table_id)
    )


def export_alls(bq_client: bigquery.Client, table: bigquery.Table, export_bucket: str, demographic: str):
    """Export json file with just the ALLS rows from the given table, frontend can use as a fallback in compare mode.
    For county-level tables, also writes per-state-split files (e.g. phrma_data-alls_county_current-06.json)
    so the frontend can request the state-specific file instead of loading all counties nationally."""
    table_name = get_table_name(table)
    demo_to_replace = demographic if demographic != "black_women" else "age"
    demo_col = "age" if demographic == "black_women" else demographic
    if demographic == "race":
        demo_col = "race_and_ethnicity"

    alls_table_id = table.table_id.replace(demo_to_replace, "alls")
    logging.info(f"Exporting ALLs data {alls_table_id} from {table_name}.")
    alls_file_name = f"{table.dataset_id}-{alls_table_id}.json"
    demo_cols = [demo_col]

    if demographic == "race":
        demo_cols.append("race_category_id")

    # Backticks are required: fully-qualified names contain hyphens (the project id
    # and hyphenated table ids like `non-behavioral_health_...`), which are a BigQuery
    # syntax error when unquoted.
    query = f"""
        SELECT *
        FROM `{table_name}`
        WHERE {demo_col} = 'All'
    """

    try:
        bucket = prepare_bucket(export_bucket)
        blob = prepare_blob(bucket, alls_file_name)
        blob.metadata = {ALLS_SOURCE_TABLE_KEY: table.table_id}
        alls_df = get_query_results_as_df(bq_client, query)
        alls_df.drop(columns=demo_cols, inplace=True)
        nd_json = alls_df.to_json(orient="records", lines=True)
        export_nd_json_to_blob(blob, nd_json)

    except Exception as err:
        message = f"Error extracting the ALLS rows from table {table_name} into {alls_file_name}:\n {err}"
        logging.error(message)
        return (message, 500)

    # County alls tables must also be split by state so the frontend can
    # request phrma_data-alls_county_current-XX rather than loading the full
    # national file when falling back to alls at county level.
    if "county" in alls_table_id:
        error = _write_county_splits(
            bq_client,
            bucket,
            table.dataset_id,
            alls_table_id,
            lambda fips: f"""
                SELECT *
                FROM `{table_name}`
                WHERE {demo_col} = 'All'
                AND county_fips LIKE '{fips}___'
            """,
            post_process_df=lambda df: df.drop(columns=demo_cols, inplace=True),
        )
        if error is not None:
            return error


def get_table_name(table):
    return f"{table.project}.{table.dataset_id}.{table.table_id}"


def get_query_results_as_df(bq_client, query):
    query_job = bq_client.query(query)
    return query_job.to_dataframe()


def prepare_bucket(export_bucket):
    storage_client = storage.Client()  # Storage API request
    return storage_client.get_bucket(export_bucket)


def prepare_blob(bucket, state_file_name):
    return bucket.blob(state_file_name)


def export_nd_json_to_blob(blob, nd_json):
    blob.upload_from_string(nd_json, content_type="application/octet-stream")


if __name__ == "__main__":
    app.run(debug=True, host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))


STATE_LEVEL_FIPS_LIST = [
    "01",
    "02",
    "04",
    "05",
    "06",
    "08",
    "09",
    "10",
    "11",
    "12",
    "13",
    "15",
    "16",
    "17",
    "18",
    "19",
    "20",
    "21",
    "22",
    "23",
    "24",
    "25",
    "26",
    "27",
    "28",
    "29",
    "30",
    "31",
    "32",
    "33",
    "34",
    "35",
    "36",
    "37",
    "38",
    "39",
    "40",
    "41",
    "42",
    "44",
    "45",
    "46",
    "47",
    "48",
    "49",
    "50",
    "51",
    "53",
    "54",
    "55",
    "56",
    "60",
    "66",
    "69",
    "72",
    "78",
]
