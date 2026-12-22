# Python Data Pipeline

Shared modules for data ingestion, transformation, and loading to BigQuery.

## Commands

```bash
# From repo root with venv active
source .venv/bin/activate
pip install python/datasources/ python/ingestion/ && pytest python/tests/

# Single datasource test
pip install python/datasources/ && pytest python/tests/datasources/test_cdc_hiv.py -s

# Format and lint changed files
pre-commit run black --files <changed .py files>
pylint <changed package>
```

Run `black` through `pre-commit`, not a bare `black`. The pre-commit config pins the version CI uses; a venv's `black` drifts to the latest release and flags unrelated code.

## Structure

```
datasources/   DataSource subclasses — one per data source (e.g. CdcHiv, Phrma)
ingestion/     Shared utilities: gcs_to_bq_util.py, het_types.py, BQ/GCS helpers
tests/         Integration tests — many load real fixture CSVs from repo-root data/
```

## Adding a new data source

1. Create `python/datasources/<source>.py` extending `DataSource`, implement `write_to_bq()`
2. Register in `python/datasources/data_sources.py`
3. Add DAG workflow `.github/workflows/dag<Source>.yml`, ending with a `publish-manifest` job that `needs:` every other job (copy it from any existing DAG)
4. **Export `alls` tables at every geography the source covers.** For each `<demographic>_<geo>_<time_view>` table, also write `alls_<geo>_<time_view>` holding only the overall (All) rows, with no demographic group column. Give `write_to_bq()` an `alls` demographic, add a `demographic: alls` DAG step per geography, and add a golden test for each table. The frontend falls back to the `alls_` sibling whenever a demographic table is not registered (`resolveDatasetId` in `frontend/src/data/query/MetricQuery.ts`), and the nightly `frontend/playwright-tests/alls_fallback_contract.spec.ts` fails when a registered `alls_` id is not exported. Examples: `cdc_cdi.py` (state and national), `cdc_places.py` (county only, alls only).

**Changing an existing data source's output?** Editing `write_to_bq()` or a shared `ingestion/` helper does not regenerate any data by itself — the matching `dag<Source>.yml` workflow must be run (`gh workflow run dag<Source>.yml --ref infra-test` for testing, or against `main` post-merge) before the change reaches BigQuery/GCS. See root `AGENTS.md` → Backend Data Pipeline.

## Building current tables

Every `_current` table is built with `dataset_utils.build_current_table(df, topic_prefixes)`, directly or through `get_timeview_df_and_cols` or `generate_time_df_with_cols_and_types`. A single-year source sets `time_period` to its year before calling it, so it reports that year like every other source.

- **Topics.** A column belongs to the topic whose prefix it starts with; columns that belong to no topic are the place and group ids. Name metric columns topic-first (`hiv_prep_pct_share`, not `pct_share_of_hiv_prep`). The builder raises if one prefix starts another in the same table, or if a numeric column belongs to no topic, so list population columns as a topic too (e.g. `hiv_population`).
- **Years.** Each topic keeps its own most recent year with data: a value, or a value the source withheld (suppression flag `True`). Population doesn't decide the year. A newest year with only "All" rows steps back to the latest year with group data. A population topic picks its own year as well, so a shared population share or rate denominator can sit a year off from a lagging topic. This is accepted (#5446): population changes little year to year, and `pct_relative_inequity` is computed within one year.
- **Shape.** One row per place and group, no `time_period` column. The builder returns each topic's year instead, recorded as the table's metadata (below) and shown in card footers.

## Estimated shares from survey rates

A source that publishes rates but no counts (AHR, CDI) gets shares by estimating each group's count as its rate times its ACS population (`dataset_utils.generate_estimated_total_col`), then `generate_pct_share_col_of_summed_alls`. That helper rebuilds "All" from the groups present, so a group with no rate drops out and the rest still total 100%. Null the shares for any place and year where a group lacks a rate, as `cdc_cdi.add_share_cols` does.

