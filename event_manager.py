"""Operações de gerenciamento disponíveis somente no servidor local."""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import tempfile
import unicodedata
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit


HIDDEN_FOLDERS = {"_referencia_evento", "_lixeira"}
WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
INVALID_FILENAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class ManagerError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class _MetadataParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.title = ""
        self.artist = ""
        self.heading = ""
        self.subtitle = ""
        self.youtube = ""
        self._in_event_header = False
        self._capture = ""
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        classes = set((attributes.get("class") or "").split())
        if tag == "header" and "top" in classes: self._in_event_header = True
        if tag == "iframe" and "sticky-top" in classes:
            self.youtube = _youtube_watch_url(attributes.get("src") or "") or ""
        kind = ""
        if "holyrics-title" in classes: kind = "song-title"
        elif "holyrics-artist" in classes: kind = "artist"
        elif tag == "h1" and not self.heading: kind = "heading"
        elif tag == "p" and self._in_event_header and not self.subtitle: kind = "subtitle"
        elif tag == "title" and not self.title: kind = "title"
        if kind:
            self._capture, self._parts = kind, []

    def handle_data(self, data: str) -> None:
        if self._capture: self._parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "header": self._in_event_header = False
        expected = {"song-title": "span", "artist": "span", "heading": "h1", "subtitle": "p", "title": "title"}.get(self._capture)
        if tag != expected: return
        value = " ".join("".join(self._parts).split())
        if self._capture == "artist": self.artist = value
        elif self._capture == "heading": self.heading = value
        elif self._capture == "subtitle": self.subtitle = value
        else: self.title = value
        self._capture, self._parts = "", []


def _read_page_metadata(path: Path) -> _MetadataParser:
    parser = _MetadataParser()
    try: parser.feed(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError): pass
    return parser


class _SongContentParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.pre_count = 0
        self.closed_pre_count = 0
        self.in_pre = False
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        del attrs
        if tag == "pre":
            self.pre_count += 1
            self.in_pre = self.pre_count == 1
        elif tag == "br" and self.in_pre:
            self.parts.append("\n")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        del attrs
        if tag == "br" and self.in_pre:
            self.parts.append("\n")
        elif tag == "pre":
            self.pre_count += 1

    def handle_endtag(self, tag: str) -> None:
        if tag == "pre" and self.in_pre:
            self.closed_pre_count += 1
            self.in_pre = False

    def handle_data(self, data: str) -> None:
        if self.in_pre:
            self.parts.append(data)


def _imported_song_document(root: Path, source: str, title: str, artist: str) -> str:
    parser = _SongContentParser()
    try:
        parser.feed(source)
        parser.close()
    except (AssertionError, ValueError) as exc:
        raise ManagerError(422, "invalid_song_content", "Não foi possível ler o conteúdo da cifra.") from exc
    if parser.pre_count != 1 or parser.closed_pre_count != 1 or parser.in_pre:
        raise ManagerError(422, "invalid_song_content", "A página precisa conter exatamente um bloco <pre> completo.")
    content = "".join(parser.parts)
    if not content.strip():
        raise ManagerError(422, "invalid_song_content", "O bloco <pre> da página está vazio.")

    try:
        document = (root / "_referencia_evento" / "cifra.html.template").read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise ManagerError(500, "song_template_unavailable", "Não foi possível carregar o modelo de cifra.") from exc
    document = document.replace("{{SONG_TITLE}}", html.escape(title)).replace("{{SONG_ARTIST}}", html.escape(artist))
    pre_pattern = re.compile(r"(<pre\b[^>]*>).*?(</pre>)", re.I | re.S)
    if len(pre_pattern.findall(document)) != 1:
        raise ManagerError(500, "invalid_song_template", "O modelo de cifra precisa conter exatamente um bloco <pre>.")
    return pre_pattern.sub(
        lambda match: match.group(1) + html.escape(content, quote=False) + match.group(2),
        document,
        count=1,
    )


