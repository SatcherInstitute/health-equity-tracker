import json
import os
import pandas as pd
import ingestion.standardized_columns as std_col
import requests  # type: ignore
from ingestion.constants import NATIONAL_LEVEL, US_ABBR
from ingestion.het_types import TOPIC_CATEGORY_TYPE

# Environment variable
ahr_api_key = os.getenv("AHR_API_KEY")

# Constants
AHR_US = "ALL"
GRAPHQL_URL = "https://api.americashealthrankings.org/graphql"
GRAPHQL_HEADERS = {"Content-Type": "application/json", "x-api-key": ahr_api_key}

AHR_MEASURES_TO_RATES_MAP_18PLUS = {
    "Asthma": "asthma_per_100k",
    "Avoided Care Due to Cost": "avoided_care_pct_rate",
    "Cardiovascular Diseases": "cardiovascular_diseases_per_100k",
    "Chronic Kidney Disease": "chronic_kidney_disease_per_100k",
    "Chronic Obstructive Pulmonary Disease": "copd_per_100k",
    "Depression": "depression_per_100k",
    "Diabetes": "diabetes_per_100k",
    "Excessive Drinking": "excessive_drinking_pct_rate",
    "Frequent Mental Distress": "frequent_mental_distress_per_100k",
    "Non-Medical Drug Use": "non_medical_drug_use_per_100k",
}

AHR_MEASURES_TO_RATES_MAP_ALL_AGES = {
    "Suicide": "suicide_per_100k",
}

# Severe maternal morbidity (AHR measure 18022 and its race/age variants; source:
# AHRQ HCUP State Inpatient Database via HRSA MCHB Federally Available Data).
# AHR publishes this as a rate per 10,000 delivery hospitalizations. We present it
# per 100,000 for consistency with the tracker's per_100k convention and the sibling
# maternal_mortality metric — see PER_10K_TO_PER_100K_TOPICS for the x10 conversion.
# Rate-only: SMM's true denominator is deliveries, which this pipeline does not have
# by race, so it is deliberately kept out of the RATE_TO_RAW / RAW_TO_SHARE maps in
# graphql_ahr.py. No _estimated_total or _pct_share is derived (a population-based
# share would use ACS general population — wrong basis, and spans both sexes).
AHR_MEASURES_TO_RATES_MAP_MATERNAL = {
    "Severe Maternal Morbidity": "severe_maternal_morbidity_per_100k",
}

# Infant mortality, low birth weight and low-risk cesarean delivery (source: CDC NCHS
# National Vital Statistics System natality and linked birth/infant death files) are
# rate-only for the same reason as SMM: their true denominator is live births, which this
# pipeline does not have by race. Infant mortality is a two-year pooled rate per 1,000
# live births (see PER_1K_TO_PER_100K_TOPICS); the other two are percentages of births.
# In the measure-ID config, infant mortality's Asian series has one ID while AIAN, Black and
# White also list a legacy 2013-2017 ID: legacy ID 1889 is named "Infant Mortality - Asian" but
# covers Asian and Pacific Islander mothers combined, so it is left out.
AHR_MEASURES_TO_RATES_MAP_BIRTH_OUTCOMES = {
    "Infant Mortality": "infant_mortality_per_100k",
    "Low Birth Weight": "low_birthweight_pct_rate",
    "Low-Risk Cesarean Delivery": "low_risk_cesarean_pct_rate",
}

# Maternal health measures AHR publishes for the whole population only, with no race, age
# or sex variants, so they appear only on "All" rows. Rate-only like the topics above.
# Adequate prenatal care is a percentage of live births and maternity care desert the percentage
# of females ages 15-44 living in a county with no obstetric care (both from the March of Dimes
# Perinatal Data Center); maternity practices is the CDC mPINC survey score of birth facility
# policies (0-100, higher is better), hence its index suffix.
AHR_MEASURES_TO_RATES_MAP_MATERNAL_ALLS_ONLY = {
    "Adequate Prenatal Care": "adequate_prenatal_care_pct_rate",
    "Maternity Care Desert": "maternity_care_desert_pct_rate",
    "Maternity Practices Score": "maternity_practices_index",
}

