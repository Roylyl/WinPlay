'use strict';

// The existing settings controller owns validation, device discovery and media
// state. Only serializable changes to controls cross the desktop process pipe.
(() => {
  if (typeof winplay.desktopSend !== 'function') return;

  const fields = new Map();
  const previous = new Map();
  const dirty = new Set();
  const inputs = [];
  const pages = new Set(Array.from(document.querySelectorAll('.page'), page => page.id));
  const phrases = new Set([
    '启动接收', '应用并重新连接', '停止接收', '显示画面', '未连接', 'CarPlay已连接',
    '关闭WinPlay', '关闭主窗口时要执行什么操作？', '退出WinPlay', '最小化到托盘',
    '不再提示', '取消', '关闭', '断开CarPlay', '您确定要断开与iPhone的连接吗？', '断开连接',
    '网络名称（SSID）', '网络密码', '自动选择（推荐）', '刷新设备', '系统默认设备',
    '播放/暂停', '正在检查更新…', '检查更新', '日志', '暂无日志', '关于WinPlay',
    '自动（上次连接的iPhone）', '上次连接的iPhone', '回退', '已检测到iPhone'
  ]);
  for (const node of document.querySelectorAll('[data-i18n]')) phrases.add(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-aria]')) phrases.add(node.dataset.i18nAria);
  for (const node of document.querySelectorAll('main [id], #side-status, #toast')) {
    if (node.matches('.page, #knob-face, #fullScreen')) continue;
    fields.set(node.id, node);
    if (node.matches('input,select')) inputs.push(node);
  }

  let active = false;
  let focused, activated = false;
  let scheduled = false;
  let page = 'connection';
  let language, dark;
  let artworkSource = '';
  let artworkData = '';

  function updateArtwork() {
    if (artworkSource === artUrl) return;
    artworkSource = artUrl;
    artworkData = '';
    if (!artworkSource) return;
    const source = artworkSource;
    const reader = new FileReader();
    reader.onload = () => {
      if (artUrl !== source) return;
      artworkData = reader.result;
      dirty.add('artwork');
      refresh();
    };
    // Later lyric packets can omit artwork even while the current blob remains valid.
    reader.readAsDataURL(artBlob);
  }

  function describe(node) {
    const field = {
      hidden: !!node.closest('[hidden]:not(.page)'),
      disabled: !!node.disabled
    };
    if (node.matches('input,select')) {
      field.value = node.value;
      if (node.type === 'checkbox') field.checked = node.checked;
      if (node.placeholder) field.placeholder = node.placeholder;
      for (const key of ['min', 'max', 'step']) {
        if (node[key] && Number.isFinite(Number(node[key]))) field[key] = Number(node[key]);
      }
      if (node.options) {
        field.options = Array.from(node.options, option => ({
          value: option.value, text: option.text, disabled: option.disabled
        }));
      }
    } else if (node.id === 'knob') {
      field.angle = parseFloat($('knob-face').style.transform.slice(7)) || 0;
      field.turning = node.hasAttribute('data-turning');
      field.pressed = node.hasAttribute('data-pressed');
      field.disabled = node.getAttribute('aria-disabled') === 'true';
    } else if (node.id === 'artwork') {
      updateArtwork();
      field.value = artworkData;
      field.hidden ||= !artworkData;
    } else if (node.matches('details')) {
      field.open = node.open;
    } else if (node.matches('span, button, p, pre, output, strong, small, #toast')) {
      field.text = node.textContent;
      if (node.id === 'side-status') field.connected = $('side-dot').classList.contains('connected');
      if (node.hasAttribute('aria-pressed')) field.checked = node.getAttribute('aria-pressed') === 'true';
    }
    return field;
  }

  function flush() {
    scheduled = false;
    if (!active || !$('read-network').onclick) return;
    const changes = {};
    const message = { type: 'settings', fields: changes };
    const nextLanguage = WinPlayI18n.resolveLanguage(config.language, locale);
    const nextDark = document.body.classList.contains('dark');
    if (language !== nextLanguage || dark !== nextDark) {
      language = nextLanguage;
      dark = nextDark;
      message.language = language;
      message.dark = dark;
      message.translations = Object.fromEntries(Array.from(phrases, source => [source, t(source)]));
    }
    // Assignments to the DOM properties value and checked don't cause mutations.
    for (const node of inputs) {
      const old = previous.get(node.id);
      if (!old || old.value !== node.value || (node.type === 'checkbox' && old.checked !== node.checked)) {
        dirty.add(node.id);
      }
    }
    for (const id of dirty) {
      const field = describe(fields.get(id));
      if (JSON.stringify(previous.get(id)) === JSON.stringify(field)) continue;
      previous.set(id, field);
      changes[id] = field;
    }
    dirty.clear();
    if (message.translations || Object.keys(changes).length) winplay.desktopSend(message);
    const selectedPage = document.querySelector('.nav.active')?.dataset.page;
    if (pages.has(selectedPage) && page !== selectedPage) {
      page = selectedPage;
      winplay.desktopSend({ type: 'navigate', id: page });
    }
  }

  function refresh() {
    if (!active || scheduled) return;
    scheduled = true;
    setTimeout(flush, 12);
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      const node = record.target;
      if (node.id === 'side-dot') dirty.add('side-status');
      if (node.id === 'knob-face') dirty.add('knob');
      const owner = node.closest('[id]');
      if (owner && fields.has(owner.id)) dirty.add(owner.id);
      if (record.attributeName === 'hidden' && !node.matches('.page')) {
        for (const item of node.querySelectorAll('[id]')) {
          if (fields.has(item.id)) dirty.add(item.id);
        }
      }
    }
    refresh();
  });

  function setFocus(value) {
    if (focused === value) return;
    focused = value;
    window.dispatchEvent(new Event(focused ? (activated ? 'focus' : 'winplay-initial-focus') : 'blur'));
    if (focused) activated = true;
  }

  function receive(action) {
    if (action?.type === 'init') {
      active = true;
      previous.clear();
      language = undefined;
      for (const id of fields.keys()) dirty.add(id);
      observer.observe(document.documentElement, {
        attributes: true, childList: true, subtree: true,
        attributeFilter: ['class','hidden','open','disabled','aria-disabled','aria-pressed',
          'data-turning','data-pressed','style','lang','src','min','max','step','placeholder']
      });
      setFocus(action.focused === true);
      flush();
      return;
    }
    if (!active || !action) return;
    if (action.type === 'focus') {
      setFocus(action.focused === true);
      return;
    }
    if (action.type === 'navigate' && pages.has(action.id)) {
      page = action.id;
      showPage(page);
      return;
    }
    if (action.type === 'rotate' || action.type === 'press') {
      if (action.type === 'rotate' && (!Number.isSafeInteger(action.steps) || Math.abs(action.steps) > 384)) return;
      if (action.type === 'press' && typeof action.down !== 'boolean') return;
      window.dispatchEvent(new CustomEvent('winplay-knob', { detail: action }));
      return;
    }
    const node = fields.get(action.id);
    if (!node || node.disabled || node.closest('[hidden]:not(.page)')) return;
    if (action.type === 'click' && node.matches('button')) {
      node.click();
    } else if (action.type === 'details' && node.matches('details')) {
      node.open = action.open === true;
    } else if ((action.type === 'change' || action.type === 'input') && node.matches('input,select')) {
      if (node.type === 'checkbox') {
        if (typeof action.value !== 'boolean') return;
        node.checked = action.value;
      } else {
        const value = String(action.value ?? '');
        if (node.options && !Array.from(node.options).some(option => option.value === value && !option.disabled)) return;
        node.value = value;
      }
      node.dispatchEvent(new Event(action.type, { bubbles: true }));
    }
    refresh();
  }

  window.winplayDesktop = { receive, refresh, get focused() { return focused; } };
})();
