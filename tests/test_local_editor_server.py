from __future__ import annotations

import hashlib
import base64
import ipaddress
import io
import json
import os
import stat
import subprocess
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout
from email.message import Message
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer

import local_editor_server as server


class EditorServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.root = Path(self.temporary_directory.name)
        (self.root / "culto").mkdir()
        self.relative_path = "culto/Música & Teste.html"
        self.page_path = self.root / self.relative_path
        self.original_source = (
            '<!DOCTYPE html>\n<html><head><title>Fora</title></head><body>\n'
            '<pre class="cifra">F &amp; G\nAm</pre>\n'
            '<aside data-value="&amp;">Não alterar</aside>\n</body></html>\n'
        )
        self.page_path.write_text(self.original_source, encoding="utf-8")
        self.service = server.EditorService(self.root)

    def assert_error(self, code: str, callback) -> server.EditorError:
        with self.assertRaises(server.EditorError) as context:
            callback()
        self.assertEqual(context.exception.code, code)
        return context.exception

    def test_load_returns_plain_pre_text_and_sha256_revision(self) -> None:
        document = self.service.load_document(self.relative_path)

        self.assertEqual(document.path, self.relative_path)
        self.assertEqual(document.pre_text, "F & G\nAm")
        self.assertEqual(
            document.revision,
            hashlib.sha256(self.original_source.encode("utf-8")).hexdigest(),
        )

    def test_lists_only_valid_index_pages(self) -> None:
        (self.root / "culto" / "index.html").write_text("índice", encoding="utf-8")
        (self.root / "outra").mkdir()
        (self.root / "outra" / "index.html").write_text("índice", encoding="utf-8")

        indexes = self.service.list_indexes()
        self.assertEqual([(item["name"], item["path"]) for item in indexes], [("outra", "outra/index.html"), ("culto", "culto/index.html")])
        self.assertEqual(indexes[1]["songs"][0]["filename"], "Música & Teste.html")

    def test_creates_executable_desktop_shortcut_for_current_port(self) -> None:
        launcher = self.root / "local_app_launcher.py"
        launcher.write_text("# launcher", encoding="utf-8")
        python = self.root / "linux" / "venv" / "bin" / "python"
        python.parent.mkdir(parents=True)
        python.touch()
        desktop = self.root / "Desktop"

        with (
            mock.patch("local_editor_server._desktop_directory", return_value=desktop),
            mock.patch("local_editor_server.subprocess.run") as run,
        ):
            shortcut = self.service.create_desktop_shortcut(8765)

        source = shortcut.read_text(encoding="utf-8")
        self.assertIn("Name=Cifras 2IPB Caratinga", source)
        self.assertIn(str(python), source)
        self.assertIn("--port 8765", source)
        self.assertTrue(stat.S_IMODE(shortcut.stat().st_mode) & stat.S_IXUSR)
        run.assert_called_once_with(
            ["gio", "set", str(shortcut), "metadata::trusted", "true"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=False,
        )

    def test_save_escapes_text_and_preserves_everything_outside_pre(self) -> None:
        os.chmod(self.page_path, 0o640)
        document = self.service.load_document(self.relative_path)
        replacement = 'F# < G & "D"\nC > B'

        result = self.service.save_document(
            self.relative_path, replacement, document.revision
        )

        expected_source = self.original_source.replace(
            "F &amp; G\nAm", 'F# &lt; G &amp; "D"\nC &gt; B'
        )
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), expected_source)
        self.assertEqual(
            result.revision,
            hashlib.sha256(expected_source.encode("utf-8")).hexdigest(),
        )
        self.assertEqual(stat.S_IMODE(self.page_path.stat().st_mode), 0o640)
        self.assertEqual(
            self.service.load_document(self.relative_path).pre_text, replacement
        )

    def test_same_content_does_not_replace_file(self) -> None:
        document = self.service.load_document(self.relative_path)
        with mock.patch.object(self.service, "_atomic_replace") as atomic_replace:
            result = self.service.save_document(
                self.relative_path, document.pre_text, document.revision
            )

        atomic_replace.assert_not_called()
        self.assertEqual(result.revision, document.revision)

    def test_stale_revision_is_rejected_without_overwriting_external_change(self) -> None:
        document = self.service.load_document(self.relative_path)
        external_source = self.original_source.replace("<title>Fora", "<title>Externo")
        self.page_path.write_text(external_source, encoding="utf-8")

        error = self.assert_error(
            "revision_conflict",
            lambda: self.service.save_document(
                self.relative_path, "C", document.revision
            ),
        )

        self.assertEqual(error.status, 409)
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), external_source)

    def test_change_during_atomic_save_is_rechecked(self) -> None:
        document = self.service.load_document(self.relative_path)
        original_atomic_replace = self.service._atomic_replace
        external_source = self.original_source.replace("F &amp; G", "ALTERAÇÃO EXTERNA")

        def race(target: Path, data: bytes, expected_revision: str) -> None:
            target.write_text(external_source, encoding="utf-8")
            original_atomic_replace(target, data, expected_revision)

        with mock.patch.object(
            self.service, "_atomic_replace", side_effect=race
        ):
            self.assert_error(
                "revision_conflict",
                lambda: self.service.save_document(
                    self.relative_path, "C D E", document.revision
                ),
            )

        self.assertEqual(self.page_path.read_text(encoding="utf-8"), external_source)
        self.assertEqual(list(self.page_path.parent.glob(".*.tmp")), [])

    def test_write_failure_keeps_original_and_removes_temporary_file(self) -> None:
        document = self.service.load_document(self.relative_path)

        with mock.patch("local_editor_server.os.replace", side_effect=OSError("falha")):
            error = self.assert_error(
                "write_failed",
                lambda: self.service.save_document(
                    self.relative_path, "C D E", document.revision
                ),
            )

        self.assertEqual(error.status, 500)
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), self.original_source)
        self.assertEqual(list(self.page_path.parent.glob(".*.tmp")), [])

    def test_forbidden_and_missing_paths_have_specific_errors(self) -> None:
        forbidden = (
            "../fora.html",
            "/tmp/fora.html",
            "culto\\Música & Teste.html",
            "culto/../culto/Música & Teste.html",
            "culto/notas.txt",
        )
        for requested_path in forbidden:
            with self.subTest(path=requested_path):
                error = self.assert_error(
                    "path_forbidden",
                    lambda requested_path=requested_path: self.service.load_document(
                        requested_path
                    ),
                )
                self.assertEqual(error.status, 403)

        error = self.assert_error(
            "file_not_found", lambda: self.service.load_document("culto/ausente.html")
        )
        self.assertEqual(error.status, 404)

    def test_symlink_cannot_escape_root(self) -> None:
        with tempfile.TemporaryDirectory() as outside_directory:
            outside_page = Path(outside_directory) / "outside.html"
            outside_page.write_text("<pre>C</pre>", encoding="utf-8")
            link = self.root / "culto" / "link.html"
            try:
                link.symlink_to(outside_page)
            except (OSError, NotImplementedError):
                self.skipTest("links simbólicos não são suportados neste sistema")

            error = self.assert_error(
                "path_forbidden",
                lambda: self.service.load_document("culto/link.html"),
            )
            self.assertEqual(error.status, 403)

    def test_invalid_html_and_encoding_are_rejected(self) -> None:
        invalid_pages = {
            "none.html": "<html><body>sem cifra</body></html>",
            "two.html": "<pre>C</pre><pre>D</pre>",
            "open.html": "<html><pre>C</html>",
            "self-closing.html": "<html><pre /></html>",
        }
        for name, source in invalid_pages.items():
            page = self.root / name
            page.write_text(source, encoding="utf-8")
            with self.subTest(name=name):
                error = self.assert_error(
                    "invalid_html", lambda name=name: self.service.load_document(name)
                )
                self.assertEqual(error.status, 422)

        invalid_utf8 = self.root / "invalid-utf8.html"
        invalid_utf8.write_bytes(b"<pre>\xff</pre>")
        error = self.assert_error(
            "invalid_encoding",
            lambda: self.service.load_document("invalid-utf8.html"),
        )
        self.assertEqual(error.status, 422)

    def test_pre_like_text_in_script_and_comment_is_not_counted(self) -> None:
        page = self.root / "semantic.html"
        page.write_text(
            '<!-- <pre>comentário</pre> --><script>const x = "<pre>fake</pre>";</script>'
            "<PRE>C &amp; D</PRE>",
            encoding="utf-8",
        )

        document = self.service.load_document("semantic.html")

        self.assertEqual(document.pre_text, "C & D")

    def test_invalid_revision_and_pre_text_types_are_rejected(self) -> None:
        document = self.service.load_document(self.relative_path)
        for revision in ("", "abc", None, 10):
            with self.subTest(revision=revision):
                self.assert_error(
                    "invalid_request",
                    lambda revision=revision: self.service.save_document(
                        self.relative_path, "C", revision
                    ),
                )
        self.assert_error(
            "invalid_request",
            lambda: self.service.save_document(
                self.relative_path, 123, document.revision
            ),
        )


class EditorApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.root = Path(self.temporary_directory.name)
        self.relative_path = "pasta/Cântico.html"
        (self.root / "pasta").mkdir()
        (self.root / self.relative_path).write_text(
            "<html><pre>Em  C  D</pre><footer>fora</footer></html>",
            encoding="utf-8",
        )
        self.service = server.EditorService(self.root)
        self.api = server.EditorAPI(self.service)

    def test_health_contract_is_exact_and_static_get_is_delegated(self) -> None:
        response = self.api.get(server.HEALTH_ENDPOINT)

        self.assertEqual(response, server.ApiResponse(200, {"ok": True}))
        self.assertIsNone(self.api.get("/pasta/C%C3%A2ntico.html"))

    def test_songs_post_imports_a_catalog_file_into_the_requested_folder(self) -> None:
        source_folder = self.root / "origem"
        target_folder = self.root / "destino"
        template_source = Path(__file__).resolve().parents[1] / "_referencia_evento" / "cifra.html.template"
        template_folder = self.root / "_referencia_evento"
        source_folder.mkdir()
        target_folder.mkdir()
        template_folder.mkdir()
        (template_folder / "cifra.html.template").write_text(
            template_source.read_text(encoding="utf-8"), encoding="utf-8"
        )
        source = source_folder / "Cântico.html"
        source.write_text("<html><head><title>Cântico</title></head><body><pre>Em C</pre></body></html>", encoding="utf-8")
        (source_folder / "index.html").write_text("<html><body></body></html>", encoding="utf-8")
        (target_folder / "index.html").write_text("<html><body></body></html>", encoding="utf-8")
        (self.root / "catalogo.json").write_text(
            json.dumps({"folders": [{"songs": [{"path": "origem/Cântico.html"}]}]}),
            encoding="utf-8",
        )

        response = self.api.post(server.SONGS_ENDPOINT, {
            "folder": "destino", "source": "origem/Cântico.html",
        })

        self.assertEqual(response.status, 201)
        imported = (target_folder / source.name).read_text(encoding="utf-8")
        self.assertIn("<pre>Em C</pre>", imported)
        self.assertIn('class="back-to-index-btn" href="index.html"', imported)
        self.assertNotRegex(imported, r"<p(?:\s|>)")
        self.assertIn("Cântico", (target_folder / "index.html").read_text(encoding="utf-8"))

    def test_document_and_save_contract(self) -> None:
        target = server.DOCUMENT_ENDPOINT + "?" + urlencode(
            {"path": self.relative_path}
        )
        loaded = self.api.get(target)
        assert loaded is not None

        self.assertEqual(loaded.status, 200)
        self.assertEqual(loaded.body["ok"], True)
        self.assertEqual(loaded.body["path"], self.relative_path)
        self.assertEqual(loaded.body["preText"], "Em  C  D")
        self.assertRegex(loaded.body["revision"], r"^[0-9a-f]{64}$")

        saved = self.api.post(
            server.SAVE_ENDPOINT,
            {
                "path": self.relative_path,
                "preText": "Em  C G D",
                "expectedRevision": loaded.body["revision"],
            },
        )

        self.assertEqual(saved.status, 200)
        self.assertEqual(set(saved.body), {"ok", "revision"})
        self.assertEqual(saved.body["ok"], True)
        self.assertEqual(
            self.service.load_document(self.relative_path).pre_text, "Em  C G D"
        )

    def test_conflict_and_validation_error_shapes(self) -> None:
        document = self.service.load_document(self.relative_path)
        (self.root / self.relative_path).write_text("<pre>externo</pre>", encoding="utf-8")

        conflict = self.api.post(
            server.SAVE_ENDPOINT,
            {
                "path": self.relative_path,
                "preText": "novo",
                "expectedRevision": document.revision,
            },
        )

        self.assertEqual(conflict.status, 409)
        self.assertEqual(conflict.body["ok"], False)
        self.assertEqual(conflict.body["error"]["code"], "revision_conflict")

        malformed_requests = (
            None,
            [],
            {},
            {"path": self.relative_path},
        )
        for payload in malformed_requests:
            with self.subTest(payload=payload):
                response = self.api.post(server.SAVE_ENDPOINT, payload)
                self.assertEqual(response.status, 400)
                self.assertEqual(response.body["error"]["code"], "invalid_request")

    def test_unknown_endpoints_and_bad_document_query(self) -> None:
        unknown_get = self.api.get(server.API_PREFIX + "unknown")
        assert unknown_get is not None
        self.assertEqual(unknown_get.status, 404)
        self.assertEqual(unknown_get.body["error"]["code"], "endpoint_not_found")

        unknown_post = self.api.post("/qualquer", {})
        self.assertEqual(unknown_post.status, 404)

        for target in (
            server.DOCUMENT_ENDPOINT,
            server.DOCUMENT_ENDPOINT + "?path=a.html&path=b.html",
            server.DOCUMENT_ENDPOINT + "?other=a.html",
            server.HEALTH_ENDPOINT + "?path=a.html",
        ):
            with self.subTest(target=target):
                response = self.api.get(target)
                assert response is not None
                self.assertEqual(response.status, 400)
                self.assertEqual(response.body["error"]["code"], "invalid_request")

    def test_indexes_and_shutdown_endpoints(self) -> None:
        (self.root / "pasta" / "index.html").write_text("índice", encoding="utf-8")

        indexes = self.api.get(server.INDEXES_ENDPOINT)
        shutdown = self.api.post(server.SHUTDOWN_ENDPOINT, {})

        assert indexes is not None
        self.assertEqual(indexes.status, 200)
        self.assertEqual(indexes.body["indexes"][0]["name"], "pasta")
        self.assertEqual(indexes.body["indexes"][0]["path"], "pasta/index.html")
        self.assertEqual(indexes.body["indexes"][0]["songs"][0]["filename"], "Cântico.html")
        self.assertEqual(shutdown, server.ApiResponse(200, {"ok": True, "message": "Servidor encerrado."}))


class HttpAdapterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.root = Path(self.temporary_directory.name)
        (self.root / "song.html").write_text("<pre>C</pre>", encoding="utf-8")
        self.handler_type = server.make_handler(self.root)

    def make_uninitialized_handler(
        self, body: bytes, content_type: str = "application/json"
    ):
        handler = object.__new__(self.handler_type)
        headers = Message()
        headers["Content-Type"] = content_type
        headers["Content-Length"] = str(len(body))
        handler.headers = headers
        handler.rfile = io.BytesIO(body)
        return handler

    def test_json_body_reader_without_socket(self) -> None:
        body = json.dumps({"preText": "á"}, ensure_ascii=False).encode("utf-8")
        handler = self.make_uninitialized_handler(
            body, "application/json; charset=utf-8"
        )

        self.assertEqual(handler._read_json(), {"preText": "á"})

    def test_json_body_reader_rejects_bad_media_and_json(self) -> None:
        handler = self.make_uninitialized_handler(b"{}", "text/plain")
        with self.assertRaises(server.EditorError) as context:
            handler._read_json()
        self.assertEqual(context.exception.status, 415)
        self.assertEqual(context.exception.code, "unsupported_media_type")

        handler = self.make_uninitialized_handler(b"{")
        with self.assertRaises(server.EditorError) as context:
            handler._read_json()
        self.assertEqual(context.exception.status, 400)
        self.assertEqual(context.exception.code, "invalid_json")

    def test_server_factory_is_fixed_to_ipv4_loopback_without_opening_socket(self) -> None:
        fake_server = mock.Mock()
        with mock.patch(
            "local_editor_server.ThreadingHTTPServer", return_value=fake_server
        ) as constructor:
            result = server.create_server(self.root, 8123)

        self.assertIs(result, fake_server)
        address, handler = constructor.call_args.args
        self.assertEqual(address, ("127.0.0.1", 8123))
        self.assertTrue(issubclass(handler, server.SimpleHTTPRequestHandler))
        self.assertEqual(fake_server.daemon_threads, True)

    def test_allowed_hosts_are_restricted_to_loopback_names(self) -> None:
        self.assertTrue(server._allowed_host("127.0.0.1:8000"))
        self.assertTrue(server._allowed_host("localhost:8000"))
        self.assertFalse(server._allowed_host("example.com"))
        self.assertFalse(server._allowed_host(None))
        self.assertTrue(
            server._allowed_host(
                "192.168.1.25:8000",
                bind_host="192.168.1.25",
                server_port=8000,
                lan_mode=True,
            )
        )
        self.assertFalse(
            server._allowed_host(
                "192.168.1.25:8001",
                bind_host="192.168.1.25",
                server_port=8000,
                lan_mode=True,
            )
        )
        self.assertFalse(
            server._allowed_host(
                "example.com:8000",
                bind_host="192.168.1.25",
                server_port=8000,
                lan_mode=True,
            )
        )

    def test_cli_accepts_root_and_optional_port(self) -> None:
        fake_server = mock.Mock()
        fake_server.serve_forever.side_effect = KeyboardInterrupt
        output = io.StringIO()
        with mock.patch(
            "local_editor_server.create_server", return_value=fake_server
        ) as create_server, redirect_stdout(output):
            result = server.main(
                ["--root", str(self.root), "--port", "8765"]
            )

        self.assertEqual(result, 0)
        create_server.assert_called_once_with(self.root.resolve(), 8765)
        fake_server.server_close.assert_called_once_with()
        self.assertIn("http://127.0.0.1:8765/2026_08_02/", output.getvalue())

    def test_lan_startup_prints_clickable_catalog_link_and_qr_code(self) -> None:
        fake_server = mock.Mock()
        fake_server.serve_forever.side_effect = KeyboardInterrupt
        output = io.StringIO()
        catalog_url = "http://192.168.1.25:8765/catalogo.html"
        qr_output = "QR CODE\n"
        with (
            mock.patch(
                "local_editor_server._lan_ipv4_network",
                return_value=("192.168.1.25", ipaddress.ip_network("192.168.1.0/24")),
            ),
            mock.patch(
                "local_editor_server.LanAuthenticator.load_or_create",
                return_value=mock.Mock(),
            ),
            mock.patch("local_editor_server.create_server", return_value=fake_server),
            mock.patch(
                "local_editor_server.subprocess.run",
                return_value=mock.Mock(stdout=qr_output),
            ) as run,
            redirect_stdout(output),
        ):
            result = server.main(
                [
                    "--root",
                    str(self.root),
                    "--port",
                    "8765",
                    "--lan",
                    "--auth-file",
                    str(self.root.parent / "server-auth.json"),
                ]
            )

        self.assertEqual(result, 0)
        self.assertIn(catalog_url, output.getvalue())
        self.assertIn(qr_output, output.getvalue())
        terminal_output = mock.Mock()
        terminal_output.isatty.return_value = True
        with mock.patch("local_editor_server.sys.stdout", terminal_output):
            self.assertEqual(
                server._terminal_link(catalog_url),
                f"\x1b]8;;{catalog_url}\x1b\\{catalog_url}\x1b]8;;\x1b\\",
            )
        run.assert_called_once_with(
            ["qrencode", "-t", "ANSIUTF8", catalog_url],
            capture_output=True,
            check=True,
            text=True,
            timeout=5,
        )
        fake_server.server_close.assert_called_once_with()

    def test_missing_qrencode_reports_install_instructions(self) -> None:
        error_output = io.StringIO()
        with (
            mock.patch(
                "local_editor_server.subprocess.run",
                side_effect=FileNotFoundError("qrencode"),
            ),
            redirect_stderr(error_output),
        ):
            server._print_terminal_qr("http://192.168.1.25:8000/catalogo.html")

        self.assertIn("pkg install qrencode", error_output.getvalue())