def _youtube_video_id(value: str) -> str | None:
    if not value: return None
    try: parsed = urlsplit(value.strip())
    except ValueError: return None
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host not in {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be"}: return None
    parts = [part for part in parsed.path.split("/") if part]
    candidate = ""
    if host.endswith("youtu.be") and parts: candidate = parts[0]
    elif parsed.path == "/watch": candidate = parse_qs(parsed.query).get("v", [""])[0]
    elif len(parts) >= 2 and parts[0] in {"embed", "shorts", "live"}: candidate = parts[1]
    return candidate if re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate) else None


def _youtube_embed_url(value: object) -> str:
    if value in {None, ""}: return ""
    if not isinstance(value, str): raise ManagerError(400, "invalid_request", "O link do YouTube deve ser um texto.")
    video_id = _youtube_video_id(value)
    if not video_id: raise ManagerError(422, "invalid_youtube", "Informe um link válido do YouTube.")
    return f"https://www.youtube.com/embed/{video_id}"


def _youtube_watch_url(value: str) -> str | None:
    video_id = _youtube_video_id(value)
    return f"https://www.youtube.com/watch?v={video_id}" if video_id else None


def _youtube_iframe(embed_url: str, label: str) -> str:
    return (
        f'<iframe class="sticky-top" src="{html.escape(embed_url, quote=True)}" title="{html.escape(label, quote=True)}" '
        'frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" '
        'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>\n'
    )


def _safe_folder(root: Path, folder: object) -> Path:
    if not isinstance(folder, str) or not folder or "/" in folder or "\\" in folder or folder in HIDDEN_FOLDERS:
        raise ManagerError(403, "path_forbidden", "A pasta informada não é permitida.")
    target = root / folder
    try:
        resolved = target.resolve(strict=True)
        resolved.relative_to(root)
    except FileNotFoundError as exc: raise ManagerError(404, "event_not_found", "O evento não foi encontrado.") from exc
    except (OSError, ValueError, RuntimeError) as exc: raise ManagerError(403, "path_forbidden", "A pasta informada não é permitida.") from exc
    if not resolved.is_dir() or not (resolved / "index.html").is_file():
        raise ManagerError(404, "event_not_found", "O evento não foi encontrado.")
    return resolved


def _safe_text(value: object, field: str, maximum: int) -> str:
    if not isinstance(value, str): raise ManagerError(400, "invalid_request", f"O campo {field} é obrigatório.")
    value = " ".join(value.strip().split())
    if not value or len(value) > maximum: raise ManagerError(422, "invalid_name", f"{field.capitalize()} deve ter entre 1 e {maximum} caracteres.")
    if INVALID_FILENAME.search(value) or value.endswith((".", " ")) or value.upper() in WINDOWS_RESERVED:
        raise ManagerError(422, "invalid_name", f"{field.capitalize()} contém caracteres incompatíveis.")
    return value


def slugify(value: str) -> str:
    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", plain)).strip("-")


def _atomic_text(path: Path, content: str) -> None:
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as stream:
            stream.write(content); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        try: os.unlink(temporary)
        except FileNotFoundError: pass


def update_catalog(root: Path) -> None:
    from gerar_catalogo import build_catalog
    content = json.dumps(build_catalog(root), ensure_ascii=False, indent=2) + "\n"
    _atomic_text(root / "catalogo.json", content)


def _folder_type(directory: Path) -> str:
    from gerar_catalogo import read_folder_type
    try:
        return read_folder_type(directory)
    except ValueError as exc:
        raise ManagerError(500, "invalid_folder_type", str(exc)) from exc


def _validated_folder_type(value: object) -> str:
    if not isinstance(value, str) or value not in {"songs", "general"}:
        raise ManagerError(422, "invalid_folder_type", "Escolha um tipo de pasta válido.")
    return value


def _set_folder_type(directory: Path, folder_type: str) -> None:
    metadata = directory / ".folder.json"
    if folder_type == "songs":
        metadata.unlink(missing_ok=True)
    else:
        _atomic_text(metadata, json.dumps({"type": folder_type}, ensure_ascii=False, indent=2) + "\n")


