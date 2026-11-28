/**
 * Mobile web view served at `/m`.
 *
 * Deliberately dependency-free: one HTML document with inline CSS and JS, so it
 * works over LAN/Tailscale without a build step or a second bundle. It talks to
 * the same REST + WebSocket endpoints as the desktop renderer, authenticated by
 * the `remoteToken` query parameter.
 */

export function mobilePage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#181818" />
<title>HFCode Remote</title>
<style>
  @font-face { font-family: 'Manrope'; font-style: normal; font-weight: 200 800;
    font-display: swap; src: url('/fonts/manrope-latin.woff2') format('woff2');
    unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
  @font-face { font-family: 'Manrope'; font-style: normal; font-weight: 200 800;
    font-display: swap; src: url('/fonts/manrope-latin-ext.woff2') format('woff2');
    unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; height: 100%; background: #181818; color: #ececec;
    font-family: 'Manrope', 'Segoe UI', system-ui, -apple-system, sans-serif; }
  body { display: flex; flex-direction: column; height: 100dvh; overflow: hidden; }

  header { display: flex; align-items: center; gap: 10px; padding: 12px 14px;
    padding-top: calc(12px + env(safe-area-inset-top));
    background: #141414; border-bottom: 1px solid #2b2b2b; flex: 0 0 auto; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #f87171; flex: 0 0 auto; }
  .dot.on { background: #4ade80; }
  .titles { min-width: 0; flex: 1; }
  #title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #sub { font-size: 11px; color: #8e8e8e; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  select { max-width: 44%; background: #222222; color: #ececec; border: 1px solid #303030;
    border-radius: 8px; padding: 7px 8px; font-size: 12px; font-family: inherit; }

  main { flex: 1; overflow-y: auto; padding: 16px 14px 8px; display: flex;
    flex-direction: column; gap: 14px; -webkit-overflow-scrolling: touch; }

  .msg { font-size: 14px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
  .msg.user { align-self: flex-end; max-width: 82%; background: #262626; border: 1px solid #2b2b2b;
    border-radius: 12px; padding: 9px 12px; }
  .msg.assistant { align-self: stretch; color: #ececec; }
  .msg.system { align-self: stretch; color: #8e8e8e; font-size: 12px; border-left: 2px solid #2b2b2b;
    padding-left: 10px; }
  .msg.assistant code, .msg.system code { background: #2a2a2a; border: 1px solid #333;
    border-radius: 4px; padding: 1px 5px; font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; }
  .msg pre { background: #111111; border: 1px solid #2b2b2b; border-radius: 8px; padding: 10px;
    overflow-x: auto; font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px;
    white-space: pre; margin: 8px 0; }
  .msg pre code { background: none; border: none; padding: 0; }
  .meta { font-size: 11px; color: #8e8e8e; margin-top: 6px; font-family: 'JetBrains Mono', Consolas, monospace; }
  .add { color: #4ade80; } .del { color: #f87171; }
  .cursor { display: inline-block; width: 7px; height: 14px; background: #8e8e8e;
    vertical-align: -2px; animation: blink 1s steps(2) infinite; }
  @keyframes blink { 50% { opacity: 0; } }

  .empty { margin: auto; text-align: center; color: #8e8e8e; font-size: 13px; line-height: 1.7; }

  #approve { display: none; margin: 0 14px 8px; background: #222222; border: 1px solid #3b3b3b;
    border-radius: 12px; padding: 10px 12px; }
  #approve.show { display: block; }
  #approve-text { font-size: 12px; color: #d4d4d4; margin-bottom: 9px; word-break: break-word; }
  .row { display: flex; gap: 8px; }
  .row button { flex: 1; border-radius: 9px; padding: 10px; font-size: 13px; font-weight: 600;
    border: 1px solid #3b3b3b; background: #2a2a2a; color: #ececec; font-family: inherit; }
  #approve-yes { background: #1c3a24; border-color: #2f6b3d; color: #9ef0b4; }
  #approve-no { background: #3a1d1d; border-color: #6b2f2f; color: #f6a5a5; }

  form { flex: 0 0 auto; display: flex; gap: 8px; align-items: flex-end; padding: 10px 12px;
    padding-bottom: calc(10px + env(safe-area-inset-bottom));
    background: #141414; border-top: 1px solid #2b2b2b; }
  textarea { flex: 1; resize: none; max-height: 140px; background: #222222; color: #ececec;
    border: 1px solid #303030; border-radius: 12px; padding: 11px 12px; font-size: 15px;
    line-height: 1.4; font-family: inherit; outline: none; }
  textarea:focus { border-color: #3f3f3f; }
  #send { flex: 0 0 auto; width: 46px; height: 44px; border-radius: 12px; border: none;
    background: #ececec; color: #181818; font-weight: 700; font-size: 16px; font-family: inherit; }
  #send:disabled { opacity: .4; }
</style>
</head>
<body>
  <header>
    <span class="dot" id="dot"></span>
    <div class="titles">
      <div id="title">HFCode Remote</div>
      <div id="sub">connecting…</div>
    </div>
    <select id="picker" aria-label="Session"></select>
  </header>

  <main id="log"><div class="empty">Connecting to your desktop…</div></main>

  <div id="approve">
    <div id="approve-text"></div>
    <div class="row">
      <button id="approve-yes" type="button">Approve</button>
      <button id="approve-no" type="button">Deny</button>
    </div>
  </div>

  <form id="composer">
    <textarea id="input" rows="1" placeholder="Message the agent…" enterkeyhint="send"></textarea>
    <button id="send" type="submit" aria-label="Send">↑</button>
  </form>

<script>
(function () {
  var params = new URLSearchParams(location.search);
  var token = params.get('token') || '';
  var sessionId = params.get('session') || '';
  var ws = null;
  var streaming = null;
  var status = 'idle';

  var log = document.getElementById('log');
  var dot = document.getElementById('dot');
  var title = document.getElementById('title');
  var sub = document.getElementById('sub');
  var picker = document.getElementById('picker');
  var input = document.getElementById('input');
  var form = document.getElementById('composer');
  var approveBox = document.getElementById('approve');
  var approveText = document.getElementById('approve-text');

  function withToken(path) {
    return path + (path.indexOf('?') === -1 ? '?' : '&') + 'token=' + encodeURIComponent(token);
  }

  function api(path, options) {
    return fetch(withToken(path), options).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    });
  }

  function post(path, body) {
    return api(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {})
    });
  }

  function esc(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function md(text) {
    var html = esc(text);
    html = html.replace(/\`\`\`([\\s\\S]*?)\`\`\`/g, function (_all, code) {
      return '<pre><code>' + code.replace(/^[a-zA-Z0-9_-]*\\n/, '') + '</code></pre>';
    });
    html = html.replace(/\`([^\`\\n]+)\`/g, '<code>$1</code>');
    html = html.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
    return html;
  }

  function nearBottom() {
    return log.scrollHeight - log.scrollTop - log.clientHeight < 140;
  }

  function scroll(force) {
    if (force || nearBottom()) log.scrollTop = log.scrollHeight;
  }

  function clearLog() {
    log.innerHTML = '';
    streaming = null;
  }

  function addMessage(message) {
    var el = document.createElement('div');
    el.className = 'msg ' + message.role;
    el.innerHTML = md(message.content);
    if (message.meta && message.meta.changes && message.meta.changes.length) {
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.innerHTML = message.meta.changes.slice(0, 6).map(function (change) {
        var name = change.path.length > 40 ? '…' + change.path.slice(-39) : change.path;
        return esc(name) + ' <span class="add">+' + change.added + '</span> <span class="del">-' + change.removed + '</span>';
      }).join('<br>');
      el.appendChild(meta);
    }
    log.appendChild(el);
    scroll();
  }

  function renderStreaming(text) {
    if (!streaming) {
      streaming = document.createElement('div');
      streaming.className = 'msg assistant';
      log.appendChild(streaming);
    }
    streaming.innerHTML = md(text) + '<span class="cursor"></span>';
    scroll();
  }

  function finishStreaming() {
    if (streaming) {
      streaming.innerHTML = md(streaming.textContent || '');
      streaming = null;
    }
  }

  function setStatus(next, prompt) {
    status = next;
    var labels = { idle: 'idle', running: 'working…', waiting: 'waiting for you', exited: 'exited', stopped: 'stopped' };
    sub.textContent = labels[next] || next;
    if (next === 'waiting' && prompt) {
      approveText.textContent = prompt.trim().slice(0, 400);
      approveBox.classList.add('show');
    } else if (next !== 'waiting') {
      approveBox.classList.remove('show');
    }
  }

  function loadSession(id) {
    if (!id) {
      title.textContent = 'HFCode Remote';
      sub.textContent = 'no session selected';
      log.innerHTML = '<div class="empty">No remote session.<br>Turn on Remote Control in the desktop app.</div>';
      return;
    }
    sessionId = id;
    var url = new URL(location.href);
    url.searchParams.set('session', id);
    history.replaceState(null, '', url.toString());

    clearLog();
    api('/api/sessions/' + encodeURIComponent(id) + '/messages')
      .then(function (messages) {
        if (messages.length === 0) {
          log.innerHTML = '<div class="empty">Session ready. Send a message to start.</div>';
        } else {
          log.innerHTML = '';
          messages.forEach(addMessage);
          scroll(true);
        }
      })
      .catch(function () {
        log.innerHTML = '<div class="empty">Could not load messages.</div>';
      });

    api('/api/sessions/' + encodeURIComponent(id) + '/remote')
      .then(function (state) {
        if (!state.on) {
          log.innerHTML = '<div class="empty">Remote Control is off for this session.</div>';
        }
      })
      .catch(function () {});

    api('/api/sessions').then(function (sessions) {
      var current = sessions.filter(function (s) { return s.id === id; })[0];
      if (current) {
        title.textContent = current.title;
        setStatus(current.status);
        document.title = current.title + ' · HFCode';
      }
    }).catch(function () {});

    subscribe();
  }

  function loadPicker() {
    api('/api/sessions').then(function (sessions) {
      var remote = sessions.filter(function (s) { return s.remote; });
      picker.innerHTML = '';
      if (remote.length === 0) {
        var option = document.createElement('option');
        option.textContent = 'no remote sessions';
        option.value = '';
        picker.appendChild(option);
        return;
      }
      remote.forEach(function (session) {
        var option = document.createElement('option');
        option.value = session.id;
        option.textContent = session.title.slice(0, 28);
        if (session.id === sessionId) option.selected = true;
        picker.appendChild(option);
      });
      if (!sessionId) loadSession(remote[0].id);
    }).catch(function () {
      sub.textContent = 'unauthorized or offline';
    });
  }

  function subscribe() {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ t: 'subscribe', sessionId: sessionId || null }));
  }

  function connect() {
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws?token=' + encodeURIComponent(token));

    ws.onopen = function () {
      dot.classList.add('on');
      subscribe();
    };
    ws.onclose = function () {
      dot.classList.remove('on');
      sub.textContent = 'reconnecting…';
      setTimeout(connect, 2000);
    };
    ws.onerror = function () {
      dot.classList.remove('on');
    };
    ws.onmessage = function (event) {
      var data;
      try { data = JSON.parse(event.data); } catch (error) { return; }

      if (data.t === 'ready') { dot.classList.add('on'); subscribe(); return; }
      if (data.t === 'toast') { sub.textContent = data.message; return; }
      if (data.sessionId && data.sessionId !== sessionId) return;

      if (data.t === 'message') {
        if (data.message.role === 'user' && log.querySelector('.empty')) log.innerHTML = '';
        if (data.message.role === 'assistant') { finishStreaming(); clearLogIfEmpty(); }
        addMessage(data.message);
        return;
      }
      if (data.t === 'chunk') { renderStreaming(data.text); return; }
      if (data.t === 'status') { setStatus(data.status, data.prompt); return; }
      if (data.t === 'session') {
        title.textContent = data.session.title;
        setStatus(data.session.status);
        return;
      }
      if (data.t === 'cleared') { clearLog(); return; }
      if (data.t === 'sessions') { loadPicker(); return; }
      if (data.t === 'remote' && !data.remote.on) {
        approveBox.classList.remove('show');
        return;
      }
    };
  }

  function clearLogIfEmpty() {
    var empty = log.querySelector('.empty');
    if (empty) empty.remove();
  }

  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 140) + 'px';
  }

  input.addEventListener('input', autosize);

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var text = input.value.trim();
    if (!text || !sessionId) return;
    input.value = '';
    autosize();
    clearLogIfEmpty();
    post('/api/sessions/' + encodeURIComponent(sessionId) + '/prompt', { text: text })
      .catch(function () { sub.textContent = 'send failed'; });
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.dispatchEvent(new Event('submit', { cancelable: true }));
    }
  });

  document.getElementById('approve-yes').addEventListener('click', function () {
    if (!sessionId) return;
    post('/api/sessions/' + encodeURIComponent(sessionId) + '/input', { data: 'y\\r' })
      .then(function () { approveBox.classList.remove('show'); })
      .catch(function () {});
  });

  document.getElementById('approve-no').addEventListener('click', function () {
    if (!sessionId) return;
    post('/api/sessions/' + encodeURIComponent(sessionId) + '/input', { data: 'n\\r' })
      .then(function () { approveBox.classList.remove('show'); })
      .catch(function () {});
  });

  picker.addEventListener('change', function () {
    if (picker.value) loadSession(picker.value);
  });

  if (!token) {
    log.innerHTML = '<div class="empty">Missing access token.<br>Open the link or QR code from the desktop app.</div>';
    sub.textContent = 'no token';
    return;
  }

  loadPicker();
  connect();
})();
</script>
</body>
</html>`;
}