AHR_MEASURES_TO_RATES_MAP_CITIZENS_18PLUS = {
    "Voter Participation (Presidential)": "voter_participation_pct_rate",
}

# cSpell:ignore PQI
# Preventable hospitalizations uses only the PQI 90 measures (per 100,000 fee-for-service Medicare
# beneficiaries 18+). Legacy ID 150 is a different measure (discharges per 1,000 Medicare enrollees,
# 1999-2015) published only for the whole population, so it is left out.
AHR_MEASURES_TO_RATES_MAP_MEDICARE_18PLUS = {
    "Preventable Hospitalizations": "preventable_hospitalizations_per_100k",
}

AHR_BASE_MEASURES_TO_RATES_MAP = {
    **AHR_MEASURES_TO_RATES_MAP_18PLUS,
    **AHR_MEASURES_TO_RATES_MAP_CITIZENS_18PLUS,
    **AHR_MEASURES_TO_RATES_MAP_MEDICARE_18PLUS,
    **AHR_MEASURES_TO_RATES_MAP_ALL_AGES,
    **AHR_MEASURES_TO_RATES_MAP_MATERNAL,
    **AHR_MEASURES_TO_RATES_MAP_BIRTH_OUTCOMES,
    **AHR_MEASURES_TO_RATES_MAP_MATERNAL_ALLS_ONLY,
}

# AHR provides case per 100; HET needs per 100k
PCT_RATE_TO_PER_100K_TOPICS = [
    "Asthma",
    "Cardiovascular Diseases",
    "Chronic Kidney Disease",
    "Chronic Obstructive Pulmonary Disease",
    "Depression",
    "Diabetes",
    "Frequent Mental Distress",
    "Non-medical Drug Use",
]

# AHR provides these per 10,000; HET needs per 100k (x10)
PER_10K_TO_PER_100K_TOPICS = [
    "Severe Maternal Morbidity",
]

# AHR provides these per 1,000; HET needs per 100k (x100)
PER_1K_TO_PER_100K_TOPICS = [
    "Infant Mortality",
]

# AHR's national 2013-2014 infant mortality rates for white and American Indian/Alaska Native
# mothers (legacy measures 1888 and 1890) are wrong upstream: 4.0 and 5.9 per 1,000 sit below
# almost every state's rate for that window and about 20% below the windows on either side, and
# the AIAN value equals the all-races rate. They are left out as (measure name, year, state).
AHR_KNOWN_BAD_VALUES = [
    ("Infant Mortality - White", "2014", US_ABBR),
    ("Infant Mortality - American Indian/Alaska Native", "2014", US_ABBR),
]

# AHR's 2013-2014 infant mortality window (time_period "2014") marks suppressed values as 0,
# where every other window uses null. Only that window is treated this way, so a real 0 in any
# other year is kept: topic -> time periods where a 0 means missing.
ZERO_MEANS_SUPPRESSED_TOPIC_YEARS = {
    "Infant Mortality": ["2014"],
}


# AHR attaches dataNotes to a data point to say why its value is absent. Reason 2 is
# "Suppressed" ("Results are suppressed due to inadequate sample size and/or to protect
# identity"); the others seen are 1 "No data", 3 "Missing" and 14 "Interpret with caution".
AHR_SUPPRESSED_REASON_ID = 2
AHR_IS_SUPPRESSED = "is_suppressed"


# Utility functions
def load_ahr_measures_json(category: TOPIC_CATEGORY_TYPE):
    current_dir = os.path.dirname(os.path.abspath(__file__))
    config_file_path = os.path.join(current_dir, "ahr_config", f"graphql_ahr_measure_ids_{category}.json")

    with open(config_file_path, "r") as file:
        return json.load(file)


