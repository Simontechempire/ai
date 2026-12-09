const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const state = { token: localStorage.getItem('fai_token'), user: null, conversationId: null, tab: 'login', busy: false, pendingEmail: null, attachments: [], localHistory: [], abort: null, search: '' };
const api = async (url, options = {}) => { const response = await fetch(url, { ...options, headers: { 'content-type': 'application/json', ...(state.token ? { authorization: 'Bearer ' + state.token } : {}), ...(options.headers || {}) } }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error?.message || 'Request failed'); return data; };
function toast(message) { const el = $('#toast'); if (!el) return alert(message); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2800); }
function showAuth() { $('#auth-screen')?.classList.remove('hidden'); $('#app')?.classList.add('hidden'); }
function showApp() { $('#auth-screen')?.classList.add('hidden'); $('#app')?.classList.remove('hidden'); $('#user-name').textContent = state.user.name; $('#user-email').textContent = state.user.email; $('#avatar').textContent = state.user.name[0].toUpperCase(); document.querySelectorAll('.admin-only').forEach(x => x.classList.toggle('hidden', state.user.role !== 'admin')); loadHistory(); checkEngine(); }
function setTab(tab) { state.tab = tab; state.pendingEmail = null; $('#verify-wrap')?.classList.add('hidden'); const email = $('#auth-form input[name="email"]'), password = $('#auth-form input[name="password"]'); if (email) email.readOnly = false; password?.closest('.field')?.classList.remove('hidden'); if (password) password.value = ''; const code = $('#auth-form input[name="code"]'); if (code) code.value = ''; $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab)); $('#name-wrap')?.classList.toggle('hidden', tab !== 'register'); const btn = $('#auth-submit'); if (btn) btn.innerHTML = tab === 'login' ? 'Sign in <span>↗</span>' : 'Create account <span>↗</span>'; if (password) { password.autocomplete = tab === 'login' ? 'current-password' : 'new-password'; password.minLength = tab === 'register' ? 8 : 0; password.required = true; } const nameInput = $('#auth-form input[name="name"]'); if (nameInput) nameInput.required = tab === 'register'; const err = $('#auth-error'); if (err) err.textContent = ''; }
$('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
setTab('login');
$('#auth-form')?.addEventListener('submit', async e => { e.preventDefault(); const form = e.currentTarget, body = Object.fromEntries(new FormData(form).entries()); const submit = $('#auth-submit'); submit.disabled = true; $('#auth-error').textContent = ''; try { if (state.pendingEmail) { const data = await api('/auth/verify', { method: 'POST', body: JSON.stringify({ email: state.pendingEmail, code: body.code }) }); state.token = data.token; state.user = data.user; localStorage.setItem('fai_token', state.token); state.pendingEmail = null; showApp(); return; } if (state.tab === 'register' && (!String(body.name || '').trim() || !String(body.email || '').trim() || String(body.password || '').length < 8)) throw new Error('Enter your name, a valid email address, and a password with at least 8 characters.'); if (state.tab === 'login' && (!String(body.email || '').trim() || !body.password)) throw new Error('Enter your email address and password.'); const data = await api(state.tab === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: JSON.stringify(body) }); if (data.verificationRequired) { state.pendingEmail = data.email; $('#verify-wrap').classList.remove('hidden'); $('#name-wrap').classList.add('hidden'); form.querySelector('input[name="email"]').readOnly = true; form.querySelector('input[name="email"]').value = data.email; form.querySelector('input[name="password"]').closest('.field').classList.add('hidden'); $('#auth-submit').innerHTML = 'Verify email <span>✓</span>'; $('#auth-error').textContent = data.message; return; } if (!data.token || !data.user) throw new Error('The server did not return a valid login session. Please try again.'); state.token = data.token; state.user = data.user; localStorage.setItem('fai_token', state.token); showApp(); } catch (err) { $('#auth-error').textContent = err.message || 'Unable to complete your request. Please try again.'; } finally { submit.disabled = false; } });
// Start authentication immediately so unrelated dashboard initialization cannot block sign-in.
boot();
async function boot() { if (!state.token) return showAuth(); try { const data = await api('/auth/me'); state.user = data.user; showApp(); } catch { localStorage.removeItem('fai_token'); state.token = null; showAuth(); } }
async function checkEngine() { try { const data = await api('/api/status'), engine = data.engine || {}, ready = engine.online === true; $('#engine-dot').style.background = ready ? '#72d5a2' : '#d8a34f'; $('#engine-label').textContent = ready ? 'Groq AI connected' : (engine.error || 'Groq API key required'); $('#engine-dot').parentElement.classList.toggle('online', ready); $('#model-name').textContent = engine.model || 'Groq hosted AI'; } catch { $('#engine-dot').style.background = '#d8a34f'; $('#engine-label').textContent = 'AI connection unavailable'; $('#model-name').textContent = 'Groq hosted AI'; } }
async function loadHistory() { try { const data = await api('/api/conversations'); const list = (data.conversations || []).filter(c => !state.search || c.title.toLowerCase().includes(state.search.toLowerCase())); const h = $('#history'); h.innerHTML = list.length ? '' : '<div class="empty-history">Your conversations will appear here.</div>'; list.forEach(c => { const row = document.createElement('div'); row.className = 'history-row' + (c.id === state.conversationId ? ' active' : ''); const b = document.createElement('button'); b.className = 'history-item'; b.textContent = '◷  ' + c.title; b.title = c.title; b.onclick = () => openConversation(c.id); const del = document.createElement('button'); del.className = 'history-del'; del.textContent = '×'; del.title = 'Delete conversation'; del.onclick = async (ev) => { ev.stopPropagation(); if (!confirm('Delete this conversation?')) return; try { await api('/api/conversations/' + c.id, { method: 'DELETE' }); if (state.conversationId === c.id) newChat(); loadHistory(); toast('Conversation deleted'); } catch (e) { toast(e.message); } }; row.append(b, del); h.append(row); }); } catch {} }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// NEW: Simple markdown - bold, code, lists, headings - no library needed, safe
function renderMarkdown(text) { let html = escapeHtml(text); html = html.replace(/```([\s\S]*?)```/g, (m, code) => '<pre><code>' + code.trim() + '</code></pre>'); html = html.replace(/`([^`]+)`/g, '<code>$1</code>'); html = html.replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>'); html = html.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|\n)- (.*)/g, '$1<li>$2</li>'); if (html.includes('<li>')) html = html.replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>'); return html.replace(/\n/g, '<br>'); }
async function copyMessage(button, node) { const value = node.innerText || ''; if (!value.trim()) return toast('There is no text to copy yet.'); try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value); else { const area = document.createElement('textarea'); area.value = value; document.body.append(area); area.select(); document.execCommand('copy'); area.remove(); } const old = button.textContent; button.textContent = '✓ Copied'; button.classList.add('copied'); toast('Response copied'); setTimeout(() => { button.textContent = old; button.classList.remove('copied'); }, 1600); } catch { toast('Copy unavailable. Select the response text to copy it.'); } }
function addMessage(role, content) { $('#welcome')?.classList.add('hidden'); $('#messages')?.classList.remove('hidden'); const el = document.createElement('div'); el.className = 'message ' + role; const avatar = document.createElement('div'); avatar.className = 'msg-avatar'; avatar.textContent = role === 'user' ? '●' : '✳'; const body = document.createElement('div'); body.className = 'message-body'; const heading = document.createElement('div'); heading.className = 'role'; heading.textContent = role === 'user' ? 'You' : 'FACELESS AI'; const node = document.createElement('div'); node.className = 'message-content'; if (role === 'assistant') node.innerHTML = renderMarkdown(content); else node.textContent = content; body.append(heading, node); if (role === 'assistant') { const actions = document.createElement('div'); actions.className = 'message-actions'; const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'message-copy'; copy.textContent = 'Copy'; copy.onclick = () => copyMessage(copy, node); const regen = document.createElement('button'); regen.type = 'button'; regen.className = 'message-copy'; regen.textContent = '↻ Regenerate'; regen.onclick = () => regenerateLast(); actions.append(copy, regen); body.append(actions); } el.append(avatar, body); $('#messages').append(el); $('#messages').scrollTop = $('#messages').scrollHeight; return el; }
async function openConversation(id) { try { const data = await api('/api/conversations/' + id); state.conversationId = id; state.localHistory = data.messages.map(m => ({ role: m.role, content: m.content })); $('#messages').innerHTML = ''; $('#welcome')?.classList.add('hidden'); $('#messages')?.classList.remove('hidden'); data.messages.forEach(m => addMessage(m.role, m.content)); loadHistory(); } catch (e) { toast(e.message); } }
function newChat() { state.conversationId = null; state.localHistory = []; $('#messages').innerHTML = ''; $('#messages')?.classList.add('hidden'); $('#welcome')?.classList.remove('hidden'); $('#message-input')?.focus(); loadHistory(); }
async function regenerateLast() { if (state.busy || !state.localHistory.length) return; const lastUser = [...state.localHistory].reverse().find(m => m.role === 'user'); if (!lastUser) return; const lastEl = document.querySelector('#messages .message.assistant:last-child'); if (lastEl) lastEl.remove(); const pending = addMessage('assistant', 'Connecting…'); pending.querySelector('.message-content').classList.add('typing'); state.busy = true; try { await runHostedChat(lastUser.content, pending, [], true); } catch (e) { pending.querySelector('.message-content').textContent = e.message; } finally { state.busy = false; } }
$('#new-chat').onclick = newChat;
$$('[data-prompt]').forEach(b => b.addEventListener('click', () => { $('#message-input').value = b.dataset.prompt; $('#message-input').focus(); }));
$('#message-input')?.addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 180) + 'px'; });
$('#message-input')?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form').requestSubmit(); } });
// NEW: Stop button + search - add <button id="stop-button">Stop</button> and <input id="history-search"> in index.html, or they are ignored safely
$('#stop-button')?.addEventListener('click', () => { if (state.abort) { state.abort.abort(); state.abort = null; toast('Stopped'); } });
$('#history-search')?.addEventListener('input', e => { state.search = e.target.value; loadHistory(); });
async function runHostedChat(message, pending, attachments = [], isRegen = false) {
  const node = pending.querySelector('.message-content');
  const prompt = message;
  if (attachments.some(a => a.type && a.type.startsWith('image/'))) toast('The selected Groq text model does not interpret image attachments. Text and document attachments are supported.');
  node.innerHTML = 'Connecting to FACELESS AI…'; node.classList.add('typing');
  state.abort = new AbortController();
  const stopBtn = $('#stop-button'); if (stopBtn) stopBtn.classList.remove('hidden');
  try {
    const response = await fetch('/api/chat/stream', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token }, body: JSON.stringify({ message: prompt, conversationId: state.conversationId, attachments }), signal: state.abort.signal });
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error?.message || 'The hosted AI request failed.'); }
    if (!response.body) throw new Error('The server did not provide a response stream.');
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '', answer = '';
    while (true) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const events = buffer.split('\n\n'); buffer = events.pop() || ''; for (const event of events) { const line = event.split('\n').find(part => part.startsWith('data:')); if (!line) continue; let data; try { data = JSON.parse(line.slice(5).trim()); } catch { continue; } if (data.error) throw new Error(data.error); if (typeof data.content === 'string') { answer += data.content; node.innerHTML = renderMarkdown(answer); node.classList.remove('typing'); $('#messages').scrollTop = $('#messages').scrollHeight; } if (data.done) { state.conversationId = data.conversationId || state.conversationId; if (data.model) $('#model-name').textContent = data.model; } } }
    if (!answer) throw new Error('Groq returned an empty response. Please try again.');
    if (!isRegen) state.localHistory.push({ role: 'user', content: message }, { role: 'assistant', content: answer });
    node.classList.remove('typing'); $('#engine-label').textContent = 'Groq AI connected'; loadHistory();
  } finally { state.abort = null; if (stopBtn) stopBtn.classList.add('hidden'); }
}
$('#chat-form')?.addEventListener('submit', async e => {
  e.preventDefault(); if (state.busy) return;
  const input = $('#message-input'), message = input.value.trim(); if (!message && !state.attachments.length) return;
  state.busy = true; $('#send-button').disabled = true; input.value = ''; input.style.height = 'auto';
  const attachments = state.attachments.slice(); state.attachments = []; renderAttachments();
  addMessage('user', message + (attachments.length ? '\n📎 ' + attachments.map(a => a.name).join(', ') : ''));
  const pending = addMessage('assistant', 'Connecting…'); pending.querySelector('.message-content').classList.add('typing');
  try { await runHostedChat(message, pending, attachments); } catch (err) { if (err.name === 'AbortError') { pending.querySelector('.message-content').innerHTML = renderMarkdown(pending.querySelector('.message-content').innerText + '\n\n*(Stopped)*'); } else { pending.querySelector('.message-content').textContent = err.message; checkEngine(); } pending.querySelector('.message-content').classList.remove('typing'); } finally { state.busy = false; $('#send-button').disabled = false; input.focus(); }
});
function switchView(view) { const chat = view === 'chat'; $('#chat-view')?.classList.toggle('hidden', !chat); $('#developer-view')?.classList.toggle('hidden', view !== 'developer'); $('#admin-view')?.classList.toggle('hidden', view !== 'admin'); $('#page-name').textContent = chat ? 'AI Chat' : view === 'admin' ? 'Admin console' : 'API & Developers'; $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view)); if (view === 'developer') loadKeys(); if (view === 'admin') loadAdmin(); }
$$('.nav-item').forEach(b => b.onclick = () => { if (b.dataset.view === 'admin' && state.user.role !== 'admin') return toast('Administrator access required'); switchView(b.dataset.view); $('#sidebar')?.classList.remove('open'); });
async function loadKeys() { try { const data = await api('/api/keys'); $('#keys-list').innerHTML = data.keys.length ? '' : '<div class="empty-keys">No API keys yet. Create one to connect your application.</div>'; data.keys.forEach(k => { const row = document.createElement('div'); row.className = 'key-row'; row.innerHTML = '<span>' + escapeHtml(k.name) + '</span><code>' + escapeHtml(k.key_prefix) + '••••••</code><button>Revoke</button>'; row.querySelector('button').onclick = async () => { if (!confirm('Revoke this API key?')) return; await api('/api/keys/' + k.id, { method: 'DELETE' }); loadKeys(); }; $('#keys-list').append(row); }); } catch (e) { $('#keys-list').textContent = e.message; } }
$('#create-key').onclick = async () => { const name = prompt('Name this API key:', 'My application'); if (name === null) return; try { const data = await api('/api/keys', { method: 'POST', body: JSON.stringify({ name }) }); await loadKeys(); const overlay = document.createElement('div'); overlay.className = 'auth-screen'; overlay.innerHTML = '<div class="auth-card"><div class="brand-mark">✓</div><h2>API key created</h2><p class="muted">Copy it now. It will not be displayed again.</p><pre></pre><button class="primary full">Copy key</button><button class="copy-btn" style="margin-top:12px">Close</button></div>'; overlay.querySelector('pre').textContent = data.key; overlay.querySelector('.primary').onclick = async () => { await navigator.clipboard.writeText(data.key); toast('API key copied'); }; overlay.querySelector('.copy-btn').onclick = () => overlay.remove(); document.body.append(overlay); } catch (e) { toast(e.message); } };
$('#copy-example').onclick = async () => { const text = 'curl -X POST https://YOUR-HOST/v1/chat/completions -H "Authorization: Bearer fai_YOUR_KEY" -H "Content-Type: application/json" -d \'{"model":"openai/gpt-oss-120b","messages":[{"role":"user","content":"Hello"}]}\''; await navigator.clipboard.writeText(text); toast('Example copied'); };
async function loadAdmin() { try { const [overview, users, usage, models] = await Promise.all([api('/api/admin/overview'), api('/api/admin/users'), api('/api/admin/usage'), api('/api/admin/models')]); const t = overview.totals; $('#admin-stats').innerHTML = [['USERS', t.users], ['CHATS', t.conversations], ['API REQUESTS', t.requests], ['TOKENS USED', Number(t.tokens).toLocaleString()]].map(x => '<div class="stat-card"><small>' + x[0] + '</small><b>' + x[1] + '</b></div>').join(''); $('#admin-engine-status').textContent = 'Groq hosted inference'; $('#usage-chart').innerHTML = overview.recent.length ? overview.recent.map(d => '<div class="usage-day"><div class="usage-bar" style="height:' + Math.max(5, Math.min(100, Number(d.requests) * 8)) + '%"></div><small>' + escapeHtml(d.day.slice(5)) + '</small><b>' + d.requests + '</b></div>').join('') : '<p class="muted small">No request data yet.</p>'; $('#admin-users').innerHTML = users.users.map(u => '<tr><td><b>' + escapeHtml(u.name) + '</b><small>' + escapeHtml(u.email) + '</small></td><td>' + escapeHtml(u.role) + '</td><td>' + u.conversations + '</td><td>' + u.api_keys + '</td><td>' + escapeHtml(u.created_at) + '</td><td><button class="table-action" data-role="' + u.id + '">' + (u.role === 'admin' ? 'Make user' : 'Make admin') + '</button> <button class="table-action danger" data-delete="' + u.id + '">Delete</button></td></tr>').join(''); $$('[data-role]').forEach(b => b.onclick = async () => { const user = users.users.find(u => u.id === b.dataset.role); try { await api('/api/admin/users/' + user.id + '/role', { method: 'PATCH', body: JSON.stringify({ role: user.role === 'admin' ? 'user' : 'admin' }) }); toast('User role updated'); loadAdmin(); } catch (e) { toast(e.message); } }); $$('[data-delete]').forEach(b => b.onclick = async () => { if (!confirm('Permanently delete this user and their conversations and API keys?')) return; try { await api('/api/admin/users/' + b.dataset.delete, { method: 'DELETE' }); toast('User deleted'); loadAdmin(); } catch (e) { toast(e.message); } }); $('#admin-usage').innerHTML = usage.events.length ? usage.events.map(x => '<tr><td>' + escapeHtml(x.email || 'Deleted user') + '</td><td>' + escapeHtml(x.endpoint) + '</td><td>' + escapeHtml(x.model || '—') + '</td><td>' + (Number(x.prompt_tokens || 0) + Number(x.completion_tokens || 0)) + '</td><td>' + escapeHtml(x.created_at) + '</td></tr>').join('') : '<tr><td colspan="5">No API activity recorded yet.</td></tr>'; renderModels(models); } catch (e) { toast('Admin panel: ' + e.message); } }
function renderModels(data) { const model = data.defaultModel || 'openai/gpt-oss-120b'; $('#models-list').innerHTML = '<div class="model-row"><div><b>' + escapeHtml(model) + '</b><small>Hosted by Groq · no local model download</small></div><span class="model-default">ACTIVE</span></div>'; const controls = document.querySelector('.model-controls'); if (controls) controls.classList.add('hidden'); const progress = $('#model-progress'); if (progress) progress.textContent = 'Model hosting and updates are managed by Groq.'; }
$('#pull-model').onclick = async () => { const name = $('#model-pull-name').value.trim(); if (!name) return toast('Enter a model name first'); $('#pull-model').disabled = true; $('#model-progress').textContent = 'Connecting to model server…'; try { const response = await fetch('/api/admin/models/pull', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + state.token }, body: JSON.stringify({ name }) }); if (!response.ok) { const d = await response.json(); throw new Error(d.error?.message || 'Download failed'); } const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = ''; while (true) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const events = buffer.split('\n\n'); buffer = events.pop() || ''; for (const event of events) { const line = event.split('\n').find(x => x.startsWith('data: ')); if (!line) continue; const d = JSON.parse(line.slice(6)); if (d.error) throw new Error(d.error); $('#model-progress').textContent = d.done ? 'Model download complete.' : (d.status || 'Downloading…') + (d.total ? ' · ' + Math.round((d.completed || 0) / d.total * 100) + '%' : ''); } } toast('Model ready'); $('#model-pull-name').value = ''; loadAdmin(); checkEngine(); } catch (e) { $('#model-progress').textContent = e.message; toast(e.message); } finally { $('#pull-model').disabled = false; } };
$('#attach-files').onclick = () => $('#file-input').click();
$('#file-input').onchange = async e => { const selected = Array.from(e.target.files || []); if (!selected.length) return; const form = new FormData(); selected.forEach(file => form.append('files', file)); $('#attachment-list').textContent = 'Uploading ' + selected.length + ' file(s)…'; try { const response = await fetch('/api/files', { method: 'POST', headers: { authorization: 'Bearer ' + state.token }, body: form }); const data = await response.json(); if (!response.ok) throw new Error(data.error?.message || 'Upload failed'); state.attachments.push(...data.files); renderAttachments(); } catch (err) { toast(err.message); $('#attachment-list').textContent = ''; } e.target.value = ''; };
function renderAttachments() { $('#attachment-list').innerHTML = state.attachments.map((a, i) => '<span class="attachment-chip">' + escapeHtml(a.name) + ' <button type="button" data-attachment="' + i + '">×</button></span>').join(''); $$('[data-attachment]').forEach(b => b.onclick = () => { state.attachments.splice(Number(b.dataset.attachment), 1); renderAttachments(); }); }
$('#profile-button').onclick = () => $('#profile-menu')?.classList.toggle('hidden');
$('#logout').onclick = () => { localStorage.removeItem('fai_token'); state.token = null; state.user = null; showAuth(); };
// Theme switching is handled by the persistent theme controller below.
$('#open-sidebar').onclick = () => $('#sidebar')?.classList.add('open'); $('#close-sidebar').onclick = () => $('#sidebar')?.classList.remove('open');
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); newChat(); } });


// FACELESS AI quality-of-life features
(function initWorkspaceFeatures() {
  const draftKey = () => 'fai_draft_' + (state.user?.id || 'guest');
  const input = $('#message-input');

  // Restore and automatically save the user's unfinished prompt on this device.
  if (input) {
    try { input.value = localStorage.getItem(draftKey()) || ''; } catch {}
    input.addEventListener('input', () => {
      try { localStorage.setItem(draftKey(), input.value); } catch {}
      updatePromptCount();
    });
    updatePromptCount();
  }

  function updatePromptCount() {
    if (!input) return;
    let counter = $('#prompt-counter');
    if (!counter) {
      counter = document.createElement('small');
      counter.id = 'prompt-counter';
      counter.style.cssText = 'display:block;text-align:right;color:var(--muted);font-size:10px;padding:4px 6px 0';
      $('#chat-form')?.append(counter);
    }
    const length = input.value.length;
    counter.textContent = length.toLocaleString() + ' characters';
    counter.style.color = length > 11000 ? '#ff8e9b' : 'var(--muted)';
  }

  // Restore a draft after login as well, when the user identity becomes available.
  const originalShowApp = showApp;
  showApp = function() {
    originalShowApp();
    if (input) {
      try {
        const saved = localStorage.getItem(draftKey());
        if (saved && !input.value) input.value = saved;
      } catch {}
      updatePromptCount();
    }
  };

  // Keep the theme choice between visits.
  const savedTheme = (() => { try { return localStorage.getItem('fai_theme') || 'dark'; } catch { return 'dark'; } })();
  document.documentElement.setAttribute('data-theme', savedTheme);
  document.addEventListener('click', event => {
    if (!event.target.closest('#theme-toggle')) return;
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('fai_theme', next); } catch {}
    toast(next === 'dark' ? 'Dark theme enabled' : 'Light theme enabled');
  });

  // Useful desktop and mobile keyboard shortcuts.
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.abort) {
      state.abort.abort();
      state.abort = null;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === '/' && !event.shiftKey) {
      event.preventDefault();
      input?.focus();
    } else if (key === 'n' && event.shiftKey) {
      event.preventDefault();
      if (!state.busy) newChat();
    } else if (key === 'e' && event.shiftKey) {
      event.preventDefault();
      $('#export-chat')?.click();
    }
  });

  // Clear the local draft only after a message has actually been submitted.
  $('#chat-form')?.addEventListener('submit', () => {
    try { localStorage.removeItem(draftKey()); } catch {}
  });
})();
