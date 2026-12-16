"""Metadata the pipeline records about each table it writes.

`add_df_to_bq` stores it as the BigQuery table description. The per-source manifest
(#4931) publishes it, and card footers read their data years from it (#5426)."""

import json
from typing import Dict, Optional, TypedDict

# {topic_prefix: {"min": year, "max": year}}, as built by `dataset_utils.build_current_table`
# for current tables and `dataset_utils.topic_time_periods` for historical ones
TopicTimePeriods = Dict[str, Dict[str, str]]


class TableMeta(TypedDict):
    topics: TopicTimePeriods


def make_table_meta(topics: TopicTimePeriods) -> TableMeta:
    """Builds a table's metadata from its per-topic years.

    Raises:
        ValueError: when there are no topics, or a topic's years are missing or reversed
    """
    if not topics:
        raise ValueError("Table metadata needs at least one topic with data")
    for prefix, years in topics.items():
        if set(years) != {"min", "max"} or not years["min"] or not years["max"]:
            raise ValueError(f"Topic {prefix} needs both a min and a max year: {years}")
        if years["min"] > years["max"]:
            raise ValueError(f"Topic {prefix} has min year after max year: {years}")
    return {"topics": {prefix: dict(years) for prefix, years in sorted(topics.items())}}


def to_table_description(table_meta: Optional[TableMeta]) -> Optional[str]:
    """Serializes table metadata for the BigQuery table description."""
    return None if table_meta is None else json.dumps(table_meta, sort_keys=True)


def from_table_description(description: Optional[str]) -> TableMeta:
    """Reads table metadata back from a BigQuery table description, for a table derived
    from another one (e.g. an age-adjusted table carries its source table's years).

    Raises:
        ValueError: when the description holds no table metadata
    """
    try:
        topics = json.loads(description or "").get("topics")
    except (ValueError, AttributeError):
        topics = None
    if not topics:
        raise ValueError(f"Table description holds no table metadata: {description!r}")
    return make_table_meta(topics)
