# Resources and routines for CDC Chronic Disease Indicators (CDI) ingestion.

# Create a BigQuery dataset for CDC CDI data.
resource "google_bigquery_dataset" "cdc_cdi" {
  dataset_id = "cdc_cdi_data"
  location   = "US"
}
