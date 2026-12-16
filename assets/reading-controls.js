(function () {
  'use strict';

  var minFontSizePercent = 75;
  var maxFontSizePercent = 200;
  var fontSizeStep = 5;
  var fontSizeStorageKey = 'catalog-shared-font-size';
  var legacyFontSizeStorageKey = 'pergunte-aos-animais-musical-font-size';
  var fontSizePercent = 100;
  var activeStropheIndex = -1;

  function getNavigableStrophes() {
    return Array.prototype.filter.call(
      document.querySelectorAll('body > pre .strophe'),
      function (strophe) {
        var lines = strophe.querySelectorAll('.line');
        if (lines.length !== 1) return true;
        return !/\[[^\]]*\]/.test(lines[0].textContent || '');
      }
    );
  }

  function updateStropheNavigationHighlight() {
    var allStrophes = document.querySelectorAll('body > pre .strophe');
    var strophes = getNavigableStrophes();
    if (activeStropheIndex >= strophes.length) {
      activeStropheIndex = strophes.length - 1;
    }
    if (!strophes.length) activeStropheIndex = -1;

    for (var i = 0; i < allStrophes.length; i++) {
      allStrophes[i].classList.remove('is-keyboard-selected');
    }
    if (activeStropheIndex !== -1) {
      strophes[activeStropheIndex].classList.add('is-keyboard-selected');
    }
  }

  function isInteractiveNavigationTarget(target) {
    if (!target || !target.closest) return false;

    return !!target.closest(
      'input, textarea, select, button, a[href], summary, iframe, audio[controls], video[controls], ' +
      '[contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], ' +
      '[role="dialog"], [aria-modal="true"], [tabindex]:not([tabindex="-1"]), ' +
      '.editor-modal-backdrop, .holyrics-review-modal:not([hidden])'
    );
  }

  function stopAutoScroll() {
    var toggle = document.querySelector('.auto-scroll-panel button');
    if (toggle && toggle.textContent.trim() === 'Parar') {
      toggle.click();
    }
  }

  function handleStropheNavigationKeyDown(event) {
    if (event.defaultPrevented) return;
    if (isInteractiveNavigationTarget(event.target) ||
        isInteractiveNavigationTarget(document.activeElement) ||
        document.querySelector('[aria-modal="true"]:not([hidden]), .editor-modal-backdrop:not([hidden])')) {
      return;
    }

    if (event.key === 'Escape') {
      if (activeStropheIndex === -1) return;
      event.preventDefault();
      activeStropheIndex = -1;
      updateStropheNavigationHighlight();
      window.scrollTo(window.scrollX, window.scrollY);
      return;
    }

    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    var strophes = getNavigableStrophes();
    if (!strophes.length) return;

    event.preventDefault();
    if (activeStropheIndex === -1) {
      stopAutoScroll();
      activeStropheIndex = event.key === 'ArrowDown' ? 0 : strophes.length - 1;
    } else {
      var direction = event.key === 'ArrowDown' ? 1 : -1;
      activeStropheIndex = Math.max(0, Math.min(strophes.length - 1, activeStropheIndex + direction));
    }

    updateStropheNavigationHighlight();
    strophes[activeStropheIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function loadFontSizePreference() {
    try {
      var stored = window.localStorage.getItem(fontSizeStorageKey);
      if (stored == null) stored = window.localStorage.getItem(legacyFontSizeStorageKey);
      var value = stored == null ? 100 : Number(stored);
      if (!Number.isFinite(value) || value < minFontSizePercent || value > maxFontSizePercent) {
        return 100;
      }
      return value;
    } catch (error) {
      console.error('Não foi possível carregar o tamanho do texto salvo.', error);
      return 100;
    }
  }

  function applyFontSizeToPres() {
    var pres = document.querySelectorAll('body > pre');
    for (var i = 0; i < pres.length; i++) {
      var pre = pres[i];
      var baseFontSize = parseFloat(pre.getAttribute('data-base-font-size'));
      if (!Number.isFinite(baseFontSize)) {
        baseFontSize = parseFloat(window.getComputedStyle(pre).fontSize);
        if (!Number.isFinite(baseFontSize) || baseFontSize <= 0) {
          console.error('Não foi possível determinar o tamanho padrão do texto da cifra.');
          continue;
        }
        pre.setAttribute('data-base-font-size', String(baseFontSize));
      }
      pre.style.fontSize = (baseFontSize * fontSizePercent / 100) + 'px';
    }
  }

  function updateFontSizeControls() {
    var displays = document.querySelectorAll('.font-size-display');
    var decreaseButtons = document.querySelectorAll('.font-size-decrease');
    var increaseButtons = document.querySelectorAll('.font-size-increase');
    var resetButtons = document.querySelectorAll('.font-size-reset');

    for (var i = 0; i < displays.length; i++) {
      displays[i].textContent = fontSizePercent + '%';
    }
    for (var j = 0; j < decreaseButtons.length; j++) {
      decreaseButtons[j].disabled = fontSizePercent <= minFontSizePercent;
    }
    for (var k = 0; k < increaseButtons.length; k++) {
      increaseButtons[k].disabled = fontSizePercent >= maxFontSizePercent;
    }
    for (var n = 0; n < resetButtons.length; n++) {
      resetButtons[n].disabled = fontSizePercent === 100;
    }
  }

  function setFontSizePercent(value) {
    fontSizePercent = Math.max(minFontSizePercent, Math.min(maxFontSizePercent, value));
    applyFontSizeToPres();
    updateFontSizeControls();
    try {
      window.localStorage.setItem(fontSizeStorageKey, String(fontSizePercent));
    } catch (error) {
      console.error('Não foi possível salvar o tamanho do texto da cifra.', error);
    }
  }

  function createFontSizeControls(parent) {
    if (parent.querySelector('.font-size-controls')) return;

    var row = document.createElement('div');
    row.className = 'tone-toolbar-row font-size-controls';

    var label = document.createElement('span');
    label.textContent = 'Texto:';

    var decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.className = 'video-sticky-toggle font-size-decrease';
    decrease.textContent = '−';
    decrease.disabled = fontSizePercent <= minFontSizePercent;
    decrease.setAttribute('aria-label', 'Diminuir tamanho do texto');
    decrease.addEventListener('click', function () {
      setFontSizePercent(fontSizePercent - fontSizeStep);
    });

    var display = document.createElement('span');
    display.className = 'font-size-display';
    display.textContent = fontSizePercent + '%';
    display.setAttribute('aria-live', 'polite');
    display.setAttribute('aria-label', 'Tamanho do texto');

    var increase = document.createElement('button');
    increase.type = 'button';
    increase.className = 'video-sticky-toggle font-size-increase';
    increase.textContent = '+';
    increase.disabled = fontSizePercent >= maxFontSizePercent;
    increase.setAttribute('aria-label', 'Aumentar tamanho do texto');
    increase.addEventListener('click', function () {
      setFontSizePercent(fontSizePercent + fontSizeStep);
    });

    var reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'video-sticky-toggle font-size-reset';
    reset.textContent = '100%';
    reset.disabled = fontSizePercent === 100;
    reset.title = 'Restaurar tamanho padrão';
    reset.setAttribute('aria-label', 'Restaurar tamanho padrão do texto (100%)');
    reset.addEventListener('click', function () {
      setFontSizePercent(100);
    });

    row.appendChild(label);
    row.appendChild(decrease);
    row.appendChild(display);
    row.appendChild(increase);
    row.appendChild(reset);
    parent.appendChild(row);
  }

  function createPrintIcon() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');

    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute(
      'd',
      'M19 8H5c-1.66 0-3 1.34-3 3v5h4v4h12v-4h4v-5c0-1.66-1.34-3-3-3zm-3 10H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zM18 3H6v4h12V3z'
    );
    svg.appendChild(path);
    return svg;
  }

  function createPrintControls(toolbar) {
    if (toolbar.querySelector('.print-options')) return;

    var control = document.createElement('div');
    control.className = 'print-options';

    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'video-sticky-toggle icon-btn print-options-toggle';
    toggle.title = 'Opções de impressão';
    toggle.setAttribute('aria-label', 'Opções de impressão');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', 'print-options-menu');
    toggle.appendChild(createPrintIcon());

    var menu = document.createElement('div');
    menu.id = 'print-options-menu';
    menu.className = 'print-options-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'group');
    menu.setAttribute('aria-label', 'Opções de impressão');

    var label = document.createElement('label');
    label.className = 'print-options-label';
    label.textContent = 'Colunas por página:';

    var columns = document.createElement('select');
    columns.className = 'print-options-select';
    columns.setAttribute('aria-label', 'Colunas por página ao imprimir');
    [1, 2, 3].forEach(function (count) {
      var option = document.createElement('option');
      option.value = String(count);
      option.textContent = count + (count === 1 ? ' coluna' : ' colunas');
      columns.appendChild(option);
    });
    label.appendChild(columns);

    columns.addEventListener('change', function () {
      document.body.style.setProperty('--print-column-count', columns.value);
    });

    var print = document.createElement('button');
    print.type = 'button';
    print.className = 'print-options-action';
    print.textContent = 'Imprimir';
    print.addEventListener('click', function () {
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      window.print();
    });

    menu.appendChild(label);
    menu.appendChild(print);
    control.appendChild(toggle);
    control.appendChild(menu);

    var hideChordsButton = toolbar.querySelector(
      '.toolbar-extra-row .hide-chords-toggle'
    );
    if (hideChordsButton) {
      hideChordsButton.insertAdjacentElement('afterend', control);
    } else {
      var row = document.createElement('div');
      row.className = 'tone-toolbar-row print-options-row';
      row.appendChild(control);
      toolbar.appendChild(row);
    }

    toggle.addEventListener('click', function () {
      var open = menu.hidden;
      var copyMenu = toolbar.querySelector('.copy-dropdown-menu');
      if (copyMenu) copyMenu.hidden = true;
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    });

    document.addEventListener('click', function (event) {
      if (!control.contains(event.target)) {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !menu.hidden) {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus();
      }
    });
  }

  function findToolbar() {
    return document.querySelector('.top-tone-controls') || document.querySelector('.tone-toolbar');
  }

  function observeStropheRendering() {
    if (!window.MutationObserver) return;
    var pres = document.querySelectorAll('body > pre');
    for (var i = 0; i < pres.length; i++) {
      var observer = new window.MutationObserver(updateStropheNavigationHighlight);
      observer.observe(pres[i], { childList: true, subtree: true });
    }
  }

  function init() {
    if (!document.querySelector('body > pre .strophe')) return;

    fontSizePercent = loadFontSizePreference();
    applyFontSizeToPres();
    updateStropheNavigationHighlight();
    observeStropheRendering();
    document.addEventListener('keydown', handleStropheNavigationKeyDown);

    var toolbar = findToolbar();
    if (!toolbar) {
      console.error('Não foi possível localizar a barra de tom para os controles de fonte.');
      return;
    }
    createFontSizeControls(toolbar);
    createPrintControls(toolbar);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}());