def list_events(root: Path) -> list[dict[str, object]]:
    events: list[dict[str, object]] = []
    for index in root.glob("*/index.html"):
        if index.parent.name in HIDDEN_FOLDERS: continue
        folder_type = _folder_type(index.parent)
        event_metadata = _read_page_metadata(index)
        heading = event_metadata.heading or event_metadata.title
        source = index.read_text(encoding="utf-8")
        songs = []
        pages = index.parent.glob("*.html") if folder_type == "songs" else ()
        for page in sorted(pages, key=lambda p: p.name.casefold()):
            if page.name == "index.html": continue
            metadata = _read_page_metadata(page)
            title, artist = metadata.title or page.stem, metadata.artist
            encoded = quote(page.name)
            frets = sorted({int(n) for n in re.findall(re.escape(encoded) + r"\?tr=-(\d+)", source) if 1 <= int(n) <= 11})
            songs.append({"title": title, "artist": artist, "youtube": metadata.youtube, "path": f"{index.parent.name}/{page.name}", "filename": page.name, "capos": frets})
        events.append({"name": index.parent.name, "title": heading or index.parent.name, "subtitle": event_metadata.subtitle, "path": f"{index.parent.name}/index.html", "type": folder_type, "songs": songs})
    return sorted(events, key=lambda item: str(item["name"]).casefold(), reverse=True)


def create_event(root: Path, payload: dict[str, object]) -> dict[str, object]:
    folder_type = _validated_folder_type(payload.get("type", "songs"))
    mode = payload.get("mode")
    if mode == "name":
        title = _safe_text(payload.get("name"), "nome", 30); folder = slugify(title)
        if not folder: raise ManagerError(422, "invalid_name", "O nome não forma uma pasta válida.")
        subtitle = title
    elif mode == "date":
        raw = payload.get("date")
        if not isinstance(raw, str): raise ManagerError(400, "invalid_request", "A data é obrigatória.")
        try: date = datetime.strptime(raw, "%Y-%m-%d")
        except ValueError as exc: raise ManagerError(422, "invalid_date", "Informe uma data válida.") from exc
        folder, subtitle, title = date.strftime("%Y_%m_%d"), date.strftime("%d/%m/%Y"), "Evento"
    else: raise ManagerError(400, "invalid_request", "O modo deve ser name ou date.")
    target, reference = root / folder, root / "_referencia_evento"
    if target.exists(): raise ManagerError(409, "event_exists", "Já existe um evento com essa pasta.")
    if not reference.is_dir(): raise ManagerError(500, "reference_missing", "A pasta de referência não foi encontrada.")
    temporary = Path(tempfile.mkdtemp(prefix=".novo-evento-", dir=root))
    try:
        for name in ("index.html",):
            source = (reference / name).read_text(encoding="utf-8").replace("{{EVENT_TITLE}}", html.escape(title)).replace("{{EVENT_SUBTITLE}}", html.escape(subtitle))
            (temporary / name).write_text(source, encoding="utf-8")
        os.replace(temporary, target)
        try:
            _set_folder_type(target, folder_type)
            update_catalog(root)
        except Exception:
            shutil.rmtree(target); raise
    except ManagerError: raise
    except Exception as exc:
        shutil.rmtree(temporary, ignore_errors=True)
        raise ManagerError(500, "create_failed", "Não foi possível criar o evento.") from exc
    return {"name": folder, "path": f"{folder}/index.html"}


def _song_target(root: Path, folder: object, filename: object) -> tuple[Path, Path]:
    event = _safe_folder(root, folder)
    if not isinstance(filename, str) or Path(filename).name != filename or not filename.lower().endswith(".html") or filename == "index.html":
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.")
    song = event / filename
    try: resolved = song.resolve(strict=True); resolved.relative_to(event)
    except FileNotFoundError as exc: raise ManagerError(404, "song_not_found", "A cifra não foi encontrada.") from exc
    except (OSError, ValueError) as exc: raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.") from exc
    return event, resolved


