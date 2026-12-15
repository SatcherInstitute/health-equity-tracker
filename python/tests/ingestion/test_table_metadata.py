import json
import pytest
from ingestion.table_metadata import make_table_meta, to_table_description


def test_make_table_meta_sorts_topics():
    meta = make_table_meta({"b": {"min": "2020", "max": "2021"}, "a": {"min": "2019", "max": "2019"}})
    assert list(meta["topics"]) == ["a", "b"]


@pytest.mark.parametrize(
    "topics",
    [
        {},
        {"topic": {"min": "2020"}},
        {"topic": {"min": "", "max": "2020"}},
        {"topic": {"min": "2021", "max": "2020"}},
    ],
)
def test_make_table_meta_rejects_bad_years(topics):
    with pytest.raises(ValueError):
        make_table_meta(topics)


def test_to_table_description():
    meta = make_table_meta({"topic": {"min": "2019", "max": "2022"}})
    assert json.loads(to_table_description(meta)) == meta
    assert to_table_description(None) is None