class LanNetworkDetectionTests(unittest.TestCase):
    def _detect_network(
        self, route_address: str | None, interfaces: str
    ) -> tuple[str, ipaddress.IPv4Network]:
        route_probe = mock.MagicMock()
        if route_address is None:
            route_probe.connect.side_effect = OSError("Network is unreachable")
        else:
            route_probe.getsockname.return_value = (route_address, 0)
        route_probe.__enter__.return_value = route_probe
        with (
            mock.patch("local_editor_server.socket.socket", return_value=route_probe),
            mock.patch(
                "local_editor_server.subprocess.run",
                return_value=mock.Mock(stdout=interfaces),
            ),
            mock.patch("local_editor_server.sys.getandroidapilevel", create=True),
        ):
            return server._lan_ipv4_network()

    def test_android_hotspot_uses_wifi_address_when_internet_route_is_cellular(self) -> None:
        address, network = self._detect_network(
            "10.123.45.6",
            "2: rmnet_data0 inet 10.123.45.6/24 scope global rmnet_data0\n"
            "3: wlan0 inet 192.168.43.1/24 scope global wlan0\n",
        )

        self.assertEqual(address, "192.168.43.1")
        self.assertEqual(network, ipaddress.ip_network("192.168.43.0/24"))

    def test_android_hotspot_works_without_an_internet_route(self) -> None:
        address, network = self._detect_network(
            None,
            "3: wlan0 inet 192.168.43.1/24 scope global wlan0\n",
        )

        self.assertEqual(address, "192.168.43.1")
        self.assertEqual(network, ipaddress.ip_network("192.168.43.0/24"))

    def test_android_prefers_wifi_interface_selected_by_route(self) -> None:
        address, network = self._detect_network(
            "172.20.10.2",
            "2: rmnet_data0 inet 10.123.45.6/24 scope global rmnet_data0\n"
            "3: wlan0 inet 172.20.10.2/28 scope global wlan0\n",
        )

        self.assertEqual(address, "172.20.10.2")
        self.assertEqual(network, ipaddress.ip_network("172.20.10.0/28"))

    def test_android_prefers_hotspot_interface_when_available(self) -> None:
        address, network = self._detect_network(
            "172.20.10.2",
            "3: wlan0 inet 172.20.10.2/28 scope global wlan0\n"
            "4: ap0 inet 192.168.43.1/24 scope global ap0\n",
        )

        self.assertEqual(address, "192.168.43.1")
        self.assertEqual(network, ipaddress.ip_network("192.168.43.0/24"))

    def test_android_rejects_cellular_route_without_wifi_or_hotspot(self) -> None:
        with self.assertRaisesRegex(OSError, "Ative o Wi-Fi ou o ponto de acesso"):
            self._detect_network(
                "10.123.45.6",
                "2: rmnet_data0 inet 10.123.45.6/24 scope global rmnet_data0\n",
            )


class LanAuthenticationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.root = Path(self.temporary_directory.name)
        self.page_path = self.root / "song.html"
        self.page_path.write_text("<html><pre>Original</pre></html>", encoding="utf-8")
        self.password = "senha-administrativa-de-teste"
        salt = b"0123456789abcdef"
        password_hash = hashlib.pbkdf2_hmac(
            "sha256", self.password.encode("utf-8"), salt, server.AUTH_ITERATIONS
        )
        self.authenticator = server.LanAuthenticator(salt, password_hash)
        handler = server.make_handler(
            self.root,
            bind_host="127.0.0.1",
            allowed_network=ipaddress.ip_network("127.0.0.0/8"),
            authenticator=self.authenticator,
        )
        self.http_server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.http_server.daemon_threads = True
        self.thread = threading.Thread(target=self.http_server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._stop_server)
        self.base_url = f"http://127.0.0.1:{self.http_server.server_port}"

    def _stop_server(self) -> None:
        self.http_server.shutdown()
        self.http_server.server_close()
        self.thread.join(timeout=2)

    def request(self, path: str, payload: dict[str, object] | None = None, **headers):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        request_headers = dict(headers)
        if data is not None:
            request_headers["Content-Type"] = "application/json"
        request = Request(
            self.base_url + path,
            data=data,
            headers=request_headers,
            method="GET" if data is None else "POST",
        )
        try:
            with urlopen(request, timeout=2) as response:
                self.last_response_headers = response.headers
                return response.status, self._decode_response(response.read())
        except HTTPError as response:
            with response:
                self.last_response_headers = response.headers
                return response.code, self._decode_response(response.read())

    @staticmethod
    def _decode_response(body: bytes):
        text = body.decode("utf-8")
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            return text

    def test_authentication_file_stores_only_private_hash(self) -> None:
        auth_path = self.root / "private" / "server-auth.json"
        with mock.patch(
            "local_editor_server.getpass.getpass",
            side_effect=[self.password, self.password],
        ):
            authenticator = server.LanAuthenticator.load_or_create(auth_path)

        self.assertTrue(authenticator.verify(self.password))
        self.assertFalse(authenticator.verify("senha errada"))
        self.assertNotIn(self.password, auth_path.read_text(encoding="utf-8"))
        self.assertEqual(auth_path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(auth_path.parent.stat().st_mode & 0o777, 0o700)

    def test_lan_read_is_open_but_writes_require_password_and_same_origin(self) -> None:
        status, health = self.request(server.HEALTH_ENDPOINT)
        self.assertEqual(status, 200)
        self.assertEqual(health, {"ok": True, "mode": "lan", "adminAuth": True})

        document = self.page_path.read_text(encoding="utf-8")
        body = {
            "path": "song.html",
            "preText": "Alterado",
            "expectedRevision": hashlib.sha256(document.encode("utf-8")).hexdigest(),
        }
        status, result = self.request(server.SAVE_ENDPOINT, body)
        self.assertEqual(status, 401)
        self.assertEqual(result["error"]["code"], "authentication_required")
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), document)

        status, result = self.request(
            server.SAVE_ENDPOINT,
            body,
            **{
                "X-Editor-Password": base64.b64encode(self.password.encode("utf-8")).decode("ascii"),
                "Origin": "http://example.com",
            },
        )
        self.assertEqual(status, 403)
        self.assertEqual(result["error"]["code"], "origin_forbidden")
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), document)

        status, result = self.request(
            server.SAVE_ENDPOINT,
            body,
            **{
                "X-Editor-Password": base64.b64encode(self.password.encode("utf-8")).decode("ascii"),
                "Origin": self.base_url,
            },
        )
        self.assertEqual(status, 200)
        self.assertTrue(result["ok"])
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), "<html><pre>Alterado</pre></html>")

    def test_lan_admin_session_authenticates_edits_and_logout_revokes_access(self) -> None:
        status, session = self.request(server.ADMIN_SESSION_ENDPOINT)
        self.assertEqual((status, session["authorized"]), (200, False))

        original = self.page_path.read_text(encoding="utf-8")
        status, result = self.request(
            server.DOCUMENT_ENDPOINT + "?path=song.html"
        )
        self.assertEqual(status, 200)
        self.assertEqual(result["preText"], "Original")

        status, result = self.request(
            server.ADMIN_LOGIN_ENDPOINT,
            {"password": "senha incorreta"},
            Origin=self.base_url,
        )
        self.assertEqual(status, 401)
        self.assertNotIn("senha incorreta", json.dumps(result))

        status, result = self.request(
            server.ADMIN_LOGIN_ENDPOINT,
            {"password": self.password},
            Origin=self.base_url,
        )
        self.assertEqual(status, 200)
        self.assertTrue(result["ok"])
        cookie = self.last_response_headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        cookie = cookie.split(";", 1)[0]

        status, session = self.request(
            server.ADMIN_SESSION_ENDPOINT, Cookie=cookie
        )
        self.assertEqual((status, session["authorized"]), (200, True))

        body = {
            "path": "song.html",
            "preText": "Alterado pela sessão",
            "expectedRevision": hashlib.sha256(original.encode("utf-8")).hexdigest(),
        }
        status, result = self.request(
            server.SAVE_ENDPOINT,
            body,
            Cookie=cookie,
            Origin=self.base_url,
        )
        self.assertEqual(status, 200)
        self.assertTrue(result["ok"])

        status, result = self.request(
            server.ADMIN_LOGOUT_ENDPOINT,
            {},
            Cookie=cookie,
            Origin=self.base_url,
        )
        self.assertEqual(status, 200)
        self.assertIn("Max-Age=0", self.last_response_headers["Set-Cookie"])
        status, session = self.request(
            server.ADMIN_SESSION_ENDPOINT, Cookie=cookie
        )
        self.assertEqual((status, session["authorized"]), (200, False))

        updated = self.page_path.read_text(encoding="utf-8")
        status, result = self.request(
            server.SAVE_ENDPOINT,
            body,
            Cookie=cookie,
            Origin=self.base_url,
        )
        self.assertEqual(status, 401)
        self.assertEqual(self.page_path.read_text(encoding="utf-8"), updated)

    def test_admin_session_expires_after_inactivity(self) -> None:
        now = [100.0]
        sessions = server.LanAdminSessions()
        with mock.patch("local_editor_server.time.monotonic", side_effect=lambda: now[0]):
            token = sessions.create()
            now[0] += server.ADMIN_SESSION_TIMEOUT - 1
            self.assertTrue(sessions.is_valid(token, touch=True))
            now[0] += server.ADMIN_SESSION_TIMEOUT - 1
            self.assertTrue(sessions.is_valid(token))
            now[0] += 1
            self.assertFalse(sessions.is_valid(token))

    def test_lan_rejects_untrusted_host_and_private_static_files(self) -> None:
        status, result = self.request(server.HEALTH_ENDPOINT, Host="example.com:8000")
        self.assertEqual(status, 403)
        self.assertEqual(result["error"]["code"], "host_forbidden")

        hidden_directory = self.root / ".git"
        hidden_directory.mkdir()
        (hidden_directory / "config").write_text("dados privados", encoding="utf-8")
        status, _ = self.request("/")
        self.assertEqual(status, 403)
        status, _ = self.request("/.git/config")
        self.assertEqual(status, 404)
        status, _ = self.request("/song.html")
        self.assertEqual(status, 200)


if __name__ == "__main__":
    unittest.main()