def _managed_link(filename: str, label: str) -> str:
    return f'\n<div class="managed-song-row" data-song="{html.escape(filename, quote=True)}"><a href="{quote(filename)}">{html.escape(label)}</a></div>\n'


def create_song(root: Path, payload: dict[str, object]) -> dict[str, object]:
    event = _safe_folder(root, payload.get("folder"))
    title = _safe_text(payload.get("title"), "título", 100); artist = _safe_text(payload.get("artist"), "artista", 100)
    youtube = _youtube_embed_url(payload.get("youtube"))
    filename = f"{title} - {artist}.html"; target = event / filename
    if target.exists(): raise ManagerError(409, "song_exists", "Essa cifra já existe no evento.")
    template = root / "_referencia_evento" / "cifra.html.template"
    try:
        song_source = template.read_text(encoding="utf-8").replace("{{SONG_TITLE}}", html.escape(title)).replace("{{SONG_ARTIST}}", html.escape(artist))
        if youtube:
            song_source = song_source.replace("<pre>", _youtube_iframe(youtube, f"{title} — {artist}") + "<pre>", 1)
        index = event / "index.html"; original_index = index.read_text(encoding="utf-8"); old_index = original_index
        marker = "<!-- MANAGED_SONGS -->"
        if marker not in old_index:
            closing = old_index.lower().rfind("</body>")
            if closing < 0:
                raise ManagerError(422, "invalid_index", "O índice não possui uma área segura para novas cifras.")
            managed_area = '\n<div id="managed-songs">' + marker + '</div>\n'
            old_index = old_index[:closing] + managed_area + old_index[closing:]
        new_index = old_index.replace(marker, _managed_link(filename, f"{title} — {artist}") + marker, 1)
        target.write_text(song_source, encoding="utf-8")
        try:
            _atomic_text(index, new_index); update_catalog(root)
        except Exception:
            target.unlink(missing_ok=True); _atomic_text(index, original_index); raise
    except ManagerError: raise
    except Exception as exc: raise ManagerError(500, "create_failed", "Não foi possível criar a cifra.") from exc
    return {"path": f"{event.name}/{filename}", "filename": filename}


