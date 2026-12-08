(function () {
  'use strict';

  var STORAGE_AUTH = 'catalog-presentation-remote-auth';
  var STORAGE_MODE = 'catalog-presentation-remote-mode';
  var STORAGE_TURN = 'catalog-presentation-remote-turn';
  var scriptEl = document.currentScript;
  var scriptUrl = (scriptEl && scriptEl.src) || '';

  var role = null;
  var peer = null;
  var connection = null;
  var connectionState = 'disconnected';
  var monitorCode = '';
  var sessionToken = '';
  var retryCount = 0;
  var retryTimer = null;
  var wakeLock = null;
  var approvedUntil = null;
  var selectedSong = null;
  var catalog = null;
  var scannerStream = null;
  var scannerFrame = 0;
  var peerLibraryPromise = null;

  function loadCss() {
    if (!scriptUrl) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('remote-control.css', scriptUrl).href;
    document.head.appendChild(link);
  }

  function loadPeerLibrary() {
    if (typeof window.Peer === 'function') return Promise.resolve();
    if (peerLibraryPromise) return peerLibraryPromise;
    peerLibraryPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js';
      script.onload = function () {
        if (typeof window.Peer !== 'function') {
          reject(new Error('A biblioteca de conexão foi carregada, mas não ficou disponível no navegador.'));
          return;
        }
        resolve();
      };
      script.onerror = function () { reject(new Error('Não foi possível carregar a biblioteca de sinalização.')); };
      document.head.appendChild(script);
    }).catch(function (error) {
      peerLibraryPromise = null;
      throw error;
    });
    return peerLibraryPromise;
  }

  function loadQrLibrary() {
    if (window.QRCode) return Promise.resolve();
    return new Promise(function (resolve) {
      var script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js';
      script.onload = resolve;
      script.onerror = resolve;
      document.head.appendChild(script);
    });
  }

  function readStorage(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (error) { return fallback; }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (error) { return false; }
  }

  function randomCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var value = '';
    for (var i = 0; i < 6; i++) value += chars[Math.floor(Math.random() * chars.length)];
    return value;
  }

  function getTurnConfig() {
    try { return JSON.parse(readStorage(STORAGE_TURN, '{}')); } catch (error) { return {}; }
  }

  function iceConfig() {
    var config = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    };
    var turn = getTurnConfig();
    if (turn.url) {
      config.iceServers.push({
        urls: turn.url,
        username: turn.username || undefined,
        credential: turn.credential || undefined
      });
    }
    return config;
  }

  function createPeer(id) {
    return new window.Peer(id, {
      debug: 1,
      config: iceConfig()
    });
  }

  function setStatus(state, detail) {
    connectionState = state;
    var status = document.getElementById('remote-control-status');
    if (!status) return;
    var dot = status.querySelector('.remote-control-status-dot');
    var text = status.querySelector('.remote-control-status-text');
    if (dot) dot.className = 'remote-control-status-dot ' + state;
    if (text) text.textContent = detail || (
      state === 'connected' ? 'Conectado' :
      state === 'connecting' ? 'Conectando…' :
      state === 'disconnected' ? 'Desconectado' : state
    );
  }

  function sendCommand(command) {
    if (!connection || connection.open) {
      if (connection && connection.open) connection.send(command);
    }
  }

  function validateMessage(message) {
    if (!message || typeof message !== 'object') return false;
    if (typeof message.type !== 'string') return false;
    if (message.token && message.token !== sessionToken) return false;
    return message.token === sessionToken;
  }

  function onMonitorData(data) {
    if (authorizationExpired()) {
      setStatus('disconnected', 'Autorização expirada');
      if (connection) connection.close();
      return;
    }
    if (!validateMessage(data)) return;
    if (data.type === 'command') {
      window.dispatchEvent(new CustomEvent('presentationRemoteCommand', { detail: data.command }));
    } else if (data.type === 'ping') {
      sendCommand({ type: 'pong', token: sessionToken, sentAt: data.sentAt });
    }
  }

  function onControllerData(data) {
    if (!validateMessage(data) && data.type !== 'hello' && data.type !== 'approved') return;
    if (data.type === 'approved') {
      sessionToken = data.token;
      writeStorage(STORAGE_AUTH, JSON.stringify({ token: data.token, until: data.until }));
      retryCount = 0;
      setStatus('connected', 'Conectado ao monitor');
      return;
    }
    if (data.type === 'pong') {
      var latency = Date.now() - (data.sentAt || Date.now());
      setStatus('connected', 'Conectado — latência aproximada ' + latency + ' ms');
      return;
    }
  }

  function scheduleReconnect() {
    if (role !== 'controller' || retryCount >= 5 || !monitorCode) return;
    retryCount += 1;
    var delay = [500, 1500, 3000, 6000, 10000][retryCount - 1] || 10000;
    setStatus('connecting', 'Tentativa ' + retryCount + ' de 5');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connectController, delay);
  }

  function connectionLost() {
    setStatus('disconnected', 'Conexão interrompida');
    if (role === 'controller') scheduleReconnect();
  }

  function connectController() {
    if (!/^[A-Z0-9]{6}$/.test(monitorCode)) {
      var codeInput = document.getElementById('remote-monitor-code');
      var qrStatus = document.getElementById('remote-qr-status');
      if (qrStatus) qrStatus.textContent = 'Leia o QR ou digite o código de 6 caracteres exibido no Monitor.';
      setStatus('disconnected', 'Informe o código de 6 caracteres do Monitor.');
      if (codeInput) codeInput.focus();
      return;
    }
    setStatus('connecting', 'Carregando conexão…');
    loadPeerLibrary().then(function () {
      if (peer) peer.destroy();
      peer = createPeer();
      peer.on('open', function () {
        try {
          var storedAuth = JSON.parse(readStorage(STORAGE_AUTH, '{}'));
          sessionToken = storedAuth.token || '';
        } catch (error) {
          sessionToken = '';
        }
        connection = peer.connect('cifras-monitor-' + monitorCode, { reliable: true, ordered: true });
        connection.on('open', function () {
          connection.send({ type: 'hello', token: sessionToken, name: 'Controlador' });
        });
        connection.on('data', onControllerData);
        connection.on('close', connectionLost);
        connection.on('error', connectionLost);
      });
      peer.on('error', function (error) {
        setStatus('disconnected', 'Falha ao conectar: ' + (error.message || 'erro de sinalização'));
        scheduleReconnect();
      });
    }).catch(function (error) {
      setStatus('disconnected', error.message);
      var qrStatus = document.getElementById('remote-qr-status');
      if (qrStatus) qrStatus.textContent = error.message + ' Confira a conexão com a internet e tente novamente.';
    });
  }

  function authorizationExpired() {
    if (!approvedUntil) return false;
    if (approvedUntil === 'indefinida') return false;
    return Date.now() >= approvedUntil;
  }

  function startMonitor() {
    role = 'monitor';
    monitorCode = randomCode();
    sessionToken = randomCode() + randomCode();
    setStatus('connecting', 'Aguardando controlador');
    loadPeerLibrary().then(function () {
      peer = createPeer('cifras-monitor-' + monitorCode);
      peer.on('open', function () {
        setStatus('disconnected', 'Código ativo: ' + monitorCode);
        renderMonitorQr();
        requestWakeLock();
      });
      peer.on('connection', function (incoming) {
        if (connection && connection.open) {
          incoming.close();
          return;
        }
        connection = incoming;
        connection.on('open', function () {
          setStatus('connecting', 'Controlador aguardando aprovação');
          showApprovalDialog();
        });
        connection.on('data', function (data) {
          if (data.type === 'hello') {
            showApprovalDialog();
            return;
          }
          onMonitorData(data);
        });
        connection.on('close', connectionLost);
        connection.on('error', connectionLost);
      });
      peer.on('error', function (error) {
        setStatus('disconnected', 'Não foi possível iniciar o monitor: ' + (error.message || 'erro de sinalização'));
      });
    }).catch(function (error) {
      setStatus('disconnected', error.message);
    });
  }

  function showApprovalDialog() {
    var modal = document.getElementById('remote-control-modal');
    var dialog = document.getElementById('remote-control-dialog');
    dialog.innerHTML =
      '<h2>Aprovar controlador?</h2>' +
      '<p>Um dispositivo solicitou controle desta apresentação.</p>' +
      '<label>Validade<br><select id="remote-approval-duration">' +
      '<option value="1">1 dia</option><option value="7">7 dias</option>' +
      '<option value="30">30 dias</option><option value="indefinida">Tempo indeterminado</option>' +
      '</select></label>' +
      '<div class="remote-control-actions">' +
      '<button type="button" id="remote-approve">Aprovar</button>' +
      '<button type="button" id="remote-reject">Recusar</button></div>';
    modal.hidden = false;
    document.getElementById('remote-reject').addEventListener('click', function () {
      modal.hidden = true;
      if (connection) connection.close();
    });
    document.getElementById('remote-approve').addEventListener('click', function () {
      var value = document.getElementById('remote-approval-duration').value;
      approvedUntil = value === 'indefinida'
        ? 'indefinida'
        : Date.now() + parseInt(value, 10) * 24 * 60 * 60 * 1000;
      var auth = { token: sessionToken, until: approvedUntil };
      writeStorage(STORAGE_AUTH, JSON.stringify(auth));
      modal.hidden = true;
      setStatus('connected', 'Conectado ao controlador');
      window.dispatchEvent(new CustomEvent('presentationRemoteControlled', { detail: { active: true } }));
      connection.send({ type: 'approved', token: sessionToken, until: approvedUntil });
    });
  }

  function renderMonitorQr() {
    var qr = document.getElementById('remote-monitor-qr');
    if (!qr) return;
    qr.replaceChildren();
    loadQrLibrary().then(function () {
      var text = location.origin + location.pathname + '#remote=' + monitorCode;
      if (window.QRCode) new window.QRCode(qr, { text: text, width: 220, height: 220 });
      var code = document.createElement('p');
      code.textContent = 'Código: ' + monitorCode;
      qr.appendChild(code);
    });
  }

  function showRolePicker() {
    var code = (location.hash.match(/(?:#|&)remote=([A-Z0-9]{6})/i) || [])[1];
    if (code) {
      openRoleModal('controller');
      return;
    }
    var modal = document.getElementById('remote-control-modal');
    var dialog = document.getElementById('remote-control-dialog');
    dialog.innerHTML =
      '<h2>Apresentação remota</h2>' +
      '<p>Escolha como este dispositivo vai participar.</p>' +
      '<div class="remote-control-actions">' +
      '<button type="button" id="remote-role-monitor">Monitor</button>' +
      '<button type="button" id="remote-role-controller">Controlador</button></div>';
    modal.hidden = false;
    document.getElementById('remote-role-monitor').addEventListener('click', function () {
      openRoleModal('monitor');
    });
    document.getElementById('remote-role-controller').addEventListener('click', function () {
      openRoleModal('controller');
    });
  }

  function stopQrScanner() {
    if (scannerFrame) cancelAnimationFrame(scannerFrame);
    scannerFrame = 0;
    if (scannerStream) {
      scannerStream.getTracks().forEach(function (track) { track.stop(); });
      scannerStream = null;
    }
    var video = document.getElementById('remote-qr-video');
    if (video) video.srcObject = null;
  }

  function acceptScannedCode(text) {
    var code = String(text || '').match(/(?:#|&)remote=([A-Z0-9]{6})/i);
    if (!code && /^[A-Z0-9]{6}$/i.test(String(text || '').trim())) {
      code = [String(text).trim(), String(text).trim()];
    }
    if (!code) return false;
    var input = document.getElementById('remote-monitor-code');
    if (input) input.value = code[1].toUpperCase();
    var status = document.getElementById('remote-qr-status');
    if (status) status.textContent = 'QR lido. Toque em Conectar.';
    stopQrScanner();
    return true;
  }

  function scanQrFrame(detector, video, status) {
    if (!scannerStream || video.readyState < 2) return;
    detector.detect(video).then(function (codes) {
      if (codes.length && acceptScannedCode(codes[0].rawValue)) return;
      scannerFrame = requestAnimationFrame(function () {
        scanQrFrame(detector, video, status);
      });
    }).catch(function () {
      status.textContent = 'Não foi possível ler o QR pela câmera. Tente fotografar o código.';
      stopQrScanner();
    });
  }

  function startQrScanner() {
    var status = document.getElementById('remote-qr-status');
    var video = document.getElementById('remote-qr-video');
    if (!status || !video) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
        !window.BarcodeDetector) {
      status.textContent = window.isSecureContext
        ? 'Este navegador não oferece leitura ao vivo. Abra a câmera/fotos para capturar o QR ou digite o código.'
        : 'A câmera ao vivo é bloqueada em HTTP. Abrindo a câmera/fotos para capturar o QR; se não abrir, use “Fotografar ou escolher QR” ou digite o código.';
      var fileInput = document.getElementById('remote-qr-file');
      if (fileInput) fileInput.click();
      return;
    }
    status.textContent = 'Aguardando permissão da câmera…';
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(function (stream) {
        scannerStream = stream;
        video.srcObject = stream;
        video.hidden = false;
        return video.play();
      })
      .then(function () {
        var detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        status.textContent = 'Aponte a câmera para o QR do monitor.';
        scanQrFrame(detector, video, status);
      })
      .catch(function (error) {
        status.textContent = 'Não foi possível abrir a câmera: ' + error.message + '. Digite o código de 6 caracteres.';
        stopQrScanner();
      });
  }

  function readQrImage(file) {
    var status = document.getElementById('remote-qr-status');
    if (!file || !status) return;
    status.textContent = 'Lendo imagem do QR…';
    function decodeBitmap(bitmap) {
      if (!window.jsQR) {
        if (bitmap.close) bitmap.close();
        status.textContent = 'Leitor de QR indisponível. Digite o código de 6 caracteres.';
        return;
      }
      var canvas = document.createElement('canvas');
      var context = canvas.getContext('2d', { willReadFrequently: true });
      canvas.width = bitmap.width || bitmap.naturalWidth;
      canvas.height = bitmap.height || bitmap.naturalHeight;
      context.drawImage(bitmap, 0, 0);
      if (bitmap.close) bitmap.close();
      var result = window.jsQR(
        context.getImageData(0, 0, canvas.width, canvas.height).data,
        canvas.width,
        canvas.height
      );
      if (!result || !acceptScannedCode(result.data)) {
        status.textContent = 'Não encontrei um código válido nessa imagem. Tente outra foto ou digite o código.';
      }
    }
    function decodeImage() {
      if (window.createImageBitmap) {
        window.createImageBitmap(file).then(decodeBitmap).catch(function (error) {
          status.textContent = 'Não foi possível ler a imagem do QR: ' + error.message;
        });
        return;
      }
      var image = new Image();
      var objectUrl = URL.createObjectURL(file);
      image.onload = function () {
        decodeBitmap(image);
        URL.revokeObjectURL(objectUrl);
      };
      image.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        status.textContent = 'Não foi possível abrir a imagem do QR.';
      };
      image.src = objectUrl;
    }
    if (window.jsQR) {
      decodeImage();
      return;
    }
    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    script.onload = decodeImage;
    script.onerror = function () {
      status.textContent = 'Não foi possível carregar o leitor de QR. Digite o código de 6 caracteres.';
    };
    document.head.appendChild(script);
  }

  function openRoleModal(initialRole) {
    role = initialRole;
    var modal = document.getElementById('remote-control-modal');
    var dialog = document.getElementById('remote-control-dialog');
    if (initialRole === 'monitor') {
      dialog.innerHTML =
        '<h2>Modo Monitor</h2>' +
        '<div class="remote-control-qr" id="remote-monitor-qr">Gerando código…</div>' +
        '<p>Exiba este QR no controlador. Aprovação necessária antes do envio.</p>' +
        '<div class="remote-control-actions"><button type="button" id="remote-disable">Desativar controle remoto</button></div>';
      modal.hidden = false;
      document.getElementById('remote-disable').addEventListener('click', disableRemote);
      startMonitor();
      return;
    }
    dialog.innerHTML =
      '<h2>Modo Controlador</h2>' +
      '<label>Código do monitor<br><input id="remote-monitor-code" maxlength="6"></label>' +
      '<label>Modo de conexão<br><select id="remote-mode">' +
      '<option value="auto">Automático (preferir mesma rede)</option>' +
      '<option value="lan">Somente mesma rede</option>' +
      '<option value="cross">Por redes diferentes (conexão direta)</option></select></label>' +
      '<details><summary>Configuração TURN opcional</summary>' +
      '<label>URL TURN (turn:... ou turns:...)<input id="remote-turn-url"></label>' +
      '<label>Usuário<input id="remote-turn-user"></label>' +
      '<label>Credencial<input id="remote-turn-credential" type="password"></label></details>' +
      '<div class="remote-qr-reader">' +
      '<button type="button" id="remote-scan-qr">Ler QR com a câmera</button>' +
      '<label class="remote-qr-file-label">Fotografar ou escolher QR' +
      '<input type="file" id="remote-qr-file" accept="image/*" capture="environment"></label>' +
      '<video id="remote-qr-video" playsinline hidden></video>' +
      '<p id="remote-qr-status" role="status">Também é possível digitar o código de 6 caracteres exibido no Monitor.</p>' +
      '</div>' +
      '<div class="remote-control-actions"><button type="button" id="remote-connect">Conectar</button></div>' +
      '<hr><label>Pesquisar música<br><input id="remote-song-search" placeholder="Título da música"></label>' +
      '<div class="remote-control-results" id="remote-song-results"></div>' +
      '<label>Texto bíblico completo<br><textarea id="remote-bible-text" placeholder="João 3:16&#10;Porque Deus amou o mundo..."></textarea></label>' +
      '<div class="remote-control-actions">' +
      '<button type="button" id="remote-send-bible">Enviar texto bíblico</button>' +
      '<button type="button" id="remote-prev">Anterior</button>' +
      '<button type="button" id="remote-next">Próximo</button>' +
      '<button type="button" id="remote-clear">Limpar</button>' +
      '<button type="button" id="remote-end">Encerrar apresentação</button></div>';
    modal.hidden = false;
    document.getElementById('remote-mode').value = readStorage(STORAGE_MODE, 'auto');
    var hashCode = (location.hash.match(/(?:#|&)remote=([A-Z0-9]{6})/i) || [])[1];
    if (hashCode) document.getElementById('remote-monitor-code').value = hashCode.toUpperCase();
    document.getElementById('remote-scan-qr').addEventListener('click', startQrScanner);
    document.getElementById('remote-qr-file').addEventListener('change', function (event) {
      readQrImage(event.target.files && event.target.files[0]);
    });
    document.getElementById('remote-connect').addEventListener('click', function () {
      monitorCode = document.getElementById('remote-monitor-code').value.trim().toUpperCase();
      writeStorage(STORAGE_MODE, document.getElementById('remote-mode').value);
      var turnUrl = document.getElementById('remote-turn-url').value.trim();
      var turnUser = document.getElementById('remote-turn-user').value.trim();
      var turnCredential = document.getElementById('remote-turn-credential').value;
      if (turnUrl) {
        writeStorage(STORAGE_TURN, JSON.stringify({
          url: turnUrl,
          username: turnUser,
          credential: turnCredential
        }));
      }
      retryCount = 0;
      connectController();
    });
    document.getElementById('remote-song-search').addEventListener('input', searchCatalog);
    document.getElementById('remote-send-bible').addEventListener('click', sendBible);
    document.getElementById('remote-prev').addEventListener('click', function () { sendCommand({ type: 'command', token: sessionToken, command: { action: 'prev' } }); });
    document.getElementById('remote-next').addEventListener('click', function () { sendCommand({ type: 'command', token: sessionToken, command: { action: 'next' } }); });
    document.getElementById('remote-clear').addEventListener('click', function () { sendCommand({ type: 'command', token: sessionToken, command: { action: 'blank', value: true } }); });
    document.getElementById('remote-end').addEventListener('click', function () { sendCommand({ type: 'command', token: sessionToken, command: { action: 'blank', value: true } }); });
  }

  function disableRemote() {
    if (role === 'monitor') {
      window.dispatchEvent(new CustomEvent('presentationRemoteDisable'));
      releaseWakeLock();
    }
    if (connection) connection.close();
    if (peer) peer.destroy();
    peer = null;
    connection = null;
    role = null;
    setStatus('disconnected', 'Controle remoto desativado');
    window.dispatchEvent(new CustomEvent('presentationRemoteControlled', { detail: { active: false } }));
    var modal = document.getElementById('remote-control-modal');
    if (modal) modal.hidden = true;
    stopQrScanner();
  }

  function searchCatalog() {
    var input = document.getElementById('remote-song-search');
    var results = document.getElementById('remote-song-results');
    if (!input || !results) return;
    var query = input.value.toLowerCase();
    results.replaceChildren();
    if (!query) return;
    if (catalog) renderCatalogResults(catalog, query, results);
    else {
      fetch(new URL('../catalogo.json', scriptUrl).href, { cache: 'no-store' })
        .then(function (response) { return response.json(); })
        .then(function (data) {
          catalog = [];
          data.folders.forEach(function (folder) {
            folder.songs.forEach(function (song) { catalog.push(song); });
          });
          renderCatalogResults(catalog, query, results);
        });
    }
  }

  function renderCatalogResults(songs, query, results) {
    songs.filter(function (song) {
      return song.title.toLowerCase().indexOf(query) >= 0;
    }).slice(0, 20).forEach(function (song) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'remote-control-result';
      button.textContent = song.title;
      button.addEventListener('click', function () { sendSong(song); });
      results.appendChild(button);
    });
  }

  function sendSong(song) {
    var path = song.path.split('/').map(encodeURIComponent).join('/');
    fetch(new URL('../' + path, scriptUrl).href, { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Erro HTTP ' + response.status);
        return response.text();
      })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
        sendCommand({
          type: 'command',
          token: sessionToken,
          command: { action: 'song', raw: pre ? pre.textContent : '', title: song.title }
        });
      })
      .catch(function (error) {
        setStatus('connected', 'Não foi possível enviar “' + song.title + '”: ' + error.message);
      });
  }

  function sendBible() {
    var text = document.getElementById('remote-bible-text');
    if (!text || !text.value.trim()) return;
    sendCommand({
      type: 'command',
      token: sessionToken,
      command: { action: 'bible', raw: text.value.trim(), title: text.value.split('\n')[0] }
    });
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try { wakeLock = await navigator.wakeLock.request('screen'); }
    catch (error) { setStatus('connected', 'Tela cheia ativa; tela ligada pode ser limitada pelo navegador'); }
  }
  function releaseWakeLock() {
    if (wakeLock) wakeLock.release();
    wakeLock = null;
  }

  function createUi() {
    var status = document.createElement('div');
    status.id = 'remote-control-status';
    status.className = 'remote-control-status';
    status.innerHTML =
      '<span class="remote-control-status-dot disconnected"></span>' +
      '<span class="remote-control-status-text">Controle remoto disponível</span>' +
      '<button type="button" id="remote-open">Controle remoto</button>';
    document.body.appendChild(status);
    status.querySelector('#remote-open').addEventListener('click', function () {
      if (role === 'controller') openRoleModal('controller');
      else if (role === 'monitor') openRoleModal('monitor');
      else showRolePicker();
    });

    var modal = document.createElement('div');
    modal.id = 'remote-control-modal';
    modal.className = 'remote-control-modal';
    modal.hidden = true;
    var dialog = document.createElement('div');
    dialog.id = 'remote-control-dialog';
    dialog.className = 'remote-control-dialog';
    dialog.innerHTML = '';
    modal.appendChild(dialog);
    document.body.appendChild(modal);
    if ((location.hash.match(/(?:#|&)remote=([A-Z0-9]{6})/i) || [])[1]) {
      showRolePicker();
    }
  }

  window.addEventListener('presentationRemoteCommand', function (event) {
    var command = event.detail || {};
  });

  window.addEventListener('presentationRemoteFullscreenExit', function (event) {
    if (role !== 'monitor' || !connection) return;
    event.preventDefault();
    if (window.confirm('Parar de ser controlado e restaurar os controles locais?')) disableRemote();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
  });

  window.addEventListener('presentationRemoteDisable', function () {
    role = null;
  });

  document.addEventListener('presentationRemoteData', function () {});

  loadCss();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createUi, { once: true });
  } else {
    createUi();
  }
}());