The denominator must count the same people as the rate. `merge_intersectional_pop(..., age_specific_group="18+")` reads ACS age-by-race tables, which have a non-Hispanic version only for White; every other `_NH` group gets a population that includes Hispanic people (nationally, about 2.8 times the non-Hispanic count for Two or more races). Don't use it for a source's non-Hispanic race groups (#5476).

ACS reports the all-races population in fine age bins (20-20, 21-21, 22-24, 35-39, …) but each race group in coarser ones (20-24, 35-44, 45-54, …). Any sum over age, such as `merge_utils.sum_age_groups`, must list both sets, or race groups silently lose most of their adults.

## Table metadata

`gcs_to_bq_util.add_df_to_bq` requires a `table_meta` keyword: each topic's years (`{"topics": {prefix: {"min", "max"}}}`, built with `table_metadata.make_table_meta`), stored as the BigQuery table description. Each DAG's final `publish-manifest` job (`.github/actions/publishSourceManifest`, the exporter's `/publish`) reads the descriptions into the source's manifest, `<dataset>-manifest.json`, the only source of card footer years. An `alls_` file gets the years of the table it was exported from, which the exporter records in the file's GCS metadata.

- **Current tables** pass the years `build_current_table` returns. `get_timeview_df_and_cols` and `generate_time_df_with_cols_and_types` return the metadata as their third value.
- **Historical tables** pass `dataset_utils.topic_time_periods(df, topic_prefixes)`: each topic's first and last year with data.
- **Tables whose rows carry no year** (a single release, or a multi-year average) pass `dataset_utils.declared_table_meta(df, topic_years)`, with each topic's years as the source states them. A population share that only serves as the comparison for an outcome (e.g. `incarceration_population_pct`) carries the outcome's years, since a footer dates the outcome data; the methodology notes the population year. Merge their population with `merge_utils.merge_pop_numbers_for_year(df, demo, geo, year)` at the data's own year, not `merge_pop_numbers`, which always takes the current ACS. Keep a test that ties the stated years to the source files (e.g. the NCI file preambles, the BJS release URLs).
- **Derived tables** without their own years (e.g. the age-adjusted tables) carry their source table's metadata, read back with `gcs_to_bq_util.load_table_meta_from_bigquery`.
- **`table_meta=None`** only for a table the exporter never exports: HIV's and COVID's multi-demographic age-adjustment inputs (`multi_race_age_*`), which their DAGs' export steps leave out by passing a demographic. A DAG whose export step passes no demographic (CDI, MIOVD, PLACES, geo context) exports, and so checks, every table in its dataset. The exporter flags a table it exports without metadata as a run warning on the DAG's export step. A table left over from a rename has none either; delete it with `/abandoned`.
- **Parallel appends** (`overwrite=False`) to one table pass `table_meta=None`, which keeps the table's description, and the source's last writer sets the full range. Writing it from each parallel job fails with a BigQuery `412`. ACS condition's historical tables follow this: only the current year's run writes their years.

## Regenerating golden test data

When a change legitimately alters `write_to_bq()` output, regenerate the golden instead of hand-editing it. Uncomment the write line above the assertion, run the test, re-comment before committing:

```python
# python/tests/datasources/test_cawp.py
# df_state_historical.to_csv(os.path.join(GOLDEN_DIR, table_name + ".csv"), index=False)
assert_frame_equal(df_state_historical, load_golden_df(GOLDEN_DIR, table_name, FIPS_TIME_DTYPE), check_like=True)
```

If a test has no such line, copy one from a neighboring test file (`test_cawp.py`, `test_chr.py`, `test_age_adjustment_cdc_hiv.py`) and adjust the frame and path variables.

Match the golden's existing format: most are `.csv`, but `cdc_restricted` and `bjs_incarceration` are `.json` and need `to_json(path, orient="records")`. Writing the wrong format corrupts the file silently.

Review the diff. Regeneration records whatever the code emits, so a bug regenerates as cleanly as a fix.

## ACS population naming conventions

BigQuery tables in the `acs_population` dataset follow `{demo}_{geo}_{vintage}`:

| Part | Values |
|---|---|
| `demo` | `race`, `age`, `sex`, `multi_sex_age_race`, `multi_sex_age` |
| `geo` | `state`, `county`, `national` |
| `vintage` | `current` (single-year snapshot), `historical` (all years stacked) |

Examples: `race_state_current`, `multi_sex_age_race_county_historical`

Cross-stratified tables (`multi_*`) stay in BigQuery only -- they are not exported to GCS. Single-stratified tables are exported as `{dataset_name}-{table_id}.json`. The old `by_{demo}_{geo}` naming (e.g. `by_race_state`) is retired; those BQ tables and GCS files have been deleted.

## Bumping the ACS vintage year

When a new ACS vintage lands in BigQuery and is ready for use, follow these steps in order:

1. **Update `ACS_CURRENT_YEAR`** in `python/ingestion/merge_utils.py` (line 9). This constant is the upper bound of ACS coverage for every datasource that calls `_merge_pop()` (CAWP, AHR, etc.): rows within `ACS_EARLIEST_YEAR`–`ACS_CURRENT_YEAR` merge against their own year, and rows after it are clamped down to `ACS_CURRENT_YEAR`. Both paths read the `_historical` population table, so bumping the constant is what lets a newer vintage be used at all.

2. **Refresh the ACS source cache, then rebuild the BigQuery tables.** Run `dagAcsPopulationPreCache.yml` first — `dagAcsPopulation.yml` reads pre-cached ACS responses out of the GCS landing bucket rather than fetching them, so on a vintage bump those cached files are stale by definition and skipping the pre-cache either fails the run or silently reprocesses the old vintage. Only once the pre-cache finishes, run `dagAcsPopulation.yml`. (The pre-cache repeats a Census API ingestion across every year, so expect it to be slow and watch for rate limiting.)

3. **Regenerate the committed population CSVs.** `merge_utils._merge_pop()` reads `python/ingestion/acs_population/*.csv` directly at runtime as static snapshots. Nothing regenerates them automatically. After the `dagAcsPopulation.yml` run completes for the target project, re-run:

   ```bash
   source .venv/bin/activate
   pip install python/ingestion/
   # dev project (het-infra-test-05):
   python python/ingestion/acs_population/refresh_historical_csvs.py
   # prod project (requires both flags):
   python python/ingestion/acs_population/refresh_historical_csvs.py --project <prod-project-id> --prod
   ```

   Commit the resulting CSV diff alongside the `ACS_CURRENT_YEAR` bump. Until this diff is committed, the new vintage year is not usable as a population denominator even if the BigQuery tables are current.

   Two gotchas. The script defaults to the **dev** project, so refreshing without `--project <prod-project-id> --prod` silently snapshots dev's tables — and if dev's `dagAcsPopulation.yml` has not itself been re-run since the `ACS_CURRENT_YEAR` bump, the resulting CSVs still hold the old vintage while appearing to have been refreshed. Also, BigQuery row order is nondeterministic, so a refresh produces a huge order-only diff on tables whose values did not change; compare sorted content before assuming a file is genuinely different.

4. **Regenerate the golden test data.** A vintage bump changes every merged population denominator at once, so dozens of golden expectations under `python/tests/data/` fail together. Regenerate them using the pattern in **Regenerating golden test data** above, then hand-edit the few expectations that are inline Python literals rather than files (e.g. `python/tests/ingestion/test_merge_utils.py`).

   Review the resulting diff rather than trusting it — regeneration records whatever the code emits, including a bug. Confirm row counts are unchanged and that only population-derived columns (`population`, `population_pct`, `*_pct_share`, `*_pct_relative_inequity`, rates) moved. Anything else means the refresh broke a join instead of just shifting a denominator.

5. **Re-run affected DAGs.** Datasources that merge population (e.g. AHR, CAWP) must be re-ingested after the CSV refresh so their BigQuery/GCS outputs reflect the updated denominators. Note this requires a **release** first for prod: the containers read the committed CSVs at runtime, so a prod DAG rerun before the CSV diff ships still uses the old snapshots.

## Key files

| Purpose | Path |
|---|---|
| DataSource base class | `datasources/data_source.py` |
| BigQuery/GCS utilities | `ingestion/gcs_to_bq_util.py` |
| Shared data transforms | `ingestion/dataset_utils.py` |
| Shared type definitions | `ingestion/het_types.py` |
| ACS population CSV snapshots | `ingestion/acs_population/*.csv` |
| ACS population CSV refresh script | `ingestion/acs_population/refresh_historical_csvs.py` |
| CAWP input files (sources and update steps for each, incl. the hand-maintained, cited lieutenant governor office list) | `../data/cawp/README.md` |