def import_song(root: Path, payload: dict[str, object]) -> dict[str, object]:
    event = _safe_folder(root, payload.get("folder"))
    if _folder_type(event) != "songs":
        raise ManagerError(422, "invalid_folder_type", "Arquivos de cifras só podem ser importados para uma pasta de cifras.")

    source_value = payload.get("source")
    if not isinstance(source_value, str) or "\\" in source_value:
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.")
    parts = source_value.split("/")
    if len(parts) != 2 or not parts[0] or not parts[1] or parts[1] == "index.html" or not parts[1].lower().endswith(".html"):
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.")

    source_folder = _safe_folder(root, parts[0])
    if _folder_type(source_folder) != "songs":
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.")
    source = root / parts[0] / parts[1]
    try:
        resolved_source = source.resolve(strict=True)
        resolved_source.relative_to(root.resolve(strict=True))
    except FileNotFoundError as exc:
        raise ManagerError(404, "song_not_found", "A cifra não foi encontrada.") from exc
    except (OSError, ValueError, RuntimeError) as exc:
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.") from exc
    if resolved_source.parent != source_folder.resolve():
        raise ManagerError(403, "path_forbidden", "A cifra informada não é permitida.")

    try:
        catalog = json.loads((root / "catalogo.json").read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ManagerError(500, "catalog_unavailable", "Não foi possível validar a cifra no catálogo.") from exc
    if not isinstance(catalog, dict) or not isinstance(catalog.get("folders"), list):
        raise ManagerError(500, "catalog_unavailable", "Não foi possível validar a cifra no catálogo.")
    is_catalog_song = any(
        isinstance(folder, dict)
        and isinstance(folder.get("songs"), list)
        and any(isinstance(song, dict) and song.get("path") == source_value for song in folder["songs"])
        for folder in catalog["folders"]
    )
    if not is_catalog_song:
        raise ManagerError(404, "song_not_found", "A cifra não foi encontrada no catálogo.")

    filename = resolved_source.name
    target = event / filename
    if target.exists():
        raise ManagerError(409, "song_exists", "Essa cifra já existe no evento.")

    metadata = _read_page_metadata(resolved_source)
    title = metadata.title or resolved_source.stem
    label = f"{title} — {metadata.artist}" if metadata.artist else title
    try:
        source_document = resolved_source.read_text(encoding="utf-8")
    except UnicodeError as exc:
        raise ManagerError(422, "invalid_song_content", "A página da cifra não está em um formato de texto válido.") from exc
    except OSError as exc:
        raise ManagerError(500, "song_read_failed", "Não foi possível ler a cifra selecionada.") from exc
    imported_document = _imported_song_document(root, source_document, title, metadata.artist)
    index = event / "index.html"
    original_index = index.read_text(encoding="utf-8")
    marker = "<!-- MANAGED_SONGS -->"
    index_source = original_index
    if marker not in index_source:
        closing = index_source.lower().rfind("</body>")
        if closing < 0:
            raise ManagerError(422, "invalid_index", "O índice não possui uma área segura para novas cifras.")
        index_source = index_source[:closing] + '\n<div id="managed-songs">' + marker + '</div>\n' + index_source[closing:]
    new_index = index_source.replace(marker, _managed_link(filename, label) + marker, 1)

    fd, temporary = tempfile.mkstemp(prefix=".import-song-", suffix=".tmp", dir=event)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as stream:
            stream.write(imported_document)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
        try:
            _atomic_text(index, new_index)
            update_catalog(root)
        except Exception:
            target.unlink(missing_ok=True)
            _atomic_text(index, original_index)
            raise
    except ManagerError:
        raise
    except Exception as exc:
        target.unlink(missing_ok=True)
        raise ManagerError(500, "import_failed", "Não foi possível importar a cifra.") from exc
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass
    return {"path": f"{event.name}/{filename}", "filename": filename}


def _replace_element_text(source: str, tag: str, class_name: str | None, value: str, *, count: int = 1) -> str:
    class_part = rf'(?=[^>]*\bclass=["\'][^"\']*\b{re.escape(class_name)}\b)' if class_name else ""
    pattern = re.compile(rf'(<{tag}\b{class_part}[^>]*>).*?(</{tag}>)', re.I | re.S)
    updated, changed = pattern.subn(lambda match: match.group(1) + html.escape(value) + match.group(2), source, count=count)
    if not changed: raise ManagerError(422, "invalid_html", f"Não foi possível localizar {tag} no arquivo.")
    return updated


def _updated_song_source(source: str, title: str, artist: str, youtube: str) -> str:
    label = f"{title} — {artist}"
    source = _replace_element_text(source, "title", None, label)
    source = _replace_element_text(source, "span", "holyrics-title", title)
    source = _replace_element_text(source, "span", "holyrics-artist", artist)
    pre_pattern = re.compile(r'(<pre\b[^>]*>)([^\r\n<]*)(\r?\n)', re.I)
    source, changed = pre_pattern.subn(lambda match: match.group(1) + html.escape(label) + match.group(3), source, count=1)
    if not changed: raise ManagerError(422, "invalid_html", "A cifra não possui uma linha de título editável.")
    iframe_pattern = re.compile(r'<iframe\b(?=[^>]*\bclass=["\'][^"\']*\bsticky-top\b)[^>]*>\s*</iframe>\s*', re.I | re.S)
    source = iframe_pattern.sub("", source)
    if youtube:
        marker = re.search(r'<pre\b', source, re.I)
        if not marker: raise ManagerError(422, "invalid_html", "A cifra não possui o conteúdo esperado.")
        source = source[:marker.start()] + _youtube_iframe(youtube, label) + source[marker.start():]
    return source


def update_song(root: Path, payload: dict[str, object]) -> dict[str, object]:
    event, song = _song_target(root, payload.get("folder"), payload.get("filename"))
    title = _safe_text(payload.get("title"), "título", 100); artist = _safe_text(payload.get("artist"), "artista", 100)
    youtube = _youtube_embed_url(payload.get("youtube")); filename = f"{title} - {artist}.html"; target = event / filename
    if target != song and target.exists(): raise ManagerError(409, "song_exists", "Já existe uma cifra com esse título e artista.")
    index = event / "index.html"; old_song = song.read_text(encoding="utf-8"); old_index = index.read_text(encoding="utf-8")
    new_song = _updated_song_source(old_song, title, artist, youtube)
    old_encoded, new_encoded = quote(song.name), quote(filename)
    new_index = old_index.replace(old_encoded, new_encoded)
    new_index = new_index.replace(html.escape(song.name, quote=True), html.escape(filename, quote=True)).replace(song.name, filename)
    anchor_pattern = re.compile(r'(<a\b(?=[^>]*href=["\']' + re.escape(new_encoded) + r'["\'])[^>]*>).*?(</a>)', re.I | re.S)
    new_index, changed = anchor_pattern.subn(lambda match: match.group(1) + html.escape(f"{title} — {artist}") + match.group(2), new_index, count=1)
    if not changed: raise ManagerError(422, "song_link_missing", "A música não possui link no índice.")
    renamed = target != song
    try:
        _atomic_text(song, new_song); _atomic_text(index, new_index)
        if renamed: os.replace(song, target)
        update_catalog(root)
    except Exception as exc:
        try:
            if renamed and target.exists(): os.replace(target, song)
            _atomic_text(song, old_song); _atomic_text(index, old_index); update_catalog(root)
        except Exception: pass
        if isinstance(exc, ManagerError): raise
        raise ManagerError(500, "update_failed", "Não foi possível atualizar a cifra.") from exc
    return {"path": f"{event.name}/{filename}", "filename": filename}


def update_event(root: Path, payload: dict[str, object]) -> dict[str, object]:
    event = _safe_folder(root, payload.get("folder")); title = _safe_text(payload.get("title"), "título", 100)
    subtitle = _safe_text(payload.get("subtitle"), "subtítulo", 100); new_folder = _safe_text(payload.get("newFolder"), "pasta", 100)
    folder_type = _validated_folder_type(payload["type"]) if "type" in payload else _folder_type(event)
    original_type = _folder_type(event)
    if not re.fullmatch(r"[a-z0-9]+(?:[a-z0-9_-]*[a-z0-9])?", new_folder) or new_folder in HIDDEN_FOLDERS:
        raise ManagerError(422, "invalid_name", "A pasta deve usar apenas letras minúsculas, números, hífens e underlines.")
    target = root / new_folder
    if target != event and target.exists(): raise ManagerError(409, "event_exists", "Já existe um evento com essa pasta.")
    index = event / "index.html"; original = index.read_text(encoding="utf-8")
    updated = _replace_element_text(original, "title", None, f"{title} — {subtitle}")
    updated = _replace_element_text(updated, "h1", None, title)
    header_pattern = re.compile(r'(<header\b[^>]*\bclass=["\'][^"\']*\btop\b[^>]*>.*?<p\b[^>]*>).*?(</p>)', re.I | re.S)
    updated, changed = header_pattern.subn(lambda match: match.group(1) + html.escape(subtitle) + match.group(2), updated, count=1)
    if not changed: raise ManagerError(422, "invalid_html", "O evento não possui subtítulo editável.")
    renamed = target != event
    try:
        _atomic_text(index, updated)
        if renamed: os.replace(event, target)
        _set_folder_type(target, folder_type)
        update_catalog(root)
    except Exception as exc:
        try:
            if renamed and target.exists(): os.replace(target, event)
            _set_folder_type(event, original_type)
            _atomic_text(event / "index.html", original); update_catalog(root)
        except Exception: pass
        if isinstance(exc, ManagerError): raise
        raise ManagerError(500, "update_failed", "Não foi possível atualizar o evento.") from exc
    return {"name": new_folder, "path": f"{new_folder}/index.html"}


def _first_song_anchor(source: str, filename: str) -> re.Match[str] | None:
    encoded, raw = re.escape(quote(filename)), re.escape(filename)
    return re.search(r'<a\b[^>]*href=["\'](?:' + encoded + '|' + raw + r')["\'][^>]*>.*?</a>', source, re.I | re.S)


def add_capo(root: Path, payload: dict[str, object]) -> dict[str, object]:
    event, song = _song_target(root, payload.get("folder"), payload.get("filename"))
    fret = payload.get("fret")
    if not isinstance(fret, int) or isinstance(fret, bool) or not 1 <= fret <= 11: raise ManagerError(422, "invalid_fret", "A casa deve estar entre 1 e 11.")
    index = event / "index.html"; source = index.read_text(encoding="utf-8"); encoded = quote(song.name)
    if re.search(re.escape(encoded) + rf"\?tr=-{fret}(?:[\"'])", source): raise ManagerError(409, "capo_exists", "Esse link de capotraste já existe.")
    match = _first_song_anchor(source, song.name)
    if not match: raise ManagerError(422, "song_link_missing", "A música não possui link no índice.")
    capo = f'<a class="capo-btn" data-capo-song="{html.escape(song.name, quote=True)}" data-capo-fret="{fret}" href="{encoded}?tr=-{fret}">Capo na {fret}ª</a>'
    replacement = match.group(0) + capo
    _atomic_text(index, source[:match.start()] + replacement + source[match.end():])
    return {"fret": fret, "href": f"{encoded}?tr=-{fret}"}


def delete_capo(root: Path, payload: dict[str, object]) -> None:
    event, song = _song_target(root, payload.get("folder"), payload.get("filename")); fret = payload.get("fret")
    if not isinstance(fret, int) or not 1 <= fret <= 11: raise ManagerError(422, "invalid_fret", "A casa deve estar entre 1 e 11.")
    index = event / "index.html"; source = index.read_text(encoding="utf-8")
    encoded = re.escape(quote(song.name))
    pattern = re.compile(
        r'<a\b(?=[^>]*(?:data-capo-fret=["\']' + str(fret) + r'["\']|href=["\']' + encoded
        + r'\?tr=-' + str(fret) + r'["\']))[^>]*>.*?</a>', re.I | re.S
    )
    updated, count = pattern.subn("", source, count=1)
    if not count: raise ManagerError(404, "capo_not_found", "O link de capotraste não foi encontrado.")
    _atomic_text(index, updated)


def _trash_destination(root: Path, relative: Path) -> Path:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    target = root / "_lixeira" / stamp / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def delete_song(root: Path, payload: dict[str, object]) -> None:
    event, song = _song_target(root, payload.get("folder"), payload.get("filename")); index = event / "index.html"
    source = index.read_text(encoding="utf-8"); encoded, raw = re.escape(quote(song.name)), re.escape(song.name)
    pattern = re.compile(r'<a\b[^>]*href=["\'](?:' + encoded + '|' + raw + r')(?:\?tr=-\d+)?["\'][^>]*>.*?</a>', re.I | re.S)
    updated = pattern.sub("", source)
    updated = re.sub(r'<div class="managed-song-row"[^>]*>\s*</div>', "", updated)
    destination = _trash_destination(root, Path(event.name) / song.name)
    shutil.move(str(song), destination)
    try: _atomic_text(index, updated); update_catalog(root)
    except Exception:
        shutil.move(str(destination), song); _atomic_text(index, source); raise ManagerError(500, "delete_failed", "Não foi possível excluir a cifra.")


def delete_event(root: Path, payload: dict[str, object]) -> None:
    event = _safe_folder(root, payload.get("folder")); destination = _trash_destination(root, Path(event.name))
    shutil.move(str(event), destination)
    try: update_catalog(root)
    except Exception:
        shutil.move(str(destination), event); raise ManagerError(500, "delete_failed", "Não foi possível excluir o evento.")