def get_measure_ids(demographic: str, category: TOPIC_CATEGORY_TYPE, data=None):
    """
    Retrieve all measure IDs based on the specified demographic.

    Args:
    demographic (str): One of 'all', 'age', 'race_and_ethnicity', 'sex'.
    category (str): The category topics to fetch. Use 'all' to not filter by category
    data (dict, optional): The dataset to use for fetching the measure IDs.
    If not provided, the function will load the data from the JSON file.

    Returns:
    list: A list of all measure IDs for the specified demographic.
    """
    if data is None:
        data = load_ahr_measures_json(category)

    all_ids = []
    demographic_measures = data.get(demographic)

    for measure in demographic_measures:
        ids = measure.get("ids") or measure.get("demographics")
        if isinstance(ids, dict):
            # Flatten the dictionary values into a single list
            ids = [item for sublist in ids.values() for item in sublist]
        all_ids.extend(ids)

    return all_ids


def generate_cols_map(prefixes: list[str], suffix: str):
    """
    Generates a mapping of columns with given prefixes to their corresponding columns
    with specified suffix.

    Parameters:
    prefixes (list): A list of prefixes to generate the mapping for.
    suffix (str): The suffix to add to the columns.

    Returns:
    dict: A dictionary mapping the original prefixes to the modified prefixes with the
    specified suffix.
    """
    return {prefix: prefix.replace(f"_{std_col.RAW_SUFFIX}", "") + f"_{suffix}" for prefix in prefixes}


def fetch_ahr_data_from_graphql(demographic: str, geo_level: str, category: TOPIC_CATEGORY_TYPE):
    """
    Fetches data from AmericasHealthRankings GraphQL API.

    Parameters:
        demographic (str): One of 'all', 'age', 'race_and_ethnicity', 'sex'.
        geo_level (str): The geographic level of the data (e.g., 'national', 'state').
        category (str): The topic category of the data topics to fetch.

    Returns:
        a list containing the data retrieved from the API.
    """
    measure_ids = get_measure_ids("all", category) + get_measure_ids(demographic, category)
    results = []
    state_filter = '{eq: "ALL"}' if geo_level == NATIONAL_LEVEL else '{neq: "ALL"}'

    if not ahr_api_key:
        raise ValueError("No API key found. Please set the AHR_API_KEY environment variable.")

    for measure_id in measure_ids:
        graphql_query = f"""
        query getDatum {{
          measure_A(metricId: {measure_id}) {{
            data(where: {{state: {state_filter}}}) {{
              endDate
              state
              value
              dataNotes {{
                metricDataMissingReasonTypeId
              }}
              measure {{
                name
              }}
            }}
          }}
        }}
        """

        response = requests.post(GRAPHQL_URL, json={"query": graphql_query}, headers=GRAPHQL_HEADERS, timeout=300)

        if response.status_code == 200:
            results.append(response.json().get("data")["measure_A"])

        else:
            print(f"Query failed to run with a {response.status_code} for metricId: {measure_id}")

    return results


def graphql_response_to_dataframe(response_data):
    """
    Converts a GraphQL API response containing nested data into a flattened Pandas DataFrame.

    Args:
    - response_data (list): The GraphQL API response data.
    - geo_level (str): The geographic level of the data (e.g., 'national', 'state').

    Returns:
    - pd.DataFrame: A Pandas DataFrame containing the flattened data.

    The function flattens the nested response_data structure, extracts relevant fields,
    and creates a DataFrame. It also standardizes the state codes and filters the data
    based on the geographic level.
    """

    flattened_data = []

    for dataset in response_data:
        if dataset is None:
            continue
        for row in dataset["data"]:
            time_period = row["endDate"][:4]
            measure = row["measure"]["name"]
            state_postal = row["state"]
            value = row["value"]
            is_suppressed = any(
                note["metricDataMissingReasonTypeId"] == AHR_SUPPRESSED_REASON_ID for note in row.get("dataNotes") or []
            )

            flattened_data.append(
                {
                    std_col.TIME_PERIOD_COL: time_period,
                    "measure": measure,
                    std_col.STATE_POSTAL_COL: state_postal,
                    "value": value,
                    AHR_IS_SUPPRESSED: is_suppressed,
                }
            )

    df = pd.DataFrame(flattened_data)
    df[std_col.STATE_POSTAL_COL] = df[std_col.STATE_POSTAL_COL].replace(AHR_US, US_ABBR)

    return df
