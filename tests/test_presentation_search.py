import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PRESENTATION = ROOT / "assets" / "presentation-mode.js"


def _extract_function(source: str, name: str) -> str:
    start = source.index(f"  function {name}(")
    end = source.find("\n  function ", start + 1)
    return source[start:end]


def run_search_helpers(payload):
    source = PRESENTATION.read_text(encoding="utf-8")
    helpers = [
        _extract_function(source, "normalizeSearchText"),
        _extract_function(source, "matchesCatalogSong"),
    ]
    script = "\n".join(
        [
            *helpers,
            f"const input = {json.dumps(payload, ensure_ascii=False)};",
            "const matches = input.songs.filter((song) =>",
            "  matchesCatalogSong(song, input.query, input.byTitle, input.byContent)",
            ");",
            "process.stdout.write(JSON.stringify(matches.map((song) => song.title)));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )
    return json.loads(result.stdout)


def test_search_ignores_case_and_diacritics_in_selected_fields():
    songs = [
        {"title": "Coração Fiel", "searchContent": "Aleluia"},
        {"title": "Outra Canção", "searchContent": "Deus é fiel"},
        {"title": "Somente Título", "searchContent": "Sem correspondência"},
    ]

    assert run_search_helpers(
        {
            "songs": songs,
            "query": "CORACAO",
            "byTitle": True,
            "byContent": False,
        }
    ) == ["Coração Fiel"]
    assert run_search_helpers(
        {
            "songs": songs,
            "query": "DEUS E FIEL",
            "byTitle": False,
            "byContent": True,
        }
    ) == ["Outra Canção"]


def test_search_returns_nothing_for_empty_query_or_no_selected_field():
    songs = [{"title": "Canção", "searchContent": "Letra"}]

    for query, by_title, by_content in [
        ("", True, True),
        ("Cancao", False, False),
    ]:
        assert run_search_helpers(
            {
                "songs": songs,
                "query": query,
                "byTitle": by_title,
                "byContent": by_content,
            }
        ) == []


def test_song_cleanup_storage_key_is_scoped_to_song_path():
    source = PRESENTATION.read_text(encoding="utf-8")
    helper = _extract_function(source, "getSongCleanTokensStorageKey")
    script = "\n".join(
        [
            "function getCleanTokensStorageKey() { return 'clean:event'; }",
            helper,
            "process.stdout.write(JSON.stringify([",
            "  getSongCleanTokensStorageKey('folder/first.html'),",
            "  getSongCleanTokensStorageKey('folder/second.html')",
            "]));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )

    assert json.loads(result.stdout) == [
        "clean:event:folder%2Ffirst.html",
        "clean:event:folder%2Fsecond.html",
    ]
