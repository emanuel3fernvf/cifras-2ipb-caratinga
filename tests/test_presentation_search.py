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


def run_bible_search_helpers(payload):
    source = PRESENTATION.read_text(encoding="utf-8")
    helpers = [
        _extract_function(source, "normalizeSearchText"),
        "var ZEFANIA_BOOK_NAMES = ['Gênesis', 'João'];",
        "var BIBLE_BOOK_ABBREVIATIONS = ['Gn', 'Jo'];",
        _extract_function(source, "getBibleBookAbbreviation"),
        _extract_function(source, "matchesBibleVerse"),
    ]
    script = "\n".join(
        [
            *helpers,
            f"const input = {json.dumps(payload, ensure_ascii=False)};",
            "const matches = input.verses.filter((verse) =>",
            "  matchesBibleVerse(verse, input.query)",
            ");",
            "process.stdout.write(JSON.stringify(matches.map((verse) => verse.reference)));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )
    return json.loads(result.stdout)


def run_bible_navigation(verses, selected_index, view_mode="slide"):
    source = PRESENTATION.read_text(encoding="utf-8")
    helpers = [
        _extract_function(source, "selectBibleVerseForPresentation"),
        _extract_function(source, "navigateToIndex"),
        _extract_function(source, "goRelative"),
        _extract_function(source, "getBibleChapterRange"),
        _extract_function(source, "broadcastLocalPresentation"),
    ]
    script = "\n".join(
        [
            f"const bibleVerses = {json.dumps(verses, ensure_ascii=False)};",
            "let strophes = [];",
            "let currentIndex = 0;",
            "let blankPresentation = true;",
            "let biblePresentation = false;",
            "let presentationErrorMessage = 'error';",
            f"let viewMode = {json.dumps(view_mode)};",
            "function closeSearchPanel() {}",
            "function updateBlankButtonLabel() {}",
            "function renderBibleHistory() {}",
            "function persistBibleHistory() {}",
            "let bibleHistory = [];",
            "let bibleBooks = [];",
            "let selectedBibleBook = null;",
            "let selectedBibleChapter = null;",
            "let bibleSearchInput = null;",
            "let renderCount = 0;",
            "let focusCount = 0;",
            "var remoteCommands = [];",
            "var window = {dispatchEvent: function (event) { remoteCommands.push(event.detail); }};",
            "function CustomEvent(type, options) { this.type = type; this.detail = options.detail; }",
            "function renderPresentation() { renderCount += 1; }",
            "function focusScrollStrophe() { focusCount += 1; }",
            _extract_function(source, "normalizeSearchText"),
            *helpers,
            f"selectBibleVerseForPresentation(bibleVerses[{selected_index}]);",
            "goRelative(1);",
            "process.stdout.write(JSON.stringify({",
            "  currentIndex,",
            "  verse: strophes[currentIndex],",
            "  biblePresentation,",
            "  renderCount,",
            "  focusCount,",
            "  remoteCommands",
            "}));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )
    return json.loads(result.stdout)


def run_bible_chapter_range(verses, index):
    source = PRESENTATION.read_text(encoding="utf-8")
    helper = _extract_function(source, "getBibleChapterRange")
    script = "\n".join(
        [
            f"const bibleVerses = {json.dumps(verses, ensure_ascii=False)};",
            helper,
            f"process.stdout.write(JSON.stringify(getBibleChapterRange({index})));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )
    return json.loads(result.stdout)


def run_bible_history_restore(verses, stored_references):
    source = PRESENTATION.read_text(encoding="utf-8")
    helper = _extract_function(source, "restoreBibleHistory")
    script = "\n".join(
        [
            f"const bibleVerses = {json.dumps(verses, ensure_ascii=False)};",
            helper,
            f"const references = {json.dumps(stored_references, ensure_ascii=False)};",
            "process.stdout.write(JSON.stringify(restoreBibleHistory(bibleVerses, references)));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )
    return json.loads(result.stdout)


def run_bible_history_persist(history):
    source = PRESENTATION.read_text(encoding="utf-8")
    helper = _extract_function(source, "persistBibleHistory")
    script = "\n".join(
        [
            "var STORAGE_BIBLE_HISTORY = 'catalog-presentation-bible-history';",
            f"var bibleHistory = {json.dumps(history, ensure_ascii=False)};",
            "var saved = null;",
            "function writeStorage(key, value) { saved = {key, value}; return true; }",
            helper,
            "persistBibleHistory();",
            "process.stdout.write(JSON.stringify(saved));",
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


def test_bible_search_matches_passage_references_and_verse_text_without_diacritics():
    verses = [
        {
            "reference": "João 3:16",
            "text": "Porque Deus amou ao mundo de tal maneira.",
        },
        {"reference": "Salmos 23:1", "text": "O Senhor é o meu pastor."},
    ]

    assert run_bible_search_helpers(
        {"verses": verses, "query": "JOAO 3:16"}
    ) == ["João 3:16"]
    assert run_bible_search_helpers(
        {"verses": [{"book": "Gênesis", "chapter": 1, "verse": 1, "reference": "Gênesis 1:1", "text": "No princípio."}], "query": "gn 1:1"}
    ) == ["Gênesis 1:1"]
    assert run_bible_search_helpers(
        {"verses": verses, "query": "senhor e o meu pastor"}
    ) == ["Salmos 23:1"]
    assert run_bible_search_helpers({"verses": verses, "query": ""}) == []


def test_bible_navigation_advances_across_chapter_boundary():
    verses = [
        {"reference": "Gênesis 1:31", "book": "Gênesis", "chapter": 1, "verse": 31, "text": "Fim do primeiro capítulo."},
        {"reference": "Gênesis 2:1", "book": "Gênesis", "chapter": 2, "verse": 1, "text": "Começo do segundo capítulo."},
        {"reference": "Gênesis 2:2", "book": "Gênesis", "chapter": 2, "verse": 2, "text": "Segundo versículo do capítulo."},
    ]

    assert run_bible_navigation(verses, selected_index=0) == {
        "currentIndex": 1,
        "verse": "Gênesis 2:1\nComeço do segundo capítulo.",
        "biblePresentation": True,
        "renderCount": 2,
        "focusCount": 0,
        "remoteCommands": [
            {
                "action": "bible",
                "raw": "Gênesis 1:31\nFim do primeiro capítulo.",
                "title": "Gênesis 1:31",
                "index": 0,
                "viewMode": "slide",
            },
            {
                "action": "bible",
                "raw": "Gênesis 2:1\nComeço do segundo capítulo.\n\nGênesis 2:2\nSegundo versículo do capítulo.",
                "title": "Gênesis 2:1",
                "index": 0,
                "viewMode": "slide",
            },
        ],
    }


def test_bible_scroll_groups_verses_by_chapter_and_advances_between_chapters():
    verses = [
        {"reference": "Gênesis 1:1", "book": "Gênesis", "chapter": 1, "text": "Primeiro versículo."},
        {"reference": "Gênesis 1:2", "book": "Gênesis", "chapter": 1, "text": "Último versículo."},
        {"reference": "Gênesis 2:1", "book": "Gênesis", "chapter": 2, "text": "Início do capítulo seguinte."},
        {"reference": "Gênesis 2:2", "book": "Gênesis", "chapter": 2, "text": "Versículo seguinte."},
        {"reference": "Êxodo 1:1", "book": "Êxodo", "chapter": 1, "text": "Outro livro."},
    ]

    assert run_bible_chapter_range(verses, 2) == {"start": 2, "end": 3}
    assert run_bible_chapter_range(verses, 4) == {"start": 4, "end": 4}
    assert run_bible_navigation(verses, selected_index=1, view_mode="scroll") == {
        "currentIndex": 2,
        "verse": "Gênesis 2:1\nInício do capítulo seguinte.",
        "biblePresentation": True,
        "renderCount": 2,
        "focusCount": 0,
        "remoteCommands": [
            {
                "action": "bible",
                "raw": "Gênesis 1:1\nPrimeiro versículo.\n\nGênesis 1:2\nÚltimo versículo.",
                "title": "Gênesis 1:2",
                "index": 1,
                "viewMode": "scroll",
            },
            {
                "action": "bible",
                "raw": "Gênesis 2:1\nInício do capítulo seguinte.\n\nGênesis 2:2\nVersículo seguinte.",
                "title": "Gênesis 2:1",
                "index": 0,
                "viewMode": "scroll",
            },
        ],
    }
    assert run_bible_navigation(verses, selected_index=2, view_mode="scroll") == {
        "currentIndex": 3,
        "verse": "Gênesis 2:2\nVersículo seguinte.",
        "biblePresentation": True,
        "renderCount": 1,
        "focusCount": 1,
        "remoteCommands": [
            {
                "action": "bible",
                "raw": "Gênesis 2:1\nInício do capítulo seguinte.\n\nGênesis 2:2\nVersículo seguinte.",
                "title": "Gênesis 2:1",
                "index": 0,
                "viewMode": "scroll",
            },
            {"action": "index", "index": 1},
        ],
    }


def test_bible_book_picker_groups_chapters_and_verse_numbers():
    source = PRESENTATION.read_text(encoding="utf-8")
    helper = _extract_function(source, "getBibleBooks")
    abbreviation = _extract_function(source, "getBibleBookAbbreviation")
    normalize = _extract_function(source, "normalizeSearchText")
    script = "\n".join(
        [
            "var ZEFANIA_BOOK_NAMES = ['Gênesis'];",
            "var BIBLE_BOOK_ABBREVIATIONS = ['Gn'];",
            normalize,
            abbreviation,
            helper,
            "const books = getBibleBooks([",
            "{book: 'Gênesis', chapter: 1, verse: 1},",
            "{book: 'Gênesis', chapter: 1, verse: 2},",
            "{book: 'Gênesis', chapter: 2, verse: 1},",
            "]);",
            "process.stdout.write(JSON.stringify(books));",
        ]
    )
    result = subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    )

    assert json.loads(result.stdout) == [
        {
            "name": "Gênesis",
            "abbreviation": "Gn",
            "chapters": [
                {"number": 1, "verses": [1, 2]},
                {"number": 2, "verses": [1]},
            ],
        }
    ]


def test_bible_history_restores_saved_references_and_discards_missing_ones():
    verses = [
        {"reference": "João 11:35", "text": "Jesus chorou."},
        {"reference": "Marcos 9:21", "text": "Há quanto tempo lhe sucede isto?"},
    ]

    assert run_bible_history_restore(
        verses, '["Marcos 9:21", "João 11:35", "Livro 1:1", "Marcos 9:21"]'
    ) == [verses[1], verses[0]]
    assert run_bible_history_restore(verses, "invalid-json") == []


def test_bible_history_persists_only_references_for_reload_restore():
    history = [
        {"reference": "João 11:35", "text": "Jesus chorou."},
        {"reference": "Marcos 9:21", "text": "Há quanto tempo?"},
    ]

    saved = run_bible_history_persist(history)

    assert saved["key"] == "catalog-presentation-bible-history"
    assert json.loads(saved["value"]) == ["João 11:35", "Marcos 9:21"]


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
