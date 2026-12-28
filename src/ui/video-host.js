'use strict';

// Only the local video page uses this bridge. Peripheral state is pushed
// with the first viewport, without exposing the main window's settings API.
(() => {
  const host = window.chrome.webview;
  const listeners = new Set();
  window.winplay = Object.freeze({
    call: async () => ({}),
    input: message => host.postMessage(message),
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  });

  function bytes(base64) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
    const binary = atob(base64);
    const result = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      result[index] = binary.charCodeAt(index);
    }
    return result;
  }

  host.addEventListener('message', event => {
    const message = event.data;
    if (message.type === 'video-frame' || message.type === 'video-config') {
      message.data = bytes(message.data);
    }
    for (const listener of listeners) listener(message);
  });
  window.addEventListener('DOMContentLoaded', () => {
    const available = listeners.size && typeof VideoDecoder === 'function' &&
      typeof EncodedVideoChunk === 'function';
    host.postMessage({command: available ? 'host-ready' : 'host-unavailable'});
  }, {once: true});
})();
