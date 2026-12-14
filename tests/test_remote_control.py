import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "assets" / "remote-control.js").read_text(encoding="utf-8")


def extract_function(name):
    start = SOURCE.index(f"  function {name}(")
    end = SOURCE.find("\n  function ", start + 1)
    return SOURCE[start:end]


def run_helper(name, payload):
    helper = extract_function(name)
    script = "\n".join([
        helper,
        f"const input = {json.dumps(payload, ensure_ascii=False)};",
        f"process.stdout.write(JSON.stringify({name}(input)));",
    ])
    return json.loads(subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    ).stdout)


def test_loader_wires_remote_module_after_presentation_module():
    index = (ROOT / "assets" / "index.js").read_text(encoding="utf-8")
    assert "loadScript('presentation-mode.js', function ()" in index
    assert "loadScript('remote-control.js')" in index
    assert "remote-control.css" in SOURCE


def test_remote_settings_live_in_presentation_tab_and_keep_qr_reader():
    presentation = (ROOT / "assets" / "presentation-mode.js").read_text(encoding="utf-8")
    assert "presentation-search-remote-fields" in presentation
    assert "remote-control-status-dot" in SOURCE
    assert "remote-control-modal" not in SOURCE
    assert "remote-prev" not in SOURCE
    assert "remote-next" not in SOURCE
    assert "Ler QR com a câmera" in SOURCE
    assert "Fotografar ou escolher QR" in SOURCE
    assert "acceptScannedCode" in SOURCE
    assert "Também é possível digitar o código de 6 caracteres" in SOURCE


def test_controller_forwards_local_presentation_changes():
    presentation = (ROOT / "assets" / "presentation-mode.js").read_text(encoding="utf-8")
    assert "presentationRemoteLocalCommand" in presentation
    assert "presentationRemoteLocalCommand" in SOURCE
    assert "action: 'index'" in presentation
    assert "action: 'scroll'" in presentation


def test_controller_loads_peer_library_before_connecting():
    assert "loadPeerLibrary().then(function () {" in SOURCE
    assert "typeof window.Peer !== 'function'" in SOURCE
    assert "Confira a conexão com a internet e tente novamente." in SOURCE


def test_camera_reader_explains_http_limit_and_opens_capture_fallback():
    assert "A câmera ao vivo é bloqueada em HTTP." in SOURCE
    assert "fileInput.click()" in SOURCE


def test_remote_protocol_validates_object_and_type():
    helper = extract_function("validateMessage")
    script = "\n".join([
        "var sessionToken = 'abc';",
        helper,
        "process.stdout.write(JSON.stringify({",
        "  valid: validateMessage({type:'command',token:'abc'}),",
        "  wrongToken: validateMessage({type:'command',token:'x'}),",
        "  missingType: validateMessage({token:'abc'})",
        "}));",
    ])
    result = json.loads(subprocess.run(
        ["node", "-e", script], check=True, capture_output=True, text=True
    ).stdout)
    assert result == {
        "valid": True,
        "wrongToken": False,
        "missingType": False,
    }


def test_reconnect_attempt_limit_is_five():
    source = SOURCE
    assert "retryCount >= 5" in source
    assert "[500, 1500, 3000, 6000, 10000]" in source


def test_presentation_wires_remote_commands_and_fullscreen_exit():
    presentation = (ROOT / "assets" / "presentation-mode.js").read_text(encoding="utf-8")
    assert "presentationRemoteCommand" in presentation
    assert "presentationRemoteFullscreenExit" in presentation
    assert "presentationRemoteControlled" in presentation
