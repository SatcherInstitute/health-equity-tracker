# Resources and routines for CDC PLACES ingestion.

# Create a BigQuery dataset for CDC PLACES data.
resource "google_bigquery_dataset" "cdc_places" {
  dataset_id = "cdc_places_data"
  location   = "US"
}
