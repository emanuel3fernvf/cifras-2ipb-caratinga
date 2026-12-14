(function () {
  'use strict';

  if (!/\/index\.html?$/i.test(window.location.pathname)) return;

  var scriptEl = document.currentScript;
  var scriptUrl = (scriptEl && scriptEl.src) || '';
  var DEFAULT_BG_URL = scriptUrl ? new URL('fundo-apresentacao.jpeg', scriptUrl).href : '';
  var CHORD_REGEX = /[A-G][#b]?(?:m|min|maj|dim|aug|sus|add|°)?[0-9]*(?:M)?(?:\/([A-G][#b]?))?/g;

  var STORAGE_MODE = 'catalog-presentation-mode';
  var STORAGE_VIEW = 'catalog-presentation-view';
  var STORAGE_BG = 'catalog-presentation-bg';
  var STORAGE_BG_DISABLED = 'catalog-presentation-bg-disabled';
  var STORAGE_FONT = 'catalog-presentation-font';
  var STORAGE_HIGHLIGHT_COLOR = 'catalog-presentation-highlight-color';
  var STORAGE_HIGHLIGHT_OPACITY = 'catalog-presentation-highlight-opacity';
  var STORAGE_CLEAN_TOKENS_PREFIX = 'catalog-presentation-clean-tokens:';
  var STORAGE_BIBLE_HISTORY = 'catalog-presentation-bible-history';
  var CATALOG_URL = '../catalogo.json';

  var MIN_FONT = 75;
  var MAX_FONT = 200;
  var FONT_STEP = 5;
  var BASE_FONT_PX = 42;
  var EMPTY_MESSAGE = 'Sem letra apresentável';

  var DEFAULT_REVIEW_TITLE = 'Revisar palavras da exportação';
  var DEFAULT_REVIEW_DESCRIPTION = 'Escolha quais palavras devem ser exportadas sem traços ou underlines.';
  var DEFAULT_REVIEW_CONFIRM = 'Baixar';
  var CLEAN_REVIEW_TITLE = 'Revisar palavras para limpar';
  var CLEAN_REVIEW_DESCRIPTION = 'Escolha quais palavras devem aparecer sem traços ou underlines nas apresentações.';
  var CLEAN_REVIEW_CONFIRM = 'Salvar';

  var modeOn = false;
  var viewMode = 'scroll';
  var bgDataUrl = '';
  var bgDisabled = false;
  var highlightColor = '#000000';
  var highlightOpacity = 60;
  var fontPercent = 100;
  var strophes = [];
  var currentIndex = 0;
  var digitBuffer = '';
  var modalOpen = false;
  var loading = false;
  var blankPresentation = false;
  var biblePresentation = false;
  var presentationErrorMessage = '';
  var presentationLoadId = 0;
  var searchRequestId = 0;
  var searchPanelOpen = false;
  var searchMode = 'lyrics';
  var catalogSongs = null;
  var catalogPromise = null;
  var catalogContentPromise = null;
  var bibleDbPromise = null;
  var bibleVerses = null;
  var bibleUploadModal;
  var bibleUploadInput;
  var bibleUploadStatus;
  var bibleSearchInput;
  var bibleSearchStatus;
  var bibleSearchResults;
  var bibleReplaceBtn;
  var bibleSearchHistory;
  var bibleBooks = [];
  var selectedBibleBook = null;
  var selectedBibleChapter = null;
  var bibleHistory = [];
  var cleanReviewState = null;
  var cleanLoading = false;

  var toggleBtn;
  var prefsRow;
  var bgBtn;
  var bgInput;
  var bgHighlightColorInput;
  var bgHighlightOpacityInput;
  var bgHighlightOpacityValue;
  var bgHighlightStatus;
  var bgPreviewStage;
  var bgPreviewText;
  var bgPickerModal;
  var scrollBtn;
  var slideBtn;
  var cleanWrap;
  var cleanBtn;
  var cleanMenu;
  var modal;
  var modalBg;
  var modalControls;
  var searchBtn;
  var searchPanel;
  var remoteSearchFields;
  var searchTabButtons = {};
  var searchInput;
  var searchByTitleInput;
  var searchByContentInput;
  var searchCleanTokensInput;
  var searchResults;
  var searchStatus;
  var stage;
  var digitHint;
  var bgWarning;
  var touchMoved = false;
  var touchStartX = 0;
  var touchStartY = 0;

  function loadCss() {
    if (!scriptUrl) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    try {
      var url = new URL(scriptUrl);
      link.href = new URL('presentation-mode.css' + url.search, scriptUrl).href;
    } catch (err) {
      link.href = scriptUrl.replace(/presentation-mode\.js(?:\?.*)?$/i, 'presentation-mode.css');
    }

    document.head.appendChild(link);
  }

  function stripInvisibleChars(line) {
    return String(line || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  function isBlankLine(line) {
    return stripInvisibleChars(line).trim() === '';
  }

  function isChordLine(line) {
    var trimmed = stripInvisibleChars(line).trim();
    if (!trimmed) return false;
    var withoutChords = trimmed.replace(CHORD_REGEX, '');
    var withoutSpaces = withoutChords.replace(/\s/g, '');
    if (!withoutSpaces) return true;
    if (/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(withoutSpaces)) return false;
    return true;
  }

  function isBracketLine(line) {
    return /[\[\]]/.test(stripInvisibleChars(line));
  }

  function readStorage(key, fallback) {
    try {
      var value = window.localStorage.getItem(key);
      return value == null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (err) {
      return false;
    }
  }

  function loadPreferences() {
    modeOn = readStorage(STORAGE_MODE, '0') === '1';
    var view = readStorage(STORAGE_VIEW, 'scroll');
    viewMode = view === 'scroll' ? 'scroll' : 'slide';
    bgDataUrl = readStorage(STORAGE_BG, '') || '';
    bgDisabled = readStorage(STORAGE_BG_DISABLED, '0') === '1';
    var storedHighlightColor = readStorage(STORAGE_HIGHLIGHT_COLOR, '#000000');
    highlightColor = /^#[0-9a-f]{6}$/i.test(storedHighlightColor) ? storedHighlightColor : '#000000';
    var storedHighlightOpacity = parseInt(readStorage(STORAGE_HIGHLIGHT_OPACITY, '60'), 10);
    highlightOpacity = isFinite(storedHighlightOpacity)
      ? Math.max(0, Math.min(100, storedHighlightOpacity))
      : 60;
    var font = parseInt(readStorage(STORAGE_FONT, '100'), 10);
    fontPercent = isFinite(font) ? Math.max(MIN_FONT, Math.min(MAX_FONT, font)) : 100;
  }

  function saveMode(on) {
    modeOn = !!on;
    writeStorage(STORAGE_MODE, modeOn ? '1' : '0');
  }

  function saveView(mode) {
    viewMode = mode === 'scroll' ? 'scroll' : 'slide';
    writeStorage(STORAGE_VIEW, viewMode);
  }

  function saveFont(percent) {
    fontPercent = Math.max(MIN_FONT, Math.min(MAX_FONT, percent));
    writeStorage(STORAGE_FONT, String(fontPercent));
  }

  function saveBackground(dataUrl) {
    bgDataUrl = dataUrl || '';
    bgDisabled = false;
    try { window.localStorage.removeItem(STORAGE_BG_DISABLED); } catch (err) { /* ignore */ }
    if (!bgDataUrl) {
      try { window.localStorage.removeItem(STORAGE_BG); } catch (err) { /* ignore */ }
      return true;
    }
    var ok = writeStorage(STORAGE_BG, bgDataUrl);
    if (!ok) {
      bgDataUrl = '';
      try { window.localStorage.removeItem(STORAGE_BG); } catch (err2) { /* ignore */ }
      showBgWarning();
      return false;
    }
    return true;
  }

  function applyHighlightBackground() {
    var match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(highlightColor);
    if (!match) return;
    var background = 'rgba(' +
      parseInt(match[1], 16) + ', ' +
      parseInt(match[2], 16) + ', ' +
      parseInt(match[3], 16) + ', ' +
      (highlightOpacity / 100) + ')';
    if (modal) modal.style.setProperty('--presentation-highlight-background', background);
    if (bgPreviewStage) {
      bgPreviewStage.style.setProperty('--presentation-highlight-background', background);
    }
    if (bgHighlightColorInput) bgHighlightColorInput.value = highlightColor;
    if (bgHighlightOpacityInput) bgHighlightOpacityInput.value = String(highlightOpacity);
    if (bgHighlightOpacityValue) bgHighlightOpacityValue.textContent = highlightOpacity + '%';
  }

  function saveHighlightPreferences() {
    var colorSaved = writeStorage(STORAGE_HIGHLIGHT_COLOR, highlightColor);
    var opacitySaved = writeStorage(STORAGE_HIGHLIGHT_OPACITY, String(highlightOpacity));
    applyHighlightBackground();
    if (bgHighlightStatus) {
      bgHighlightStatus.textContent = colorSaved && opacitySaved
        ? 'Preferências salvas neste navegador.'
        : 'Não foi possível salvar as preferências neste navegador.';
    }
  }

  function showBgWarning(message) {
    if (!bgWarning) return;
    bgWarning.hidden = false;
    bgWarning.textContent = message || 'Fundo personalizado não pôde ser salvo; usando o fundo padrão.';
    window.setTimeout(function () {
      if (bgWarning) bgWarning.hidden = true;
    }, 3200);
  }

  function preferredFontPx() {
    return Math.round(BASE_FONT_PX * fontPercent / 100);
  }

  function applyIndexAppearance() {
    document.body.classList.toggle('presentation-mode-on', modeOn);
    if (toggleBtn) {
      toggleBtn.classList.toggle('is-active', modeOn);
      toggleBtn.setAttribute('aria-pressed', modeOn ? 'true' : 'false');
      toggleBtn.textContent = 'Modo de apresentação';
    }
    if (prefsRow) prefsRow.hidden = !modeOn;
    updateViewButtons();
  }

  function updateViewButtons() {
    if (scrollBtn) {
      scrollBtn.classList.toggle('is-active', viewMode === 'scroll');
      scrollBtn.setAttribute('aria-pressed', viewMode === 'scroll' ? 'true' : 'false');
    }
    if (slideBtn) {
      slideBtn.classList.toggle('is-active', viewMode === 'slide');
      slideBtn.setAttribute('aria-pressed', viewMode === 'slide' ? 'true' : 'false');
    }
  }

  function ensureActions() {
    var actions = document.querySelector('.index-actions');
    if (actions) return actions;
    var content = document.getElementById('content');
    actions = document.createElement('div');
    actions.className = 'index-actions';
    if (content && content.parentNode) {
      content.parentNode.insertBefore(actions, content);
    } else {
      document.body.insertBefore(actions, document.body.firstChild);
    }
    return actions;
  }

  function getIndexFolder() {
    var parts = (window.location.pathname || '').split('/').filter(Boolean);
    if (!parts.length) return '';
    var last = parts[parts.length - 1];
    if (/index\.html?$/i.test(last)) {
      return decodeURIComponent(parts[parts.length - 2] || '');
    }
    return decodeURIComponent(last);
  }

  function getCleanTokensStorageKey() {
    return STORAGE_CLEAN_TOKENS_PREFIX + (getIndexFolder() || 'evento');
  }

  function getSongCleanTokensStorageKey(songPath) {
    return getCleanTokensStorageKey() + ':' + encodeURIComponent(songPath);
  }

  function loadCleanTokenCorrections(storageKey) {
    var raw = readStorage(storageKey || getCleanTokensStorageKey(), '');
    if (!raw) return {};
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      var out = {};
      Object.keys(parsed).forEach(function (key) {
        if (typeof parsed[key] === 'string') out[key] = parsed[key];
      });
      return out;
    } catch (err) {
      return {};
    }
  }

  function saveCleanTokenCorrections(corrections, storageKey) {
    var key = storageKey || getCleanTokensStorageKey();
    var map = corrections && typeof corrections === 'object' ? corrections : {};
    var keys = Object.keys(map);
    if (!keys.length) {
      try { window.localStorage.removeItem(key); } catch (err) { /* ignore */ }
      return true;
    }
    return writeStorage(key, JSON.stringify(map));
  }

  function getPresentationLyricLines(rawText) {
    var lines = (rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    var start = -1;
    for (var i = 0; i < lines.length; i++) {
      if (isChordLine(lines[i])) {
        start = i;
        break;
      }
    }
    if (start === -1) return [];
    return lines.slice(start).filter(function (line) {
      return !isBracketLine(line) && !isChordLine(line);
    });
  }

  function stripPresentationSeparators(token) {
    return String(token || '').replace(/[-_]/g, '');
  }

  function collapsePresentationJunctionDuplicates(token) {
    var parts = String(token || '').split(/[-_]+/);
    if (parts.length < 2) return null;
    var result = parts[0] || '';
    for (var i = 1; i < parts.length; i++) {
      var part = parts[i] || '';
      if (!part) continue;
      if (result && part.charAt(0) === result.charAt(result.length - 1)) {
        result += part.slice(1);
      } else {
        result += part;
      }
    }
    var stripped = stripPresentationSeparators(token);
    return result && result !== stripped ? result : null;
  }

  function collectPresentationCleanItems(songs, savedCorrections) {
    var saved = savedCorrections && typeof savedCorrections === 'object' ? savedCorrections : {};
    var seen = {};
    var items = [];
    (songs || []).forEach(function (song) {
      getPresentationLyricLines(song && song.preText).forEach(function (line) {
        String(line || '').replace(/\S+/g, function (token) {
          if ((token.indexOf('-') !== -1 || token.indexOf('_') !== -1) && !seen[token]) {
            seen[token] = true;
            var corrected = stripPresentationSeparators(token);
            var collapsed = collapsePresentationJunctionDuplicates(token);
            var savedValue = Object.prototype.hasOwnProperty.call(saved, token) ? saved[token] : null;
            var useCollapsed = !!(collapsed && savedValue === collapsed);
            var useCorrected = savedValue != null && !useCollapsed;
            items.push({
              source: token,
              corrected: corrected,
              collapsed: collapsed,
              useCorrected: useCorrected,
              useCollapsed: useCollapsed
            });
          }
          return token;
        });
      });
    });
    return items;
  }

  function applyPresentationTokenChoices(line, corrections) {
    return String(line || '').replace(/\S+/g, function (token) {
      return corrections && Object.prototype.hasOwnProperty.call(corrections, token)
        ? corrections[token]
        : token;
    });
  }

  function applyPresentationCleanTokensToRaw(rawText, corrections) {
    if (!corrections || !Object.keys(corrections).length) return String(rawText || '');
    var lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    return lines.map(function (line) {
      if (isBlankLine(line) || isChordLine(line) || isBracketLine(line)) return line;
      return applyPresentationTokenChoices(line, corrections);
    }).join('\n');
  }

  function insertCleanControl(group) {
    if (!group || document.getElementById('presentation-clean')) return;

    cleanWrap = document.createElement('div');
    cleanWrap.className = 'presentation-clean';
    cleanWrap.id = 'presentation-clean';

    cleanBtn = document.createElement('button');
    cleanBtn.type = 'button';
    cleanBtn.className = 'presentation-prefs-btn presentation-clean-btn';
    cleanBtn.id = 'presentation-clean-btn';
    cleanBtn.textContent = 'Limpar';
    cleanBtn.title = 'Limpar traços e underlines nas apresentações';
    cleanBtn.setAttribute('aria-label', 'Limpar traços e underlines nas apresentações');
    cleanBtn.setAttribute('aria-haspopup', 'true');
    cleanBtn.setAttribute('aria-expanded', 'false');

    cleanMenu = document.createElement('div');
    cleanMenu.className = 'presentation-clean-menu';
    cleanMenu.id = 'presentation-clean-menu';
    cleanMenu.hidden = true;

    var option = document.createElement('button');
    option.type = 'button';
    option.className = 'presentation-clean-option';
    option.setAttribute('data-action', 'clean-tokens');
    option.textContent = 'Limpar traços e underlines';
    cleanMenu.appendChild(option);

    cleanWrap.appendChild(cleanBtn);
    cleanWrap.appendChild(cleanMenu);
    group.appendChild(cleanWrap);

    cleanBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = !!cleanMenu.hidden;
      cleanMenu.hidden = !open;
      cleanBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    cleanMenu.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    option.addEventListener('click', function () {
      cleanMenu.hidden = true;
      cleanBtn.setAttribute('aria-expanded', 'false');
      startCleanTokensReview(option);
    });

    document.addEventListener('click', function () {
      if (!cleanMenu) return;
      cleanMenu.hidden = true;
      if (cleanBtn) cleanBtn.setAttribute('aria-expanded', 'false');
    });
  }

  function setCleanReviewOpen(open) {
    var reviewModal = document.getElementById('holyrics-review-modal');
    if (!reviewModal) return;
    reviewModal.hidden = !open;
    document.body.classList.toggle('holyrics-review-open', open);
  }

  function restoreCleanReviewTexts() {
    var title = document.getElementById('holyrics-review-title');
    var description = document.getElementById('holyrics-review-description');
    var confirm = document.getElementById('holyrics-review-confirm');
    if (title) title.textContent = DEFAULT_REVIEW_TITLE;
    if (description) description.textContent = DEFAULT_REVIEW_DESCRIPTION;
    if (confirm) confirm.textContent = DEFAULT_REVIEW_CONFIRM;
  }

  function closeCleanReview() {
    var opener = cleanReviewState && cleanReviewState.opener;
    cleanReviewState = null;
    restoreCleanReviewTexts();
    setCleanReviewOpen(false);
    if (opener && typeof opener.focus === 'function') opener.focus();
  }

  function renderCleanReview(items) {
    var list = document.getElementById('holyrics-review-list');
    if (!list) return;
    list.textContent = '';
    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'holyrics-review-empty';
      empty.textContent = 'Nenhuma palavra com traço ou underline foi encontrada.';
      list.appendChild(empty);
      return;
    }
    items.forEach(function (item, index) {
      var card = document.createElement('fieldset');
      card.className = 'holyrics-review-card';
      var legend = document.createElement('legend');
      legend.textContent = 'Palavra ' + (index + 1);
      card.appendChild(legend);
      var choices = [
        { value: 'original', text: item.source },
        { value: 'corrected', text: item.corrected }
      ];
      if (item.collapsed) choices.push({ value: 'collapsed', text: item.collapsed });
      var selected = item.useCollapsed ? 'collapsed' : (item.useCorrected ? 'corrected' : 'original');
      choices.forEach(function (choice) {
        var label = document.createElement('label');
        label.className = 'holyrics-review-choice';
        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'presentation-clean-review-' + index;
        radio.value = choice.value;
        radio.checked = choice.value === selected;
        radio.addEventListener('change', function () {
          item.useCorrected = this.value === 'corrected';
          item.useCollapsed = this.value === 'collapsed';
        });
        var text = document.createElement('span');
        text.textContent = choice.text;
        label.appendChild(radio);
        label.appendChild(text);
        card.appendChild(label);
      });
      list.appendChild(card);
    });
  }

  function openCleanReview(songs, opener, options) {
    if (!document.getElementById('holyrics-review-modal')) {
      throw new Error('A janela de revisão de limpeza não está disponível nesta página.');
    }
    var reviewOptions = options || {};
    var storageKey = reviewOptions.storageKey || getCleanTokensStorageKey();
    var saved = loadCleanTokenCorrections(storageKey);
    var items = collectPresentationCleanItems(songs, saved);
    cleanReviewState = {
      songs: songs,
      reviewItems: items,
      opener: opener,
      storageKey: storageKey,
      onConfirm: reviewOptions.onConfirm
    };
    var title = document.getElementById('holyrics-review-title');
    var description = document.getElementById('holyrics-review-description');
    var confirm = document.getElementById('holyrics-review-confirm');
    if (title) title.textContent = CLEAN_REVIEW_TITLE;
    if (description) description.textContent = CLEAN_REVIEW_DESCRIPTION;
    if (confirm) confirm.textContent = CLEAN_REVIEW_CONFIRM;
    renderCleanReview(items);
    setCleanReviewOpen(true);
    if (title) title.focus();
  }

  function confirmCleanReview() {
    if (!cleanReviewState) return;
    var reviewState = cleanReviewState;
    var corrections = {};
    reviewState.reviewItems.forEach(function (item) {
      if (item.useCollapsed && item.collapsed) corrections[item.source] = item.collapsed;
      else if (item.useCorrected) corrections[item.source] = item.corrected;
    });
    if (!saveCleanTokenCorrections(corrections, reviewState.storageKey)) {
      window.alert('Não foi possível salvar as escolhas de limpeza.');
      return;
    }
    closeCleanReview();
    if (typeof reviewState.onConfirm === 'function') reviewState.onConfirm(corrections);
  }

  function getSongLinksFromIndex() {
    var content = document.getElementById('content');
    if (!content) return [];
    var anchors = content.querySelectorAll('a[href]');
    var seen = {};
    var urls = [];
    for (var i = 0; i < anchors.length; i++) {
      var href = anchors[i].getAttribute('href') || '';
      if (!/\.html/i.test(href)) continue;
      var path = href.split('?')[0];
      if (seen[path]) continue;
      seen[path] = true;
      urls.push(path);
    }
    return urls;
  }

  function parseSongPreText(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
    return { preText: pre ? (pre.textContent || '') : '' };
  }

  function startCleanTokensReview(opener) {
    if (cleanLoading || cleanReviewState) return;
    var urls = getSongLinksFromIndex();
    if (!urls.length) {
      window.alert('Nenhuma cifra encontrada no índice.');
      return;
    }
    if (window.location.protocol === 'file:') {
      window.alert('Abra o índice via servidor HTTP local (ex.: python -m http.server) para limpar.');
      return;
    }

    cleanLoading = true;
    Promise.all(urls.map(function (url) {
      return fetch(url).then(function (res) {
        if (!res.ok) throw new Error('Falha ao carregar ' + url);
        return res.text();
      });
    })).then(function (htmls) {
      var songs = htmls.map(parseSongPreText);
      openCleanReview(songs, opener);
    }).catch(function (err) {
      console.error(err);
      window.alert('Erro ao limpar: ' + (err && err.message ? err.message : String(err)));
    }).then(function () {
      cleanLoading = false;
    });
  }

  function bindCleanReviewModal() {
    var reviewModal = document.getElementById('holyrics-review-modal');
    var cancel = document.getElementById('holyrics-review-cancel');
    var confirm = document.getElementById('holyrics-review-confirm');
    if (cancel) {
      cancel.addEventListener('click', function () {
        if (!cleanReviewState) return;
        closeCleanReview();
      });
    }
    if (confirm) {
      confirm.addEventListener('click', function () {
        if (!cleanReviewState) return;
        confirmCleanReview();
      });
    }
    if (reviewModal) {
      reviewModal.addEventListener('keydown', function (event) {
        if (!cleanReviewState) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          closeCleanReview();
        }
      });
    }
  }

  function insertToggle(actions) {
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'presentation-mode-toggle';
    toggleBtn.id = 'presentation-mode-btn';
    toggleBtn.textContent = 'Modo de apresentação';
    toggleBtn.setAttribute('aria-pressed', 'false');
    toggleBtn.addEventListener('click', function () {
      saveMode(!modeOn);
      applyIndexAppearance();
      if (!modeOn && modalOpen) closeModal();
    });

    var pad = actions.querySelector('.warm-pad-toggle');
    var holyrics = actions.querySelector('.holyrics-export');
    if (pad) {
      actions.insertBefore(toggleBtn, pad);
    } else if (holyrics && holyrics.nextSibling) {
      actions.insertBefore(toggleBtn, holyrics.nextSibling);
    } else if (holyrics) {
      actions.appendChild(toggleBtn);
    } else {
      actions.insertBefore(toggleBtn, actions.firstChild);
    }
  }

  function insertPrefs(actions) {
    prefsRow = document.createElement('div');
    prefsRow.className = 'presentation-prefs';
    prefsRow.id = 'presentation-prefs';
    prefsRow.hidden = true;

    bgBtn = document.createElement('button');
    bgBtn.type = 'button';
    bgBtn.className = 'presentation-prefs-btn';
    bgBtn.textContent = 'fundo';
    bgBtn.addEventListener('click', openBgPickerModal);

    var searchPresentationBtn = document.createElement('button');
    searchPresentationBtn.type = 'button';
    searchPresentationBtn.className = 'presentation-prefs-btn';
    searchPresentationBtn.textContent = 'Letras';
    searchPresentationBtn.addEventListener('click', openBlankSearchPresentation);

    var biblePresentationBtn = document.createElement('button');
    biblePresentationBtn.type = 'button';
    biblePresentationBtn.className = 'presentation-prefs-btn';
    biblePresentationBtn.textContent = 'Bíblia';
    biblePresentationBtn.addEventListener('click', openBibleSearchPresentation);

    scrollBtn = document.createElement('button');
    scrollBtn.type = 'button';
    scrollBtn.className = 'presentation-prefs-btn';
    scrollBtn.textContent = 'rolagem';
    scrollBtn.addEventListener('click', function () {
      saveView('scroll');
      updateViewButtons();
      if (modalOpen) renderPresentation();
    });

    slideBtn = document.createElement('button');
    slideBtn.type = 'button';
    slideBtn.className = 'presentation-prefs-btn';
    slideBtn.textContent = 'slide';
    slideBtn.addEventListener('click', function () {
      saveView('slide');
      updateViewButtons();
      if (modalOpen) renderPresentation();
    });

    var bgGroup = document.createElement('div');
    bgGroup.className = 'presentation-prefs-group';
    bgGroup.appendChild(bgBtn);
    insertCleanControl(bgGroup);
    bgGroup.append(searchPresentationBtn, biblePresentationBtn);

    var viewGroup = document.createElement('div');
    viewGroup.className = 'presentation-prefs-group';
    viewGroup.append(scrollBtn, slideBtn);

    prefsRow.append(bgGroup, viewGroup);
    if (actions.nextSibling) {
      actions.parentNode.insertBefore(prefsRow, actions.nextSibling);
    } else {
      actions.parentNode.appendChild(prefsRow);
    }
    createBgPickerModal();
    createBibleUploadModal();
  }

  function createBgPickerModal() {
    if (bgPickerModal) return;
    bgPickerModal = document.createElement('div');
    bgPickerModal.className = 'presentation-bg-picker-modal';
    bgPickerModal.id = 'presentation-bg-picker-modal';
    bgPickerModal.hidden = true;

    var dialog = document.createElement('section');
    dialog.className = 'presentation-bg-picker-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'presentation-bg-picker-title');

    var title = document.createElement('h2');
    title.id = 'presentation-bg-picker-title';
    title.textContent = 'Fundo da apresentação';

    var hint = document.createElement('p');
    hint.className = 'presentation-bg-picker-hint';
    hint.textContent = 'Ajuste a imagem e o destaque da letra.';

    bgInput = document.createElement('input');
    bgInput.type = 'file';
    bgInput.accept = 'image/*';
    bgInput.className = 'presentation-bg-picker-input';
    bgInput.setAttribute('aria-label', 'Escolher imagem de fundo');
    bgInput.addEventListener('change', onBackgroundPicked);

    bgPreviewStage = document.createElement('div');
    bgPreviewStage.className = 'presentation-bg-picker-preview-stage';
    bgPreviewStage.setAttribute('aria-label', 'Prévia da letra');
    bgPreviewText = document.createElement('div');
    bgPreviewText.className = 'presentation-slide presentation-bg-picker-preview-text';
    bgPreviewText.textContent = 'Prévia da apresentação\nA letra ficará assim.';
    bgPreviewStage.appendChild(bgPreviewText);

    var highlightSettings = document.createElement('div');
    highlightSettings.className = 'presentation-bg-picker-highlight-settings';

    var colorLabel = document.createElement('label');
    colorLabel.className = 'presentation-bg-picker-setting';
    colorLabel.textContent = 'Cor do fundo da letra';
    bgHighlightColorInput = document.createElement('input');
    bgHighlightColorInput.type = 'color';
    bgHighlightColorInput.value = highlightColor;
    bgHighlightColorInput.setAttribute('aria-label', 'Cor do fundo da letra');
    bgHighlightColorInput.addEventListener('input', function () {
      highlightColor = bgHighlightColorInput.value;
      saveHighlightPreferences();
    });
    colorLabel.appendChild(bgHighlightColorInput);

    var opacityLabel = document.createElement('label');
    opacityLabel.className = 'presentation-bg-picker-setting';
    opacityLabel.appendChild(document.createTextNode('Opacidade do fundo '));
    bgHighlightOpacityValue = document.createElement('output');
    bgHighlightOpacityValue.textContent = highlightOpacity + '%';
    opacityLabel.appendChild(bgHighlightOpacityValue);
    bgHighlightOpacityInput = document.createElement('input');
    bgHighlightOpacityInput.type = 'range';
    bgHighlightOpacityInput.min = '0';
    bgHighlightOpacityInput.max = '100';
    bgHighlightOpacityInput.step = '1';
    bgHighlightOpacityInput.value = String(highlightOpacity);
    bgHighlightOpacityInput.setAttribute('aria-label', 'Opacidade do fundo da letra');
    bgHighlightOpacityInput.addEventListener('input', function () {
      highlightOpacity = parseInt(bgHighlightOpacityInput.value, 10);
      saveHighlightPreferences();
    });
    opacityLabel.appendChild(bgHighlightOpacityInput);
    highlightSettings.append(colorLabel, opacityLabel);

    bgHighlightStatus = document.createElement('p');
    bgHighlightStatus.className = 'presentation-bg-picker-status';
    bgHighlightStatus.setAttribute('role', 'status');
    bgHighlightStatus.setAttribute('aria-live', 'polite');

    var actions = document.createElement('div');
    actions.className = 'presentation-bg-picker-actions';
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'presentation-bg-picker-clear';
    clearBtn.textContent = 'Sem fundo';
    clearBtn.addEventListener('click', clearBackground);
    var defaultBtn = document.createElement('button');
    defaultBtn.type = 'button';
    defaultBtn.textContent = 'Restaurar padrão';
    defaultBtn.addEventListener('click', useDefaultBackground);
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Fechar';
    closeBtn.addEventListener('click', closeBgPickerModal);
    actions.append(clearBtn, defaultBtn, closeBtn);

    dialog.append(title, hint, bgPreviewStage, highlightSettings, bgHighlightStatus, bgInput, actions);
    bgPickerModal.appendChild(dialog);
    bgPickerModal.addEventListener('click', function (event) {
      if (event.target === bgPickerModal) closeBgPickerModal();
    });
    document.body.appendChild(bgPickerModal);
  }

  function openBgPickerModal() {
    if (!bgPickerModal) createBgPickerModal();
    bgPreviewText.textContent = strophes[currentIndex] || 'Prévia da apresentação\nA letra ficará assim.';
    applyModalBackground();
    applyHighlightBackground();
    bgHighlightStatus.textContent = '';
    bgPickerModal.hidden = false;
  }

  function closeBgPickerModal() {
    if (bgPickerModal) bgPickerModal.hidden = true;
  }

  function createBibleUploadModal() {
    if (bibleUploadModal) return;
    bibleUploadModal = document.createElement('div');
    bibleUploadModal.className = 'presentation-bible-modal';
    bibleUploadModal.hidden = true;
    bibleUploadModal.setAttribute('role', 'dialog');
    bibleUploadModal.setAttribute('aria-modal', 'true');
    bibleUploadModal.setAttribute('aria-labelledby', 'presentation-bible-title');

    var dialog = document.createElement('section');
    dialog.className = 'presentation-bible-dialog';

    var title = document.createElement('h2');
    title.id = 'presentation-bible-title';
    title.textContent = 'Carregar Bíblia';

    var hint = document.createElement('p');
    hint.textContent = 'Selecione um arquivo de Bíblia no formato Zefania XML. O arquivo ficará salvo somente neste navegador.';

    var inputLabel = document.createElement('label');
    inputLabel.className = 'presentation-bible-file-label';
    inputLabel.textContent = 'Arquivo Zefania XML';
    bibleUploadInput = document.createElement('input');
    bibleUploadInput.type = 'file';
    bibleUploadInput.accept = '.xml,text/xml,application/xml';
    bibleUploadInput.setAttribute('aria-label', 'Selecionar arquivo Zefania XML');
    bibleUploadInput.addEventListener('change', onBibleFileSelected);
    inputLabel.appendChild(bibleUploadInput);

    bibleUploadStatus = document.createElement('p');
    bibleUploadStatus.className = 'presentation-bible-upload-status';
    bibleUploadStatus.setAttribute('role', 'status');
    bibleUploadStatus.setAttribute('aria-live', 'polite');

    var actions = document.createElement('div');
    actions.className = 'presentation-bible-actions';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Fechar';
    closeBtn.addEventListener('click', closeBibleUploadModal);
    actions.appendChild(closeBtn);

    dialog.append(title, hint, inputLabel, bibleUploadStatus, actions);
    bibleUploadModal.appendChild(dialog);
    bibleUploadModal.addEventListener('click', function (event) {
      if (event.target === bibleUploadModal) closeBibleUploadModal();
    });
    document.body.appendChild(bibleUploadModal);
  }

  function openBibleUploadModal(message) {
    if (!bibleUploadModal) createBibleUploadModal();
    bibleUploadInput.value = '';
    bibleUploadStatus.textContent = message || '';
    bibleUploadModal.hidden = false;
    bibleUploadInput.focus();
  }

  function closeBibleUploadModal() {
    if (bibleUploadModal) bibleUploadModal.hidden = true;
  }

  function openBibleDatabase() {
    if (bibleDbPromise) return bibleDbPromise;
    if (!window.indexedDB) {
      return Promise.reject(new Error('Este navegador não oferece armazenamento local para a Bíblia.'));
    }
    bibleDbPromise = new Promise(function (resolve, reject) {
      var request = window.indexedDB.open('catalog-presentation-bible', 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('bible')) {
          db.createObjectStore('bible', { keyPath: 'key' });
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        bibleDbPromise = null;
        reject(request.error || new Error('Não foi possível abrir o armazenamento local da Bíblia.'));
      };
      request.onblocked = function () {
        bibleDbPromise = null;
        reject(new Error('O armazenamento da Bíblia está bloqueado por outra aba. Feche outras abas do aplicativo e tente novamente.'));
      };
    });
    return bibleDbPromise;
  }

  function readStoredBible() {
    return openBibleDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction('bible', 'readonly');
        var request = transaction.objectStore('bible').get('active');
        var record = null;
        request.onsuccess = function () {
          record = request.result || null;
        };
        transaction.oncomplete = function () {
          resolve(record);
        };
        transaction.onerror = function () {
          reject(transaction.error || new Error('Não foi possível ler a Bíblia salva neste navegador.'));
        };
        transaction.onabort = function () {
          reject(transaction.error || new Error('A leitura da Bíblia salva foi cancelada.'));
        };
      });
    });
  }

  function saveBibleXml(xml, fileName) {
    return openBibleDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction('bible', 'readwrite');
        transaction.objectStore('bible').put({
          key: 'active',
          xml: xml,
          fileName: fileName
        });
        transaction.oncomplete = resolve;
        transaction.onerror = function () {
          reject(transaction.error || new Error('Não foi possível salvar a Bíblia neste navegador.'));
        };
        transaction.onabort = function () {
          reject(transaction.error || new Error('O salvamento da Bíblia foi cancelado.'));
        };
      });
    });
  }

  function onBibleFileSelected() {
    var file = bibleUploadInput && bibleUploadInput.files && bibleUploadInput.files[0];
    if (!file) return;
    bibleUploadStatus.textContent = 'Lendo e validando o arquivo…';
    var reader = new FileReader();
    reader.onload = function () {
      var xml = typeof reader.result === 'string' ? reader.result : '';
      try {
        bibleVerses = parseZefaniaBible(xml);
      } catch (error) {
        bibleVerses = null;
        bibleUploadStatus.textContent = error.message;
        return;
      }
      saveBibleXml(xml, file.name).then(function () {
        closeBibleUploadModal();
        openBibleSearchPresentation(true);
      }).catch(function (error) {
        bibleVerses = null;
        console.error('Não foi possível salvar a Bíblia no navegador.', error);
        bibleUploadStatus.textContent = 'Não foi possível salvar o arquivo: ' + error.message;
      });
    };
    reader.onerror = function () {
      bibleUploadStatus.textContent = 'Não foi possível ler o arquivo selecionado.';
    };
    reader.readAsText(file);
  }

  function clearBackground() {
    if (bgInput) bgInput.value = '';
    bgDataUrl = '';
    try { window.localStorage.removeItem(STORAGE_BG); } catch (err) { /* ignore */ }
    bgDisabled = true;
    if (!writeStorage(STORAGE_BG_DISABLED, '1')) {
      showBgWarning('Não foi possível salvar a preferência de fundo neste navegador.');
    }
    applyModalBackground();
    closeBgPickerModal();
  }

  function useDefaultBackground() {
    if (bgInput) bgInput.value = '';
    bgDataUrl = '';
    try { window.localStorage.removeItem(STORAGE_BG); } catch (err) { /* ignore */ }
    bgDisabled = false;
    try { window.localStorage.removeItem(STORAGE_BG_DISABLED); } catch (err) { /* ignore */ }
    applyModalBackground();
    closeBgPickerModal();
  }

  function onBackgroundPicked() {
    var file = bgInput && bgInput.files && bgInput.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        saveBackground('');
        applyModalBackground();
        closeBgPickerModal();
        return;
      }
      saveBackground(dataUrl);
      applyModalBackground();
      closeBgPickerModal();
    };
    reader.onerror = function () {
      saveBackground('');
      applyModalBackground();
      showBgWarning();
      closeBgPickerModal();
    };
    reader.readAsDataURL(file);
  }

  function createModal() {
    modal = document.createElement('div');
    modal.className = 'presentation-modal';
    modal.id = 'presentation-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Apresentação');

    modalBg = document.createElement('div');
    modalBg.className = 'presentation-modal-bg';
    modalBg.setAttribute('aria-hidden', 'true');

    var escBtn = document.createElement('button');
    escBtn.type = 'button';
    escBtn.className = 'presentation-modal-esc';
    escBtn.textContent = 'ESC';
    escBtn.setAttribute('aria-label', 'Fechar apresentação');
    escBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      closeModal(false);
    });

    modalControls = document.createElement('div');
    modalControls.className = 'presentation-modal-controls';

    var blankBtn = document.createElement('button');
    blankBtn.type = 'button';
    blankBtn.className = 'presentation-modal-blank';
    blankBtn.textContent = 'Tela vazia';
    blankBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      blankPresentation = !blankPresentation;
      updateBlankButtonLabel();
      closeSearchPanel();
      renderPresentation();
    });

    var fonts = document.createElement('div');
    fonts.className = 'presentation-modal-fonts';
    var minus = document.createElement('button');
    minus.type = 'button';
    minus.textContent = '−';
    minus.setAttribute('aria-label', 'Diminuir texto');
    minus.addEventListener('click', function (event) {
      event.stopPropagation();
      saveFont(fontPercent - FONT_STEP);
      renderPresentation();
    });
    var plus = document.createElement('button');
    plus.type = 'button';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'Aumentar texto');
    plus.addEventListener('click', function (event) {
      event.stopPropagation();
      saveFont(fontPercent + FONT_STEP);
      renderPresentation();
    });
    fonts.append(minus, plus);

    searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'presentation-modal-search-toggle';
    searchBtn.textContent = '⋮';
    searchBtn.setAttribute('aria-controls', 'presentation-search-panel');
    searchBtn.setAttribute('aria-expanded', 'false');
    searchBtn.title = 'Pesquisar letras';
    searchBtn.setAttribute('aria-label', 'Abrir pesquisa de letras');
    searchBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      setSearchPanelOpen(!searchPanelOpen);
    });

    modalControls.append(blankBtn, fonts, searchBtn);
    createSearchPanel();

    stage = document.createElement('div');
    stage.className = 'presentation-stage';
    stage.addEventListener('click', onStageClick);
    stage.addEventListener('touchstart', onStageTouchStart, { passive: true });
    stage.addEventListener('touchmove', onStageTouchMove, { passive: true });
    stage.addEventListener('touchend', onStageTouchEnd, { passive: true });
    stage.addEventListener('scroll', onPresentationScroll, { passive: true });

    digitHint = document.createElement('div');
    digitHint.className = 'presentation-digit-hint';
    digitHint.hidden = true;

    bgWarning = document.createElement('div');
    bgWarning.className = 'presentation-bg-warning';
    bgWarning.hidden = true;

    modal.append(modalBg, escBtn, modalControls, searchPanel, stage, digitHint, bgWarning);
    document.body.appendChild(modal);
  }

  function createSearchPanel() {
    searchPanel = document.createElement('section');
    searchPanel.className = 'presentation-search-panel';
    searchPanel.id = 'presentation-search-panel';
    searchPanel.hidden = true;
    searchPanel.setAttribute('aria-label', 'Apresentação remota');

    var tabs = document.createElement('div');
    tabs.className = 'presentation-search-tabs';
    [
      { mode: 'remote', label: 'Remoto' },
      { mode: 'bible', label: 'Bíblia' },
      { mode: 'lyrics', label: 'Letras' }
    ].forEach(function (tab) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'presentation-search-tab';
      button.textContent = tab.label;
      button.setAttribute('aria-selected', tab.mode === searchMode ? 'true' : 'false');
      button.addEventListener('click', function () {
        if (tab.mode === 'bible') {
          openBibleSearchPresentation();
          return;
        }
        searchMode = tab.mode;
        setSearchPanelOpen(true);
      });
      searchTabButtons[tab.mode] = button;
      tabs.appendChild(button);
    });

    remoteSearchFields = document.createElement('div');
    remoteSearchFields.className = 'presentation-search-remote-fields';
    remoteSearchFields.hidden = true;

    searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'presentation-search-input';
    searchInput.placeholder = 'Pesquisar no catálogo';
    searchInput.setAttribute('aria-label', 'Pesquisar músicas');
    searchInput.addEventListener('input', updateSearchResults);

    var filters = document.createElement('div');
    filters.className = 'presentation-search-filters';

    var titleLabel = document.createElement('label');
    searchByTitleInput = document.createElement('input');
    searchByTitleInput.type = 'checkbox';
    searchByTitleInput.checked = true;
    searchByTitleInput.addEventListener('change', onSearchFilterChange);
    titleLabel.append(searchByTitleInput, document.createTextNode('Por título'));

    var contentLabel = document.createElement('label');
    searchByContentInput = document.createElement('input');
    searchByContentInput.type = 'checkbox';
    searchByContentInput.checked = false;
    searchByContentInput.addEventListener('change', onSearchFilterChange);
    contentLabel.append(searchByContentInput, document.createTextNode('Por conteúdo'));
    filters.append(titleLabel, contentLabel);

    var cleanupOptions = document.createElement('div');
    cleanupOptions.className = 'presentation-search-clean-option';
    var cleanupLabel = document.createElement('label');
    searchCleanTokensInput = document.createElement('input');
    searchCleanTokensInput.type = 'checkbox';
    searchCleanTokensInput.checked = true;
    cleanupLabel.append(
      searchCleanTokensInput,
      document.createTextNode('Ao abrir fazer limpeza de traços e underlines')
    );
    cleanupOptions.appendChild(cleanupLabel);

    searchStatus = document.createElement('p');
    searchStatus.className = 'presentation-search-status';
    searchStatus.setAttribute('role', 'status');
    searchStatus.setAttribute('aria-live', 'polite');

    searchResults = document.createElement('div');
    searchResults.className = 'presentation-search-results';

    var lyricsSearchFields = document.createElement('div');
    lyricsSearchFields.className = 'presentation-search-lyrics-fields';
    lyricsSearchFields.append(searchInput, filters, cleanupOptions, searchStatus, searchResults);

    bibleSearchInput = document.createElement('input');
    bibleSearchInput.type = 'search';
    bibleSearchInput.className = 'presentation-search-input';
    bibleSearchInput.placeholder = 'Pesquisar por palavra, livro ou referência';
    bibleSearchInput.setAttribute('aria-label', 'Pesquisar na Bíblia');
    bibleSearchInput.addEventListener('input', function () {
      selectedBibleBook = null;
      selectedBibleChapter = null;
      updateBibleSearchResults();
    });

    bibleSearchHistory = document.createElement('div');
    bibleSearchHistory.className = 'presentation-bible-history';
    bibleSearchHistory.setAttribute('aria-label', 'Histórico de endereços bíblicos');

    bibleSearchStatus = document.createElement('p');
    bibleSearchStatus.className = 'presentation-search-status';
    bibleSearchStatus.setAttribute('role', 'status');
    bibleSearchStatus.setAttribute('aria-live', 'polite');

    bibleSearchResults = document.createElement('div');
    bibleSearchResults.className = 'presentation-search-results';

    bibleReplaceBtn = document.createElement('button');
    bibleReplaceBtn.type = 'button';
    bibleReplaceBtn.className = 'presentation-bible-replace';
    bibleReplaceBtn.textContent = 'Selecionar outro arquivo';
    bibleReplaceBtn.addEventListener('click', function () {
      openBibleUploadModal('');
    });

    var bibleSearchFields = document.createElement('div');
    bibleSearchFields.className = 'presentation-search-bible-fields';
    bibleSearchFields.hidden = true;
    bibleSearchFields.append(
      bibleSearchHistory,
      bibleSearchInput,
      bibleSearchStatus,
      bibleSearchResults,
      bibleReplaceBtn
    );

    searchPanel.append(tabs, remoteSearchFields, bibleSearchFields, lyricsSearchFields);
    renderBibleHistory();
    window.dispatchEvent(new CustomEvent('presentationRemotePanelReady', {
      detail: { container: remoteSearchFields }
    }));
  }

  function setSearchPanelOpen(open) {
    searchPanelOpen = !!open;
    if (searchPanel) searchPanel.hidden = !searchPanelOpen;
    if (searchPanel) {
      searchPanel.setAttribute('aria-label',
        searchMode === 'remote' ? 'Apresentação remota' :
          (searchMode === 'bible' ? 'Pesquisar na Bíblia carregada' : 'Pesquisar letras'));
    }
    if (searchBtn) {
      searchBtn.setAttribute('aria-expanded', searchPanelOpen ? 'true' : 'false');
      searchBtn.title = searchPanelOpen ? 'Fechar menu da apresentação' : 'Abrir menu da apresentação';
      searchBtn.setAttribute('aria-label',
        searchPanelOpen ? 'Fechar menu da apresentação' : 'Abrir menu da apresentação');
    }
    if (modalControls) modalControls.classList.toggle('is-open', searchPanelOpen);
    if (searchPanelOpen) {
      var lyricsFields = searchPanel.querySelector('.presentation-search-lyrics-fields');
      var bibleFields = searchPanel.querySelector('.presentation-search-bible-fields');
      remoteSearchFields.hidden = searchMode !== 'remote';
      lyricsFields.hidden = searchMode !== 'lyrics';
      bibleFields.hidden = searchMode !== 'bible';
      Object.keys(searchTabButtons).forEach(function (mode) {
        searchTabButtons[mode].setAttribute('aria-selected', mode === searchMode ? 'true' : 'false');
      });
      if (searchMode === 'bible') {
        updateBibleSearchResults();
        bibleSearchInput.focus();
      } else if (searchMode === 'lyrics') {
        updateSearchResults();
        searchInput.focus();
      }
    }
  }

  function closeSearchPanel() {
    if (searchPanelOpen) setSearchPanelOpen(false);
  }

  function openRemotePanel() {
    if (!modalOpen) openModal(false, false);
    searchMode = 'remote';
    setSearchPanelOpen(true);
  }

  function onSearchFilterChange(event) {
    if (!searchByTitleInput.checked && !searchByContentInput.checked) {
      event.target.checked = true;
      return;
    }
    updateSearchResults();
  }

  function normalizeSearchText(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  var ZEFANIA_BOOK_NAMES = [
    'Gênesis', 'Êxodo', 'Levítico', 'Números', 'Deuteronômio',
    'Josué', 'Juízes', 'Rute', '1 Samuel', '2 Samuel',
    '1 Reis', '2 Reis', '1 Crônicas', '2 Crônicas', 'Esdras',
    'Neemias', 'Ester', 'Jó', 'Salmos', 'Provérbios',
    'Eclesiastes', 'Cânticos', 'Isaías', 'Jeremias', 'Lamentações',
    'Ezequiel', 'Daniel', 'Oseias', 'Joel', 'Amós',
    'Obadias', 'Jonas', 'Miqueias', 'Naum', 'Habacuque',
    'Sofonias', 'Ageu', 'Zacarias', 'Malaquias', 'Mateus',
    'Marcos', 'Lucas', 'João', 'Atos', 'Romanos',
    '1 Coríntios', '2 Coríntios', 'Gálatas', 'Efésios', 'Filipenses',
    'Colossenses', '1 Tessalonicenses', '2 Tessalonicenses', '1 Timóteo', '2 Timóteo',
    'Tito', 'Filemom', 'Hebreus', 'Tiago', '1 Pedro',
    '2 Pedro', '1 João', '2 João', '3 João', 'Judas', 'Apocalipse'
  ];

  var BIBLE_BOOK_ABBREVIATIONS = [
    'Gn', 'Êx', 'Lv', 'Nm', 'Dt', 'Js', 'Jz', 'Rt', '1Sm', '2Sm',
    '1Rs', '2Rs', '1Cr', '2Cr', 'Ed', 'Ne', 'Et', 'Jó', 'Sl', 'Pv',
    'Ec', 'Ct', 'Is', 'Jr', 'Lm', 'Ez', 'Dn', 'Os', 'Jl', 'Am',
    'Ob', 'Jn', 'Mq', 'Na', 'Hc', 'Sf', 'Ag', 'Zc', 'Ml', 'Mt',
    'Mc', 'Lc', 'Jo', 'At', 'Rm', '1Co', '2Co', 'Gl', 'Ef', 'Fp',
    'Cl', '1Ts', '2Ts', '1Tm', '2Tm', 'Tt', 'Fm', 'Hb', 'Tg', '1Pe',
    '2Pe', '1Jo', '2Jo', '3Jo', 'Jd', 'Ap'
  ];

  function getBibleBookAbbreviation(bookName) {
    var index = ZEFANIA_BOOK_NAMES.findIndex(function (name) {
      return normalizeSearchText(name) === normalizeSearchText(bookName);
    });
    if (index >= 0) return BIBLE_BOOK_ABBREVIATIONS[index];
    return String(bookName || '').split(/\s+/).map(function (part) {
      return part.charAt(0);
    }).join('');
  }

  function getBibleBooks(verses) {
    var books = [];
    verses.forEach(function (verse) {
      var book = books.find(function (item) {
        return normalizeSearchText(item.name) === normalizeSearchText(verse.book);
      });
      if (!book) {
        book = {
          name: verse.book,
          abbreviation: getBibleBookAbbreviation(verse.book),
          chapters: []
        };
        books.push(book);
      }
      var chapter = book.chapters.find(function (item) {
        return item.number === verse.chapter;
      });
      if (!chapter) {
        chapter = { number: verse.chapter, verses: [] };
        book.chapters.push(chapter);
      }
      if (chapter.verses.indexOf(verse.verse) < 0) chapter.verses.push(verse.verse);
    });
    return books;
  }

  function getZefaniaChildren(parent, name) {
    return Array.prototype.filter.call(parent.children || [], function (child) {
      return String(child.localName || child.nodeName).toUpperCase() === name;
    });
  }

  function parseZefaniaBible(xml) {
    var doc = new DOMParser().parseFromString(String(xml || ''), 'application/xml');
    var root = doc.documentElement;
    if (!root || String(root.localName || root.nodeName).toUpperCase() !== 'XMLBIBLE' ||
        doc.getElementsByTagName('parsererror').length) {
      throw new Error('O arquivo não é um XML Zefania válido.');
    }

    var books = getZefaniaChildren(root, 'BIBLEBOOK');
    if (!books.length) throw new Error('O XML Zefania não contém livros da Bíblia.');

    var verses = [];
    books.forEach(function (book, bookIndex) {
      var bookNumber = parseInt(book.getAttribute('bnumber'), 10) || bookIndex + 1;
      var bookName = book.getAttribute('bname') || book.getAttribute('bsname') ||
        ZEFANIA_BOOK_NAMES[bookNumber - 1] || ('Livro ' + bookNumber);
      getZefaniaChildren(book, 'CHAPTER').forEach(function (chapter, chapterIndex) {
        var chapterNumber = parseInt(chapter.getAttribute('cnumber'), 10) || chapterIndex + 1;
        getZefaniaChildren(chapter, 'VERS').forEach(function (verse, verseIndex) {
          var text = String(verse.textContent || '').trim();
          if (!text) return;
          var verseNumber = parseInt(verse.getAttribute('vnumber'), 10) || verseIndex + 1;
          verses.push({
            book: bookName,
            chapter: chapterNumber,
            verse: verseNumber,
            reference: bookName + ' ' + chapterNumber + ':' + verseNumber,
            text: text
          });
        });
      });
    });
    if (!verses.length) throw new Error('O XML Zefania não contém versículos.');
    return verses;
  }

  function matchesBibleVerse(verse, query) {
    var normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) return false;
    return normalizeSearchText(verse.reference).indexOf(normalizedQuery) !== -1 ||
      normalizeSearchText(
        getBibleBookAbbreviation(verse.book) + ' ' + verse.chapter + ':' + verse.verse
      ).indexOf(normalizedQuery) !== -1 ||
      normalizeSearchText(verse.text).indexOf(normalizedQuery) !== -1;
  }

  function matchesCatalogSong(song, query, byTitle, byContent) {
    var normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) return false;
    return (byTitle && normalizeSearchText(song.title).indexOf(normalizedQuery) !== -1) ||
      (byContent && normalizeSearchText(song.searchContent).indexOf(normalizedQuery) !== -1);
  }

  function selectBibleVerseForPresentation(verse) {
    var selectedIndex = bibleVerses.indexOf(verse);
    if (selectedIndex < 0) {
      throw new Error('O versículo selecionado não pertence à Bíblia carregada.');
    }
    strophes = bibleVerses.map(function (bibleVerse) {
      return bibleVerse.reference + '\n' + bibleVerse.text;
    });
    currentIndex = selectedIndex;
    blankPresentation = false;
    updateBlankButtonLabel();
    biblePresentation = true;
    presentationErrorMessage = '';
    selectedBibleBook = bibleBooks.find(function (book) {
      return normalizeSearchText(book.name) === normalizeSearchText(verse.book);
    }) || null;
    selectedBibleChapter = verse.chapter;
    if (bibleSearchInput) {
      bibleSearchInput.value = verse.book + ' ' + verse.chapter + ':';
    }
    bibleHistory = [verse].concat(bibleHistory.filter(function (item) {
      return item.reference !== verse.reference;
    })).slice(0, 30);
    persistBibleHistory();
    renderBibleHistory();
    var chapterRange = getBibleChapterRange(selectedIndex);
    broadcastLocalPresentation({
      action: 'bible',
      raw: strophes.slice(chapterRange.start, chapterRange.end + 1).join('\n\n'),
      title: verse.reference,
      index: selectedIndex - chapterRange.start,
      viewMode: viewMode
    });
    closeSearchPanel();
    renderPresentation();
  }

  function broadcastLocalPresentation(command) {
    window.dispatchEvent(new CustomEvent('presentationRemoteLocalCommand', { detail: command }));
  }

  function persistBibleHistory() {
    var historySaved = writeStorage(STORAGE_BIBLE_HISTORY, JSON.stringify(bibleHistory.map(function (item) {
      return item.reference;
    })));
    if (!historySaved) {
      console.warn('Não foi possível salvar o histórico bíblico neste navegador.');
    }
  }

  function updateBlankButtonLabel() {
    if (!modal) return;
    var blankBtn = modal.querySelector('.presentation-modal-blank');
    if (blankBtn) blankBtn.textContent = blankPresentation ? 'Mostrar texto' : 'Tela vazia';
    if (modalControls) modalControls.classList.toggle('is-blank', blankPresentation);
  }

  function formatBibleReference(verse) {
    return getBibleBookAbbreviation(verse.book) + ' ' + verse.chapter + ':' + verse.verse;
  }

  function restoreBibleHistory(verses, storedReferences) {
    var references;
    try {
      references = JSON.parse(storedReferences || '[]');
    } catch (error) {
      console.warn('Não foi possível restaurar o histórico bíblico salvo.', error);
      return [];
    }
    if (!Array.isArray(references)) return [];
    var history = [];
    references.forEach(function (reference) {
      if (typeof reference !== 'string') return;
      var verse = verses.find(function (item) {
        return item.reference === reference;
      });
      if (verse && !history.some(function (item) {
        return item.reference === reference;
      })) {
        history.push(verse);
      }
    });
    return history.slice(0, 30);
  }

  function renderBibleHistory() {
    if (!bibleSearchHistory) return;
    bibleSearchHistory.replaceChildren();
    if (!bibleHistory.length) return;
    var heading = document.createElement('span');
    heading.className = 'presentation-bible-history-heading';
    heading.textContent = 'Histórico';
    bibleSearchHistory.appendChild(heading);
    var items = document.createElement('div');
    items.className = 'presentation-bible-history-items';
    bibleHistory.forEach(function (verse) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'presentation-search-result presentation-bible-history-item';
      button.textContent = formatBibleReference(verse);
      button.title = verse.reference;
      button.addEventListener('click', function () {
        selectBibleVerseForPresentation(verse);
      });
      items.appendChild(button);
    });
    bibleSearchHistory.appendChild(items);
  }

  function renderBibleNumberGrid(numbers, label, onSelect, onBack) {
    var heading = document.createElement('p');
    heading.className = 'presentation-bible-picker-heading';
    var title = document.createElement('span');
    title.textContent = label;
    heading.appendChild(title);
    if (onBack) {
      var backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'presentation-bible-picker-back';
      backBtn.textContent = '← Capítulos';
      backBtn.setAttribute('aria-label', 'Voltar para selecionar outro capítulo');
      backBtn.addEventListener('click', onBack);
      heading.appendChild(backBtn);
    }
    bibleSearchResults.appendChild(heading);
    var grid = document.createElement('div');
    grid.className = 'presentation-bible-number-grid';
    numbers.forEach(function (number) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'presentation-bible-number';
      button.textContent = String(number);
      button.addEventListener('click', function () {
        onSelect(number);
      });
      grid.appendChild(button);
    });
    bibleSearchResults.appendChild(grid);
  }

  function renderBibleBookPicker(query) {
    bibleSearchResults.replaceChildren();
    if (selectedBibleBook && selectedBibleChapter !== null) {
      var chapter = selectedBibleBook.chapters.find(function (item) {
        return item.number === selectedBibleChapter;
      });
      if (chapter) {
        renderBibleNumberGrid(
          chapter.verses,
          selectedBibleBook.name + ' ' + chapter.number,
          function (verseNumber) {
            var verse = bibleVerses.find(function (item) {
              return normalizeSearchText(item.book) === normalizeSearchText(selectedBibleBook.name) &&
                item.chapter === selectedBibleChapter && item.verse === verseNumber;
            });
            if (verse) selectBibleVerseForPresentation(verse);
          },
          function () {
            selectedBibleChapter = null;
            bibleSearchInput.value = selectedBibleBook.name;
            renderBibleBookPicker('');
          }
        );
        return;
      }
    }

    if (selectedBibleBook) {
      renderBibleNumberGrid(
        selectedBibleBook.chapters.map(function (chapter) { return chapter.number; }),
        'Capítulos de ' + selectedBibleBook.name,
        function (chapterNumber) {
          selectedBibleChapter = chapterNumber;
          bibleSearchInput.value = selectedBibleBook.name + ' ' + chapterNumber + ':';
          renderBibleBookPicker('');
        }
      );
      return;
    }

    var normalizedQuery = normalizeSearchText(query);
    var matches = bibleBooks.filter(function (book) {
      return normalizeSearchText(book.name).indexOf(normalizedQuery) === 0 ||
        normalizeSearchText(book.abbreviation).indexOf(normalizedQuery) === 0;
    });
    matches.forEach(function (book) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'presentation-search-result';
      button.textContent = book.name + ' (' + book.abbreviation + ')';
      button.addEventListener('click', function () {
        selectedBibleBook = book;
        selectedBibleChapter = null;
        bibleSearchInput.value = book.name;
        bibleSearchStatus.textContent = '';
        renderBibleBookPicker('');
      });
      bibleSearchResults.appendChild(button);
    });
    bibleSearchStatus.textContent = matches.length
      ? 'Selecione um livro para ver os capítulos.'
      : '';
  }

  function renderBibleSearchMatches(verses, query) {
    bibleSearchResults.replaceChildren();
    var matches = verses.filter(function (verse) {
      return matchesBibleVerse(verse, query);
    });
    var visibleMatches = matches.slice(0, 100);
    visibleMatches.forEach(function (verse) {
      var result = document.createElement('button');
      result.type = 'button';
      result.className = 'presentation-search-result';
      var reference = document.createElement('span');
      reference.textContent = verse.reference;
      var text = document.createElement('small');
      text.textContent = verse.text;
      result.append(reference, text);
      result.addEventListener('click', function () {
        selectBibleVerseForPresentation(verse);
      });
      bibleSearchResults.appendChild(result);
    });

    if (!matches.length) {
      var empty = document.createElement('p');
      empty.className = 'presentation-search-empty';
      empty.textContent = 'Nenhum versículo encontrado.';
      bibleSearchResults.appendChild(empty);
    }
    return matches.length;
  }

  function updateBibleSearchResults() {
    if (!bibleSearchInput || !searchPanelOpen || searchMode !== 'bible') return;
    bibleSearchResults.replaceChildren();
    if (!bibleVerses) {
      bibleSearchStatus.textContent = 'Carregue um arquivo Zefania XML para pesquisar.';
      return;
    }
    var query = bibleSearchInput.value;
    if (!normalizeSearchText(query)) {
      bibleSearchStatus.textContent = 'Digite uma palavra, nome de livro ou referência.';
      return;
    }
    if (selectedBibleBook && selectedBibleChapter !== null &&
        normalizeSearchText(query) === normalizeSearchText(
          selectedBibleBook.name + ' ' + selectedBibleChapter + ':'
        )) {
      renderBibleBookPicker(query);
      return;
    }
    if (selectedBibleBook && normalizeSearchText(query) === normalizeSearchText(selectedBibleBook.name)) {
      renderBibleBookPicker(query);
      return;
    }
    if (/^[^\d:]+$/.test(query.trim()) && normalizeSearchText(query).length >= 2) {
      var matchingBooks = bibleBooks.filter(function (book) {
        return normalizeSearchText(book.name).indexOf(normalizeSearchText(query)) === 0 ||
          normalizeSearchText(book.abbreviation).indexOf(normalizeSearchText(query)) === 0;
      });
      if (matchingBooks.length) {
        renderBibleBookPicker(query);
        return;
      }
    }
    var count = renderBibleSearchMatches(bibleVerses, query);
    bibleSearchStatus.textContent = count > 100
      ? 'Exibindo 100 de ' + count + ' versículos encontrados.'
      : '';
  }

  function openBibleSearchPresentation(alreadyLoaded) {
    searchMode = 'bible';
    function showBibleSearch() {
      bibleBooks = getBibleBooks(bibleVerses);
      selectedBibleBook = null;
      selectedBibleChapter = null;
      bibleHistory = restoreBibleHistory(
        bibleVerses,
        readStorage(STORAGE_BIBLE_HISTORY, '[]')
      );
      if (bibleSearchInput) bibleSearchInput.value = '';
      renderBibleHistory();
      if (!modalOpen) openModal(false);
      setSearchPanelOpen(true);
    }

    if (alreadyLoaded && bibleVerses) {
      showBibleSearch();
      return;
    }
    readStoredBible().then(function (record) {
      if (!record || typeof record.xml !== 'string') {
        openBibleUploadModal('');
        return;
      }
      bibleVerses = parseZefaniaBible(record.xml);
      bibleBooks = getBibleBooks(bibleVerses);
      showBibleSearch();
    }).catch(function (error) {
      console.error('Não foi possível carregar a Bíblia salva neste navegador.', error);
      openBibleUploadModal('Não foi possível carregar a Bíblia salva: ' + error.message);
    });
  }

  function getCatalogRootUrl() {
    return new URL('../', scriptUrl).href;
  }

  function loadCatalog() {
    if (catalogPromise) return catalogPromise;
    catalogPromise = fetch(new URL(CATALOG_URL, scriptUrl).href, { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Erro HTTP ' + response.status);
        return response.json();
      })
      .then(function (catalog) {
        if (!catalog || !Array.isArray(catalog.folders)) {
          throw new Error('Formato inválido do catálogo.');
        }
        var songs = [];
        catalog.folders.forEach(function (folder) {
          if (!folder || !Array.isArray(folder.songs)) return;
          folder.songs.forEach(function (song) {
            if (!song || typeof song.title !== 'string' || typeof song.path !== 'string') return;
            songs.push({
              title: song.title,
              path: song.path,
              folderName: folder.name || '',
              searchContent: '',
              searchContentAvailable: false,
              searchContentLoaded: false
            });
          });
        });
        if (!songs.length) throw new Error('O catálogo não contém músicas.');
        catalogSongs = songs;
        return songs;
      })
      .catch(function (error) {
        catalogPromise = null;
        throw error;
      });
    return catalogPromise;
  }

  function fetchCatalogSongContent(song) {
    var path = song.path.split('/').map(encodeURIComponent).join('/');
    var url = new URL(path, getCatalogRootUrl()).href;
    return fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Erro HTTP ' + response.status);
        return response.text();
      })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
        song.searchContent = pre ? (pre.textContent || '') : '';
        song.searchContentAvailable = true;
        song.searchContentLoaded = true;
        return true;
      })
      .catch(function () {
        song.searchContent = '';
        song.searchContentAvailable = false;
        song.searchContentLoaded = true;
        return false;
      });
  }

  function loadCatalogSongContents(songs) {
    if (catalogContentPromise) return catalogContentPromise;
    var nextIndex = 0;
    var failures = 0;

    function worker() {
      if (nextIndex >= songs.length) return Promise.resolve();
      var song = songs[nextIndex++];
      var load = song.searchContentLoaded
        ? Promise.resolve(song.searchContentAvailable)
        : fetchCatalogSongContent(song);
      return load.then(function (loaded) {
        if (!loaded) failures += 1;
        return worker();
      });
    }

    var workers = [];
    for (var i = 0; i < Math.min(8, songs.length); i++) workers.push(worker());
    catalogContentPromise = Promise.all(workers).then(function () {
      return failures;
    });
    return catalogContentPromise;
  }

  function renderSearchMatches(songs, query, byTitle, byContent) {
    searchResults.replaceChildren();
    var matches = songs.filter(function (song) {
      return matchesCatalogSong(song, query, byTitle, byContent);
    });
    matches.forEach(function (song) {
      var result = document.createElement('button');
      result.type = 'button';
      result.className = 'presentation-search-result';
      var title = document.createElement('span');
      title.textContent = song.title;
      result.appendChild(title);
      if (song.folderName) {
        var folder = document.createElement('small');
        folder.textContent = song.folderName;
        result.appendChild(folder);
      }
      result.addEventListener('click', function () {
        loadSearchResult(song);
      });
      searchResults.appendChild(result);
    });
    if (!matches.length) {
      var empty = document.createElement('p');
      empty.className = 'presentation-search-empty';
      empty.textContent = 'Nenhuma música encontrada.';
      searchResults.appendChild(empty);
    }
    return matches.length;
  }

  function updateSearchResults() {
    if (!searchInput || !searchPanelOpen) return;
    var requestId = ++searchRequestId;
    var query = searchInput.value;
    var byTitle = searchByTitleInput.checked;
    var byContent = searchByContentInput.checked;
    searchResults.replaceChildren();
    if (!normalizeSearchText(query)) {
      searchStatus.textContent = 'Digite para pesquisar no catálogo.';
      return;
    }

    searchStatus.textContent = 'Carregando catálogo…';
    loadCatalog().then(function (songs) {
      if (requestId !== searchRequestId || !searchPanelOpen) return;
      catalogSongs = songs;
      if (byTitle) renderSearchMatches(songs, query, true, false);
      else searchResults.replaceChildren();

      if (!byContent) {
        if (!byTitle) {
          searchStatus.textContent = 'Selecione ao menos um filtro de pesquisa.';
          return;
        }
        if (!searchResults.childNodes.length) {
          var noMatches = document.createElement('p');
          noMatches.className = 'presentation-search-empty';
          noMatches.textContent = 'Nenhuma música encontrada.';
          searchResults.appendChild(noMatches);
        }
        searchStatus.textContent = '';
        return;
      }

      searchStatus.textContent = 'Pesquisando no conteúdo das músicas…';
      loadCatalogSongContents(songs).then(function (failures) {
        if (requestId !== searchRequestId || !searchPanelOpen) return;
        renderSearchMatches(songs, query, byTitle, true);
        searchStatus.textContent = failures
          ? 'Não foi possível pesquisar o conteúdo de ' + failures + ' música(s).'
          : '';
      });
    }).catch(function (error) {
      if (requestId !== searchRequestId || !searchPanelOpen) return;
      console.error('Não foi possível carregar o catálogo para pesquisa.', error);
      searchStatus.textContent = 'Não foi possível carregar o catálogo: ' + error.message;
    });
  }

  function openBlankSearchPresentation() {
    searchMode = 'lyrics';
    blankPresentation = true;
    biblePresentation = false;
    presentationErrorMessage = '';
    strophes = [];
    currentIndex = 0;
    if (searchInput) searchInput.value = '';
    if (searchByTitleInput) searchByTitleInput.checked = true;
    if (searchByContentInput) searchByContentInput.checked = false;
    if (searchCleanTokensInput) searchCleanTokensInput.checked = true;
    openModal(true);
  }

  function loadSearchResult(song) {
    if (searchCleanTokensInput && searchCleanTokensInput.checked) {
      startSearchSongCleanReview(song);
      return;
    }
    var path = song.path.split('/').map(encodeURIComponent).join('/');
    loadPresentationSong(new URL(path, getCatalogRootUrl()).href, song.title, false);
  }

  function startSearchSongCleanReview(song) {
    if (cleanLoading || cleanReviewState) return;
    if (window.location.protocol === 'file:') {
      searchStatus.textContent = 'Abra o índice via servidor HTTP local para limpar a música.';
      return;
    }

    cleanLoading = true;
    var loadId = ++presentationLoadId;
    var path = song.path.split('/').map(encodeURIComponent).join('/');
    var fetchUrl = new URL(path, getCatalogRootUrl());
    fetchUrl.searchParams.set('_presentation', String(Date.now()));
    searchStatus.textContent = 'Carregando “' + song.title + '” para limpeza…';

    fetch(fetchUrl.href, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Erro HTTP ' + response.status);
        return response.text();
      })
      .then(function (html) {
        if (loadId !== presentationLoadId) return;
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
        var raw = pre ? (pre.textContent || '') : '';
        var title = extractTitleFromDoc(doc, song.title);
        openCleanReview([{ preText: raw }], searchBtn, {
          storageKey: getSongCleanTokensStorageKey(song.path),
          onConfirm: function (corrections) {
            if (loadId !== presentationLoadId) return;
            setPresentationSong(raw, title, corrections);
            closeSearchPanel();
            if (searchStatus) searchStatus.textContent = '';
            renderPresentation();
          }
        });
        searchStatus.textContent = '';
      })
      .catch(function (error) {
        if (loadId !== presentationLoadId) return;
        console.error('Não foi possível abrir a revisão da música.', error);
        searchStatus.textContent = 'Não foi possível preparar a limpeza de “' + song.title + '”: ' + error.message;
      })
      .then(function () {
        if (loadId === presentationLoadId) cleanLoading = false;
      });
  }

  function onStageTouchStart(event) {
    touchMoved = false;
    var touch = event.touches && event.touches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  }

  function onStageTouchMove(event) {
    var touch = event.touches && event.touches[0];
    if (!touch) return;
    if (
      Math.abs(touch.clientX - touchStartX) > 10 ||
      Math.abs(touch.clientY - touchStartY) > 10
    ) {
      touchMoved = true;
    }
  }

  function onStageTouchEnd() {
    // touchMoved é consumido no próximo click sintético
  }

  function onStageClick(event) {
    if (!modalOpen) return;
    if (touchMoved) {
      touchMoved = false;
      return;
    }
    if (event.target.closest && (
      event.target.closest('.presentation-modal-esc') ||
      event.target.closest('.presentation-modal-fonts')
    )) return;
    if (viewMode === 'scroll') {
      var block = event.target.closest && event.target.closest('.presentation-scroll-block');
      if (block && stage.contains(block)) {
        var clickedIndex = parseInt(block.getAttribute('data-index'), 10);
        if (isFinite(clickedIndex)) {
          goToIndex(clickedIndex);
          return;
        }
      }
    }
    var rect = modal.getBoundingClientRect();
    var mid = rect.left + rect.width / 2;
    if (event.clientX < mid) goRelative(-1);
    else goRelative(1);
  }

  function applyModalBackground() {
    var backgroundUrl = bgDataUrl || (bgDisabled ? '' : DEFAULT_BG_URL);
    var backgroundImage = backgroundUrl
      ? 'url("' + backgroundUrl.replace(/"/g, '\\"') + '")'
      : 'none';
    if (modalBg) modalBg.style.backgroundImage = backgroundImage;
    if (bgPreviewStage) bgPreviewStage.style.backgroundImage = backgroundImage;
  }

  function normalizeTitle(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function titlesMatch(block, title) {
    var a = normalizeTitle(block).toLowerCase();
    var b = normalizeTitle(title).toLowerCase();
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.indexOf(b + ' —') === 0 || a.indexOf(b + ' -') === 0) return true;
    return false;
  }

  function cleanVerseLine(line) {
    return stripInvisibleChars(line)
      .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
      .replace(/^\s+|\s+$/g, '')
      .replace(/ {2,}/g, ' ');
  }

  function filterStropheLines(lines) {
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (isBlankLine(line)) continue;
      if (isChordLine(line)) continue;
      if (isBracketLine(line)) continue;
      var cleaned = cleanVerseLine(line);
      if (!cleaned) continue;
      kept.push(cleaned);
    }
    return kept;
  }

  function parsePresentableStrophes(rawText, title) {
    var text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var lines = text.split('\n');
    var blocks = [];
    var current = [];

    function flush() {
      var filtered = filterStropheLines(current);
      current = [];
      if (filtered.length) blocks.push(filtered.join('\n'));
    }

    for (var i = 0; i < lines.length; i++) {
      // Linha só com ZWSP/espaço conta como separador de estrofe
      if (isBlankLine(lines[i])) flush();
      else current.push(lines[i]);
    }
    flush();

    var cleanTitle = normalizeTitle(title);
    if (cleanTitle) {
      if (!blocks.length || !titlesMatch(blocks[0], cleanTitle)) {
        blocks.unshift(cleanTitle);
      }
    }
    return blocks;
  }

  function extractTitleFromDoc(doc, fallback) {
    var titleEl = doc.querySelector('.holyrics-title');
    if (titleEl && normalizeTitle(titleEl.textContent)) {
      return normalizeTitle(titleEl.textContent);
    }
    var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
    if (pre) {
      var preLines = String(pre.textContent || '').split(/\r?\n/);
      var first = '';
      for (var i = 0; i < preLines.length; i++) {
        if (normalizeTitle(preLines[i])) {
          first = preLines[i];
          break;
        }
      }
      if (first) {
        var cut = first.split(/\s+[—–-]\s+/);
        if (cut[0] && normalizeTitle(cut[0])) return normalizeTitle(cut[0]);
        return normalizeTitle(first);
      }
    }
    return normalizeTitle(fallback);
  }

  function isSongLink(anchor) {
    if (!anchor || anchor.tagName !== 'A') return false;
    if (anchor.classList.contains('capo-btn')) return false;
    var href = anchor.getAttribute('href') || '';
    var path = href.split('#')[0].split('?')[0];
    if (!/\.html?$/i.test(path)) return false;
    if (/index\.html?$/i.test(path)) return false;
    if (/^https?:\/\//i.test(path) && path.indexOf(window.location.origin) !== 0) return false;
    return true;
  }

  function resolveSongUrl(anchor) {
    return new URL(anchor.getAttribute('href'), window.location.href).href;
  }

  function fitElement(el) {
    if (!el) return;
    var size = preferredFontPx();
    el.style.fontSize = size + 'px';
    var guard = 60;
    while (
      guard-- > 0 &&
      size > 14 &&
      (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
    ) {
      size -= 2;
      el.style.fontSize = size + 'px';
    }
  }

  function fitScrollBlock(block) {
    if (!block || !stage) return;
    var size = preferredFontPx();
    block.style.fontSize = size + 'px';
    var usable = Math.max(120, stage.clientHeight - 36);
    var guard = 60;
    while (guard-- > 0 && size > 14 && block.scrollHeight > usable) {
      size -= 2;
      block.style.fontSize = size + 'px';
    }
  }

  function getScrollBlocks() {
    if (!stage) return [];
    return stage.querySelectorAll('.presentation-scroll-block');
  }

  function focusScrollStrophe(smooth) {
    var blocks = getScrollBlocks();
    if (!blocks.length) return;
    var target = null;
    for (var i = 0; i < blocks.length; i++) {
      var isCurrent = parseInt(blocks[i].getAttribute('data-index'), 10) === currentIndex;
      blocks[i].classList.toggle('is-current', isCurrent);
      if (isCurrent) target = blocks[i];
    }
    if (!target) return;
    fitScrollBlock(target);
    window.requestAnimationFrame(function () {
      target.scrollIntoView({
        block: 'center',
        behavior: smooth ? 'smooth' : 'auto'
      });
    });
  }

  var remoteScrollSyncFrame = 0;
  function onPresentationScroll() {
    if (viewMode !== 'scroll' || remoteScrollSyncFrame) return;
    remoteScrollSyncFrame = window.requestAnimationFrame(function () {
      remoteScrollSyncFrame = 0;
      var maxScroll = stage.scrollHeight - stage.clientHeight;
      broadcastLocalPresentation({
        action: 'scroll',
        position: maxScroll > 0 ? stage.scrollTop / maxScroll : 0
      });
    });
  }

  function getBibleChapterRange(index) {
    var verse = bibleVerses[index];
    var start = index;
    var end = index;
    while (start > 0) {
      var previous = bibleVerses[start - 1];
      if (previous.book !== verse.book || previous.chapter !== verse.chapter) break;
      start -= 1;
    }
    while (end + 1 < bibleVerses.length) {
      var next = bibleVerses[end + 1];
      if (next.book !== verse.book || next.chapter !== verse.chapter) break;
      end += 1;
    }
    return { start: start, end: end };
  }

  function renderPresentation() {
    if (!stage) return;
    stage.classList.toggle('is-scroll', viewMode === 'scroll');
    stage.replaceChildren();

    if (blankPresentation) return;

    if (!strophes.length) {
      var empty = document.createElement('p');
      empty.className = 'presentation-empty';
      empty.textContent = presentationErrorMessage || EMPTY_MESSAGE;
      stage.appendChild(empty);
      return;
    }

    currentIndex = Math.max(0, Math.min(currentIndex, strophes.length - 1));

    if (viewMode === 'scroll') {
      var startIndex = 0;
      var endIndex = strophes.length - 1;
      if (biblePresentation && bibleVerses) {
        var chapterRange = getBibleChapterRange(currentIndex);
        startIndex = chapterRange.start;
        endIndex = chapterRange.end;
      }
      var flow = document.createElement('div');
      flow.className = 'presentation-scroll-flow';
      for (var i = startIndex; i <= endIndex; i++) {
        var block = document.createElement('div');
        block.className = 'presentation-scroll-block';
        block.dataset.index = String(i);
        block.textContent = strophes[i];
        block.style.fontSize = preferredFontPx() + 'px';
        flow.appendChild(block);
      }
      stage.appendChild(flow);
      focusScrollStrophe(false);
      return;
    }

    var slide = document.createElement('div');
    slide.className = 'presentation-slide';
    slide.textContent = strophes[currentIndex];
    stage.appendChild(slide);
    window.requestAnimationFrame(function () { fitElement(slide); });
  }

  function updateDigitHint() {
    if (!digitHint) return;
    if (!digitBuffer) {
      digitHint.hidden = true;
      digitHint.textContent = '';
      return;
    }
    digitHint.hidden = false;
    digitHint.textContent = digitBuffer;
  }

  function navigateToIndex(index, smoothScroll) {
    if (!strophes.length) return;
    var next = Math.max(0, Math.min(index, strophes.length - 1));
    if (next === currentIndex) return;
    if (biblePresentation && bibleVerses) {
      var previousVerse = bibleVerses[currentIndex];
      currentIndex = next;
      var nextVerse = bibleVerses[currentIndex];
      var chapterChanged = previousVerse.book !== nextVerse.book ||
        previousVerse.chapter !== nextVerse.chapter;
      var chapterRange = getBibleChapterRange(currentIndex);
      if (viewMode === 'scroll') {
        if (chapterChanged) renderPresentation();
        else focusScrollStrophe(!!smoothScroll);
      } else {
        renderPresentation();
      }
      if (chapterChanged) {
        broadcastLocalPresentation({
          action: 'bible',
          raw: strophes.slice(chapterRange.start, chapterRange.end + 1).join('\n\n'),
          title: nextVerse.reference,
          index: currentIndex - chapterRange.start,
          viewMode: viewMode
        });
      } else {
        broadcastLocalPresentation({ action: 'index', index: currentIndex - chapterRange.start });
      }
      return;
    }
    if (viewMode === 'scroll') {
      currentIndex = next;
      focusScrollStrophe(!!smoothScroll);
      broadcastLocalPresentation({ action: 'index', index: currentIndex });
      return;
    }
    currentIndex = next;
    broadcastLocalPresentation({ action: 'index', index: currentIndex });
    renderPresentation();
  }

  function goToIndex(index) {
    navigateToIndex(index, viewMode === 'scroll');
  }

  function goRelative(delta) {
    if (!strophes.length) return;
    var next = currentIndex + delta;
    if (next < 0 || next >= strophes.length) return;
    navigateToIndex(next, viewMode === 'scroll');
  }

  function confirmDigitJump() {
    if (!digitBuffer) return;
    var n = parseInt(digitBuffer, 10);
    digitBuffer = '';
    updateDigitHint();
    if (!isFinite(n) || n < 1) return;
    if (!strophes.length) return;
    if (n > strophes.length) goToIndex(strophes.length - 1);
    else goToIndex(n - 1);
  }

  function requestFullscreenBestEffort() {
    var fullscreenTarget = document.documentElement;
    if (!fullscreenTarget || !fullscreenTarget.requestFullscreen) return;
    var result = fullscreenTarget.requestFullscreen();
    if (result && typeof result.catch === 'function') {
      result.catch(function () { /* fallback viewport */ });
    }
  }

  function exitFullscreenBestEffort() {
    if (!document.fullscreenElement) return;
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(function () { /* ignore */ });
    }
  }

  function openModal(openSearch, useFullscreen) {
    if (!modal) createModal();
    applyModalBackground();
    applyHighlightBackground();
    modal.hidden = false;
    modalOpen = true;
    document.body.style.overflow = 'hidden';
    digitBuffer = '';
    updateDigitHint();
    updateBlankButtonLabel();
    renderPresentation();
    if (useFullscreen !== false) requestFullscreenBestEffort();
    if (openSearch) setSearchPanelOpen(true);
    else closeSearchPanel();
  }

  function closeModal(shouldExitFullscreen) {
    if (!modalOpen) return;
    modalOpen = false;
    digitBuffer = '';
    updateDigitHint();
    closeSearchPanel();
    if (shouldExitFullscreen !== false) exitFullscreenBestEffort();
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
    strophes = [];
    currentIndex = 0;
    blankPresentation = false;
    biblePresentation = false;
    presentationErrorMessage = '';
  }

  function setPresentationSong(raw, title, corrections) {
    var cleanedRaw = applyPresentationCleanTokensToRaw(raw, corrections);
    strophes = parsePresentableStrophes(cleanedRaw, title);
    currentIndex = 0;
    blankPresentation = false;
    biblePresentation = false;
    presentationErrorMessage = '';
    broadcastLocalPresentation({
      action: 'song',
      raw: strophes.join('\n\n'),
      title: normalizeTitle(title),
      index: 0,
      viewMode: viewMode
    });
  }

  function loadPresentationSong(url, fallbackTitle, openAfterLoad, corrections) {
    var loadId = ++presentationLoadId;
    if (!openAfterLoad && searchStatus) {
      searchStatus.textContent = 'Carregando “' + fallbackTitle + '”…';
    }
    // Evita HTML antigo em cache depois de editar/separar estrofes na cifra.
    var fetchUrl = new URL(url);
    fetchUrl.searchParams.set('_presentation', String(Date.now()));
    return fetch(fetchUrl.href, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Erro HTTP ' + response.status);
        return response.text();
      })
      .then(function (html) {
        if (loadId !== presentationLoadId) return;
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var pre = doc.querySelector('body > pre') || doc.querySelector('pre');
        var raw = pre ? (pre.textContent || '') : '';
        var title = extractTitleFromDoc(doc, fallbackTitle);
        setPresentationSong(raw, title, corrections || loadCleanTokenCorrections());
        if (openAfterLoad) {
          openModal(false);
        } else {
          closeSearchPanel();
          if (searchStatus) searchStatus.textContent = '';
          renderPresentation();
        }
      })
      .catch(function (error) {
        if (loadId !== presentationLoadId) return;
        console.error('Não foi possível carregar a música para apresentação.', error);
        if (openAfterLoad) {
          strophes = [];
          currentIndex = 0;
          blankPresentation = false;
          biblePresentation = false;
          presentationErrorMessage = 'Não foi possível carregar a música.';
          openModal(false);
        } else if (searchStatus) {
          searchStatus.textContent = 'Não foi possível carregar “' + fallbackTitle + '”. A apresentação atual foi mantida.';
        }
      })
      .then(function () {
        if (loadId === presentationLoadId) loading = false;
      });
  }

  function openFromAnchor(anchor) {
    if (!modeOn || loading) return;
    loading = true;
    loadPresentationSong(resolveSongUrl(anchor), normalizeTitle(anchor.textContent), true);
  }

  function onContentClick(event) {
    if (!modeOn) return;
    if (event.defaultPrevented) return;
    if (event.button != null && event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var anchor = event.target.closest && event.target.closest('a[href]');
    var content = document.getElementById('content');
    if (!anchor || !content || !content.contains(anchor)) return;
    if (!isSongLink(anchor)) return;
    event.preventDefault();
    openFromAnchor(anchor);
  }

  function onKeyDown(event) {
    if (!modalOpen) return;
    if (event.defaultPrevented ||
        (event.target.closest && event.target.closest('.holyrics-review-modal:not([hidden])'))) {
      return;
    }
    var key = event.key;

    if (key === 'Escape') {
      event.preventDefault();
      if (searchPanelOpen) {
        closeSearchPanel();
        return;
      }
      digitBuffer = '';
      updateDigitHint();
      closeModal();
      return;
    }

    if (event.target.closest && event.target.closest('.presentation-search-panel')) return;

    if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp') {
      event.preventDefault();
      digitBuffer = '';
      updateDigitHint();
      goRelative(-1);
      return;
    }

    if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || key === ' ') {
      event.preventDefault();
      digitBuffer = '';
      updateDigitHint();
      goRelative(1);
      return;
    }

    if (key === 'Enter') {
      event.preventDefault();
      confirmDigitJump();
      return;
    }

    if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      if (digitBuffer.length >= 2) digitBuffer = '';
      digitBuffer += key;
      updateDigitHint();
      return;
    }

    if (key === 'Backspace' && digitBuffer) {
      event.preventDefault();
      digitBuffer = digitBuffer.slice(0, -1);
      updateDigitHint();
    }
  }

  function onFullscreenChange() {
    if (!modalOpen) return;
    if (!document.fullscreenElement) {
      var remoteEvent = new CustomEvent('presentationRemoteFullscreenExit');
      window.dispatchEvent(remoteEvent);
      if (!remoteEvent.defaultPrevented) closeModal(false);
    }
  }

  function init() {
    loadCss();
    loadPreferences();
    var actions = ensureActions();
    insertToggle(actions);
    insertPrefs(actions);
    bindCleanReviewModal();
    createModal();
    applyIndexAppearance();
    applyModalBackground();

    var content = document.getElementById('content');
    if (content) content.addEventListener('click', onContentClick);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('presentationRemoteCommand', function (event) {
      var command = event.detail || {};
      if (command.action === 'song') {
        setPresentationSong(command.raw || '', command.title || '', loadCleanTokenCorrections());
        if (command.viewMode === 'scroll' || command.viewMode === 'slide') viewMode = command.viewMode;
        blankPresentation = false;
        currentIndex = Math.max(0, Math.min(Number(command.index) || 0, strophes.length - 1));
        renderPresentation();
        if (!modalOpen) openModal(false);
      } else if (command.action === 'bible') {
        strophes = String(command.raw || '').split(/\n\s*\n/).filter(function (block) {
          return block.trim();
        });
        if (!strophes.length) strophes = [String(command.raw || '')];
        currentIndex = Math.max(0, Math.min(Number(command.index) || 0, strophes.length - 1));
        if (command.viewMode === 'scroll' || command.viewMode === 'slide') viewMode = command.viewMode;
        blankPresentation = false;
        biblePresentation = false;
        presentationErrorMessage = '';
        renderPresentation();
        if (!modalOpen) openModal(false);
      } else if (command.action === 'index') {
        goToIndex(Number(command.index) || 0);
      } else if (command.action === 'scroll') {
        if (viewMode === 'scroll' && stage) {
          var maxScroll = stage.scrollHeight - stage.clientHeight;
          stage.scrollTop = Math.max(0, Math.min(1, Number(command.position) || 0)) * maxScroll;
        }
      } else if (command.action === 'prev') {
        goRelative(-1);
      } else if (command.action === 'next') {
        goRelative(1);
      } else if (command.action === 'blank') {
        blankPresentation = !!command.value;
        renderPresentation();
      }
    });
    window.addEventListener('presentationRemoteOpen', openRemotePanel);
    window.addEventListener('presentationRemoteClose', closeSearchPanel);
    window.addEventListener('presentationRemoteControlled', function (event) {
      var active = !!(event.detail && event.detail.active);
      if (modalControls) modalControls.hidden = active;
      var esc = modal && modal.querySelector('.presentation-modal-esc');
      if (esc) esc.hidden = active;
    });
    if (/(?:#|&)remote=[A-Z0-9]{6}/i.test(window.location.hash)) openRemotePanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}());
