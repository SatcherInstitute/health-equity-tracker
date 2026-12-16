# Exporter

Splits BigQuery query results into per-state JSON files and uploads them to GCS for the data server to serve.

## Commands

```bash
# Run locally (from repo root with venv active)
pip install python/ingestion/ && python exporter/main.py
```

## How it works

Triggered by Cloud Run after `run_gcs_to_bq/` completes. Reads from BigQuery, splits results by state/territory, and writes JSON files to the GCS bucket that `server/` serves.

## Table metadata check

When a table it would export has no table metadata in its BigQuery description, `POST /` still exports it but logs an error and returns 200 with a message naming the tables, which the DAG's export step raises as a run warning. That table's dataset id is missing from its source's manifest, so its card footer can't date it. A table left over from a rename has none; delete it with `/abandoned`.

## GCS file naming

Output files follow the pattern `{dataset_name}-{table_id}.json`, e.g. `acs_population-race_and_ethnicity_state_current.json`. County-level tables are also split by state FIPS: `acs_population-race_and_ethnicity_county_current-06.json`.

`POST /publish` writes each dataset's manifest, `{dataset_name}-manifest.json`: one NDJSON row per exported dataset id (`{"id", "topics"}`) with the years each topic covers, read from the BigQuery table descriptions. An `alls` file gets the years of the table named in its `source_table` GCS metadata, which `export_alls` sets. Each DAG calls it last, through `.github/actions/publishSourceManifest`, after every export job. See `python/AGENTS.md` → Table metadata.

The `demographic=multi` export path (cross-stratified tables) was removed — those BigQuery tables are consumed internally by the pipeline and are not exported to GCS.
