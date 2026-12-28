'use strict';
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');

// Only the two processes that own the anonymous pipes can exchange UI messages.
// Never copy the settings model (which can include Wi-Fi fields) to diagnostics.
function launchHost(directory, args, onMessage, onFailure) {
  const child = spawn(path.join(directory, 'WinPlay.Desktop.exe'), ['--hosted', ...args], {
    cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  });
  let ending = false, lastError = '';
  function fail(reason) {
    if (ending) return;
    ending = true;
    child.stdin.destroy();
    onFailure(reason);
  }
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', data => {
    lastError = (lastError + data).slice(-3000);
  });
  child.once('error', error => fail(error.code || 'launch'));
  child.once('exit', code => fail('exit ' + code + ' ' + lastError));
  child.stdin.on('error', error => fail(error.code || 'write'));
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', line => {
    if (ending) return;
    let data;
    try { data = JSON.parse(line); }
    catch { fail('invalid desktop response'); return; }
    onMessage(data);
  });
  const send = message => {
    if (!ending && child.stdin.writable) child.stdin.write(JSON.stringify(message) + '\n');
  };
  return {
    send,
    close() {
      if (ending) return;
      ending = true;
      child.stdin.end('{"type":"shutdown"}\n');
    }
  };
}

function launchDesktop({ directory, icon, uiDir, language, dark, onMessage, onFailure }) {
  let video, videoId, closing = false;
  function closeVideo() {
    video?.close();
    video = undefined;
    videoId = undefined;
  }
  const main = launchHost(directory, [], onMessage, reason => {
    closing = true;
    closeVideo();
    onFailure(reason);
  });
  main.send({ type: 'launch', icon, uiDir, language, dark });
  return {
    send(message) {
      if (closing) return;
      if (!message.type.startsWith('video')) return main.send(message);
      if (message.type === 'videoOpen') {
        closeVideo();
        const id = videoId = message.id;
        // Keep the decoder, its input thread and its pipe separate from settings.
        video = launchHost(directory, ['--video-only'], onMessage, () => {
          if (closing || id !== videoId) return;
          closeVideo();
          onMessage({ type: 'videoError', id, reason: 'video-host-exited' });
        });
      }
      if (message.id !== videoId) return;
      if (message.type === 'videoClose') return closeVideo();
      video?.send(message);
    },
    close() {
      if (closing) return;
      closing = true;
      closeVideo();
      main.close();
    }
  };
}

// Keep the receiver's per-window input ownership and bounded frame queue.
function createVideoSurface(desktop, id, options) {
  let closed = false;
  function post(type, data) {
    if (!closed) desktop.send({ type, id, ...data });
  }
  post('videoOpen', options);
  const surface = {
    id, focused: false, isDestroyed: () => closed, isFocused: () => surface.focused,
    webContents: {
      id: -id, isDestroyed: () => closed,
      send(_channel, message) {
        const event = message.type === 'video-frame' || message.type === 'video-config'
          ? { ...message, data: Buffer.from(message.data).toString('base64') }
          : message;
        post('videoEvent', { event });
      }
    },
    layout: options => post('videoLayout', options),
    show: () => post('videoShow'),
    minimize: () => post('videoMinimize'),
    hide: () => post('videoHide'),
    destroy() { post('videoClose'); closed = true; }
  };
  return surface;
}

module.exports = { launchDesktop, createVideoSurface };
