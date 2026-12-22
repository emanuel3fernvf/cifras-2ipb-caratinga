from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import event_manager
import local_editor_server as server


ROOT = Path(__file__).resolve().parents[1]
SCRIPT_VARIANTS = {
    "17-e-18-de-outubro": 1,
    "2026_03_15_DOM": 2,
    "2026_04_19": 2,
    "2026_05_31": 3,
    "2026_06_21": 3,
    "2026_06_27": 3,
    "2026_07_05_DOM": 4,
    "2026_07_11_UMP": 4,
    "2026_07_12_DOM": 5,
    "2026_08_02": 6,
    "2026_08_16": 7,
    "2026_08_30": 1,
    "2026_09_06": 1,
    "2026_09_12": 1,
    "2026_09_20": 8,
    "2026_10_04": 1,
    "2026_10_29": 1,
    "2026_11_01": 1,
    "musical_pascoa_UMP_2026": 2,
    "nivel-1": 1,
    "pergunte-aos-animais-musical": 9,
}
STYLE_VARIANTS = {
    "17-e-18-de-outubro": 1,
    "2026_03_15_DOM": 2,
    "2026_04_19": 2,
    "2026_05_31": 2,
    "2026_06_21": 2,
    "2026_06_27": 2,
    "2026_07_05_DOM": 2,
    "2026_07_11_UMP": 2,
    "2026_07_12_DOM": 2,
    "2026_08_02": 1,
    "2026_08_16": 3,
    "2026_08_30": 1,
    "2026_09_06": 1,
    "2026_09_12": 1,
    "2026_09_20": 1,
    "2026_10_04": 1,
    "2026_10_29": 1,
    "2026_11_01": 1,
    "musical_pascoa_UMP_2026": 2,
    "nivel-1": 1,
    "pergunte-aos-animais-musical": 4,
}


class EventManagerTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        shutil.copytree(ROOT / "_referencia_evento", self.root / "_referencia_evento")
        (self.root / "catalogo.json").write_text('{"folders": []}\n', encoding="utf-8")

    def test_create_named_and_dated_events_from_reference(self) -> None:
        named = event_manager.create_event(self.root, {"mode": "name", "name": "Culto de Ação de Graças"})
        dated = event_manager.create_event(self.root, {"mode": "date", "date": "2027-01-09"})
        self.assertEqual(named["name"], "culto-de-acao-de-gracas")
        self.assertEqual(dated["name"], "2027_01_09")
        self.assertIn("Culto de Ação de Graças", (self.root / named["path"]).read_text(encoding="utf-8"))
        self.assertIn("09/01/2027", (self.root / dated["path"]).read_text(encoding="utf-8"))
        self.assertFalse((self.root / named["name"] / "index.js").exists())
        self.assertFalse((self.root / named["name"] / "index.css").exists())
        generated = (self.root / named["path"]).read_text(encoding="utf-8")
        self.assertIn("../assets/index-layout-g1.css?v=", generated)
        self.assertIn("../assets/index.js?v=", generated)
        self.assertIn('id="holyrics-export-btn"', generated)
        self.assertNotIn("<style", generated)
        with self.assertRaises(event_manager.ManagerError):
            event_manager.create_event(self.root, {"mode": "name", "name": "x" * 31})

    def test_general_folder_is_hidden_from_catalog_and_can_be_reclassified(self) -> None:
        event = event_manager.create_event(self.root, {
            "mode": "name", "name": "Material Geral", "type": "general",
        })
        folder = self.root / event["name"]
        (folder / "letra.html").write_text("<pre>Texto que não é cifra</pre>", encoding="utf-8")

        listed = event_manager.list_events(self.root)[0]
        self.assertEqual(listed["type"], "general")
        self.assertEqual(listed["songs"], [])
        self.assertTrue((folder / ".folder.json").is_file())
        self.assertEqual(json.loads((self.root / "catalogo.json").read_text(encoding="utf-8"))["folders"], [])

        updated = event_manager.update_event(self.root, {
            "folder": event["name"], "title": "Material Geral", "subtitle": "Material",
            "newFolder": "material-geral", "type": "songs",
        })
        self.assertFalse((self.root / updated["name"] / ".folder.json").exists())
        self.assertEqual(
            [item["directory"] for item in json.loads((self.root / "catalogo.json").read_text(encoding="utf-8"))["folders"]],
            ["material-geral"],
        )

    def test_general_folder_type_moves_when_renaming_and_rejects_unknown_type(self) -> None:
        event = event_manager.create_event(self.root, {
            "mode": "name", "name": "Material", "type": "general",
        })
        updated = event_manager.update_event(self.root, {
            "folder": event["name"], "title": "Material", "subtitle": "Material",
            "newFolder": "material-renomeado", "type": "general",
        })
        self.assertEqual(
            json.loads((self.root / updated["name"] / ".folder.json").read_text(encoding="utf-8")),
            {"type": "general"},
        )
        self.assertEqual(event_manager.list_events(self.root)[0]["type"], "general")
        with self.assertRaises(event_manager.ManagerError):
            event_manager.create_event(self.root, {
                "mode": "name", "name": "Tipo Inválido", "type": "unknown",
            })

    def test_song_capos_and_trash_flow(self) -> None:
        event = event_manager.create_event(self.root, {"mode": "name", "name": "Evento Teste"})
        song = event_manager.create_song(self.root, {"folder": event["name"], "title": "Canção Ágil", "artist": "Artista"})
        page = self.root / event["name"] / song["filename"]
        self.assertIn('<pre>Canção Ágil — Artista', page.read_text(encoding="utf-8"))
        self.assertIn("../assets/index.css?v=", page.read_text(encoding="utf-8"))
        event_manager.add_capo(self.root, {"folder": event["name"], "filename": song["filename"], "fret": 2})
        event_manager.add_capo(self.root, {"folder": event["name"], "filename": song["filename"], "fret": 4})
        listed = event_manager.list_events(self.root)[0]["songs"][0]
        self.assertEqual(listed["capos"], [2, 4])
        index_source = (self.root / event["name"] / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("managed-songs-style", index_source)
        self.assertIn("assets/index.css", index_source)
        with self.assertRaises(event_manager.ManagerError):
            event_manager.add_capo(self.root, {"folder": event["name"], "filename": song["filename"], "fret": 4})
        event_manager.delete_capo(self.root, {"folder": event["name"], "filename": song["filename"], "fret": 2})
        event_manager.delete_song(self.root, {"folder": event["name"], "filename": song["filename"]})
        self.assertFalse(page.exists())
        self.assertTrue(any((self.root / "_lixeira").rglob(song["filename"])))
        event_manager.delete_event(self.root, {"folder": event["name"]})
        self.assertFalse((self.root / event["name"]).exists())
        catalog = json.loads((self.root / "catalogo.json").read_text(encoding="utf-8"))
        self.assertEqual(catalog["folders"], [])

    def test_create_and_update_song_with_youtube_and_rename(self) -> None:
        event = event_manager.create_event(self.root, {"mode": "name", "name": "Evento Teste"})
        song = event_manager.create_song(self.root, {
            "folder": event["name"], "title": "Canção", "artist": "Artista",
            "youtube": "https://youtu.be/dQw4w9WgXcQ",
        })
        event_manager.add_capo(self.root, {"folder": event["name"], "filename": song["filename"], "fret": 3})
        source = (self.root / event["name"] / song["filename"]).read_text(encoding="utf-8")
        self.assertIn('src="https://www.youtube.com/embed/dQw4w9WgXcQ"', source)

        updated = event_manager.update_song(self.root, {
            "folder": event["name"], "filename": song["filename"], "title": "Nova Canção",
            "artist": "Novo Artista", "youtube": "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        })
        page = self.root / event["name"] / updated["filename"]
        self.assertFalse((self.root / event["name"] / song["filename"]).exists())
        self.assertIn("Nova Canção — Novo Artista", page.read_text(encoding="utf-8"))
        self.assertIn('src="https://www.youtube.com/embed/aqz-KE-bpKQ"', page.read_text(encoding="utf-8"))
        index = (self.root / event["name"] / "index.html").read_text(encoding="utf-8")
        self.assertIn("Nova%20Can%C3%A7%C3%A3o%20-%20Novo%20Artista.html?tr=-3", index)
        listed = event_manager.list_events(self.root)[0]["songs"][0]
        self.assertEqual(listed["youtube"], "https://www.youtube.com/watch?v=aqz-KE-bpKQ")

        event_manager.update_song(self.root, {
            "folder": event["name"], "filename": updated["filename"], "title": "Nova Canção",
            "artist": "Novo Artista", "youtube": "",
        })
        self.assertNotIn("sticky-top", page.read_text(encoding="utf-8"))

    def test_import_song_from_catalog_adds_clean_file_to_event(self) -> None:
        source_event = event_manager.create_event(self.root, {"mode": "name", "name": "Origem"})
        target_event = event_manager.create_event(self.root, {"mode": "name", "name": "Destino"})
        source_song = event_manager.create_song(self.root, {
            "folder": source_event["name"], "title": "Caminho Seguro", "artist": "Banda",
        })
        source = self.root / source_event["name"] / source_song["filename"]
        original_source = source.read_bytes()

        imported = event_manager.import_song(self.root, {
            "folder": target_event["name"], "source": source_song["path"],
        })

        target = self.root / target_event["name"] / source_song["filename"]
        self.assertEqual(imported["filename"], source_song["filename"])
        imported_source = target.read_text(encoding="utf-8")
        self.assertIn("<pre>Caminho Seguro — Banda\n\n</pre>", imported_source)
        self.assertIn('class="back-to-index-btn" href="index.html"', imported_source)
        self.assertNotRegex(imported_source, r"<p(?:\s|>)")
        self.assertNotIn("next-song-btn", imported_source)
        self.assertIn("Caminho Seguro — Banda", (self.root / target_event["name"] / "index.html").read_text(encoding="utf-8"))
        self.assertTrue(source.is_file())
        self.assertEqual(source.read_bytes(), original_source)
        with self.assertRaises(event_manager.ManagerError) as collision:
            event_manager.import_song(self.root, {
                "folder": target_event["name"], "source": source_song["path"],
            })
        self.assertEqual(collision.exception.code, "song_exists")
        with self.assertRaises(event_manager.ManagerError) as invalid:
            event_manager.import_song(self.root, {
                "folder": target_event["name"], "source": "../_referencia_evento/cifra.html",
            })
        self.assertEqual(invalid.exception.code, "path_forbidden")

    def test_import_song_keeps_only_pre_content_and_current_index_link(self) -> None:
        source_event = event_manager.create_event(self.root, {"mode": "name", "name": "Origem"})
        target_event = event_manager.create_event(self.root, {"mode": "name", "name": "Destino"})
        source_song = event_manager.create_song(self.root, {
            "folder": source_event["name"], "title": "Caminho Seguro", "artist": "Banda",
        })
        source = self.root / source_event["name"] / source_song["filename"]
        source.write_text(
            '<!doctype html><html><head><title>Outra página</title></head><body>'
            '<span class="holyrics-title" hidden>Caminho Seguro</span>'
            '<span class="holyrics-artist" hidden>Banda</span>'
            '<div class="pre-intro-fala"><p>Tom: G</p><p>Notas de importação</p></div>'
            '<iframe src="https://www.youtube.com/embed/example"></iframe>'
            '<pre>Caminho Seguro — Banda\n\nG       D\nConteúdo principal\n</pre>'
            '<a class="back-to-index-btn" href="../indice-antigo.html">Índice antigo</a>'
            '<a class="next-song-btn" href="outra.html">Próxima</a>'
            '<script>conteúdo auxiliar</script></body></html>',
            encoding="utf-8",
        )

        event_manager.import_song(self.root, {
            "folder": target_event["name"], "source": source_song["path"],
        })

        imported = (self.root / target_event["name"] / source_song["filename"]).read_text(encoding="utf-8")
        self.assertIn("<pre>Caminho Seguro — Banda\n\nG       D\nConteúdo principal\n</pre>", imported)
        self.assertIn('class="back-to-index-btn" href="index.html"', imported)
        self.assertNotIn("pre-intro-fala", imported)
        self.assertNotIn("Notas de importação", imported)
        self.assertNotIn("<iframe", imported)
        self.assertNotIn("next-song-btn", imported)
        self.assertNotIn("outra.html", imported)
        self.assertNotRegex(imported, r"<p(?:\s|>)")

    def test_rejects_invalid_youtube_and_song_rename_collision(self) -> None:
        event = event_manager.create_event(self.root, {"mode": "name", "name": "Evento Teste"})
        first = event_manager.create_song(self.root, {"folder": event["name"], "title": "Uma", "artist": "Banda"})
        event_manager.create_song(self.root, {"folder": event["name"], "title": "Outra", "artist": "Banda"})
        with self.assertRaises(event_manager.ManagerError) as invalid:
            event_manager.update_song(self.root, {"folder": event["name"], "filename": first["filename"], "title": "Uma", "artist": "Banda", "youtube": "https://example.com/video"})
        self.assertEqual(invalid.exception.code, "invalid_youtube")
        with self.assertRaises(event_manager.ManagerError) as collision:
            event_manager.update_song(self.root, {"folder": event["name"], "filename": first["filename"], "title": "Outra", "artist": "Banda", "youtube": ""})
        self.assertEqual(collision.exception.code, "song_exists")

    def test_accepts_supported_youtube_url_formats(self) -> None:
        urls = (
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
            "https://www.youtube.com/live/dQw4w9WgXcQ",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
        )
        for url in urls:
            with self.subTest(url=url):
                self.assertEqual(event_manager._youtube_embed_url(url), "https://www.youtube.com/embed/dQw4w9WgXcQ")

    def test_update_event_title_subtitle_and_folder(self) -> None:
        event = event_manager.create_event(self.root, {"mode": "date", "date": "2027-01-09"})
        updated = event_manager.update_event(self.root, {
            "folder": event["name"], "title": "Culto Especial", "subtitle": "Noite",
            "newFolder": "culto_especial-2027",
        })
        self.assertEqual(updated["name"], "culto_especial-2027")
        self.assertFalse((self.root / event["name"]).exists())
        source = (self.root / updated["name"] / "index.html").read_text(encoding="utf-8")
        self.assertIn("<h1>Culto Especial</h1>", source)
        self.assertIn("<p>Noite</p>", source)
        listed = event_manager.list_events(self.root)[0]
        self.assertEqual((listed["title"], listed["subtitle"]), ("Culto Especial", "Noite"))

    def test_song_and_event_updates_roll_back_when_catalog_fails(self) -> None:
        event = event_manager.create_event(self.root, {"mode": "name", "name": "Evento Teste"})
        song = event_manager.create_song(self.root, {"folder": event["name"], "title": "Canção", "artist": "Artista"})
        with mock.patch("event_manager.update_catalog", side_effect=OSError("falha")):
            with self.assertRaises(event_manager.ManagerError):
                event_manager.update_song(self.root, {"folder": event["name"], "filename": song["filename"], "title": "Nova", "artist": "Banda", "youtube": ""})
        self.assertTrue((self.root / event["name"] / song["filename"]).exists())
        self.assertFalse((self.root / event["name"] / "Nova - Banda.html").exists())

        with mock.patch("event_manager.update_catalog", side_effect=OSError("falha")):
            with self.assertRaises(event_manager.ManagerError):
                event_manager.update_event(self.root, {"folder": event["name"], "title": "Novo", "subtitle": "Teste", "newFolder": "novo-evento"})
        self.assertTrue((self.root / event["name"]).exists())
        self.assertFalse((self.root / "novo-evento").exists())

    def test_api_management_contract(self) -> None:
        api = server.EditorAPI(server.EditorService(self.root))
        created = api.post(server.EVENTS_ENDPOINT, {"mode": "name", "name": "API Local"})
        self.assertEqual(created.status, 201)
        updated = api.put(server.EVENTS_ENDPOINT, {"folder": "api-local", "title": "API Editada", "subtitle": "Teste", "newFolder": "api-editada"})
        self.assertEqual(updated.status, 200)
        deleted = api.delete(server.EVENTS_ENDPOINT, {"folder": "api-editada"})
        self.assertEqual(deleted.status, 200)

    def test_management_ui_is_guarded_by_local_hostname_and_health(self) -> None:
        source = (ROOT / "configuracoes.js").read_text(encoding="utf-8")
        markup = (ROOT / "configuracoes.html").read_text(encoding="utf-8")
        self.assertIn("location.hostname==='127.0.0.1'||location.hostname==='localhost'", source)
        self.assertIn("await jsonRequest('health')", source)
        self.assertIn("O servidor está desatualizado", source)
        self.assertIn("Array.isArray(event.songs)?event.songs:[]", source)
        self.assertIn("method:'PUT'", source)
        self.assertIn("Link do YouTube (opcional)", source)
        self.assertIn("Editar cifra", source)
        self.assertIn("Editar pasta", source)
        self.assertIn("Arquivos gerais (fora do catálogo)", source)
        self.assertIn("type:type.value", source)
        self.assertIn('class="dropdown management-only" hidden', markup)
        self.assertNotIn("configuracoes.js", (ROOT / "catalogo.html").read_text(encoding="utf-8"))

    def test_song_editors_require_lan_session_before_enabling_controls(self) -> None:
        editor_scripts = []
        for path in (ROOT / "assets").glob("index-variant-*.js"):
            source = path.read_text(encoding="utf-8")
            if "var serverConfirmed = false;" not in source:
                continue
            editor_scripts.append(path)
            self.assertIn("window.ChordEditorLanAuth.getSession()", source)
            self.assertNotIn(
                "Para editar esta cifra, valide a senha em configuracoes.html.",
                source,
            )
            self.assertLess(
                source.index("window.ChordEditorLanAuth.getSession()"),
                source.index("localEditor.enabled = true;"),
            )
        self.assertTrue(editor_scripts)

    def test_song_editors_support_touch_insertion_and_visible_movement_controls(self) -> None:
        editor_folders = (
            "_referencia_evento",
            "17-e-18-de-outubro",
            "2026_08_02",
            "2026_08_16",
            "2026_08_30",
            "2026_09_06",
            "2026_09_12",
            "2026_09_20",
            "2026_10_04",
            "pergunte-aos-animais-musical",
        )
        for folder in editor_folders:
            with self.subTest(folder=folder):
                script_variant = SCRIPT_VARIANTS.get(folder, 1)
                style_variant = STYLE_VARIANTS.get(folder, 1)
                source = (ROOT / "assets" / f"index-variant-{script_variant}.js").read_text(encoding="utf-8")
                styles = (ROOT / "assets" / f"index-style-{style_variant}.css").read_text(encoding="utf-8")
                markup = (ROOT / folder / "index.html").read_text(encoding="utf-8")
                self.assertIn("function insertPaletteChordAtPointer", source)
                self.assertIn("Mover acorde para a esquerda", source)
                self.assertIn("Mover acorde para a direita", source)
                self.assertIn("@media (hover: none), (pointer: coarse)", styles)
                self.assertIn('../assets/index.js?v=', markup)
                self.assertIn('../assets/index.css?v=', markup)

    def test_editor_buttons_live_inside_movable_chord_palette(self) -> None:
        for folder in ("_referencia_evento", "2026_08_02", "2026_08_16", "2026_08_30"):
            with self.subTest(folder=folder):
                script_variant = SCRIPT_VARIANTS.get(folder, 1)
                style_variant = STYLE_VARIANTS.get(folder, 1)
                source = (ROOT / "assets" / f"index-variant-{script_variant}.js").read_text(encoding="utf-8")
                styles = (ROOT / "assets" / f"index-style-{style_variant}.css").read_text(encoding="utf-8")
                self.assertIn("actions.className = 'chord-palette-actions'", source)
                self.assertIn("createLocalEditorToolbarButtons(actions)", source)
                self.assertNotIn("createLocalEditorToolbarButtons(row);", source)
                self.assertIn(".chord-palette-actions", styles)

    def test_full_editor_can_split_a_chord_and_lyric_pair(self) -> None:
        folders = (
            "_referencia_evento",
            "2026_08_02",
            "2026_08_16",
            "2026_08_30",
            "2026_09_06",
            "2026_09_12",
            "2026_09_20",
        )
        for folder in folders:
            with self.subTest(folder=folder):
                script_variant = SCRIPT_VARIANTS.get(folder, 1)
                source = (ROOT / "assets" / f"index-variant-{script_variant}.js").read_text(encoding="utf-8")
                self.assertIn("Quebrar acorde + letra", source)
                self.assertIn("function splitChordAndLyricPair()", source)
                self.assertIn("if (!isChordLine(chordLine))", source)
                self.assertIn("column < chords[i].end", source)
                self.assertIn("var chordAfter = chordLine.slice(column);", source)
                self.assertIn("lyricLine.slice(column).replace(/^\\s+/, '')", source)
                self.assertIn("letter.toLocaleUpperCase('pt-BR')", source)
                self.assertIn("textarea.setSelectionRange(newLyricStart, newLyricStart)", source)
                self.assertNotIn("new Array(column + 1).join(' ')", source)
                self.assertIn("textarea.dispatchEvent(new Event('input'", source)


if __name__ == "__main__":
    unittest.main()
