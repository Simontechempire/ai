const $ = s => document.querySelector(s);
const state = { token: localStorage.getItem('fai_token'), user: null, conversationId: null, tab: 'login', busy: false };
const api = async (url, options = {}) => {
  const response = await fetch(url, { ...options, headers: { 'content-type': 'application/json', ...(state.token ? { authorization: 'Bearer ' + state.token } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Request failed');
  return data;
};
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2600); }
function showAuth() { $('#auth-screen').classList.remove('hidden'); $('#app').classList.add('hidden'); }
function showApp() { $('#auth-screen').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#user-name').textContent = state.user.name; $('#user-email').textContent = state.user.email; $('#avatar').textContent = state.user.name[0].toUpperCase(); loadHistory(); checkEngine(); }
function setTab(tab) { state.tab = tab; document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab)); $('#name-wrap').classList.toggle('hidden', tab !== 'register'); $('#auth-submit').innerHTML = tab === 'login' ? 'Sign in <span>↗</span>' : 'Create account <span>↗</span>'; $('#auth-error').textContent = ''; }
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault(); const form = new FormData(e.currentTarget); const body = Object.fromEntries(form.entries());
  try { const data = await api(state.tab === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: JSON.stringify(body) }); state.token = data.token; state.user = data.user; localStorage.setItem('fai_token', state.token); showApp(); }
  catch (err) { $('#auth-error').textContent = err.message; }
});
async function boot() { if (!state.token) return showAuth(); try { const data = await api('/auth/me'); state.user = data.user; showApp(); } catch { localStorage.removeItem('fai_token'); state.token = null; showAuth(); } }
async function checkEngine() { try { const data = await api('/api/status'); const online = data.engine.online; $('#engine-dot').style.background = online ? '#72d5a2' : '#d8a34f'; $('#engine-label').textContent = online ? 'AI engine online' : 'AI engine offline'; $('#engine-dot').parentElement.classList.toggle('online', online); $('#model-name').textContent = data.engine.model || 'Local model'; } catch { $('#engine-label').textContent = 'Engine status unavailable'; } }
async function loadHistory() { try { const data = await api('/api/conversations'); $('#history').innerHTML = data.conversations.length ? '' : '<div class="empty-history">Your conversations will appear here.</div>'; data.conversations.forEach(c => { const b = document.createElement('button'); b.className = 'history-item' + (c.id === state.conversationId ? ' active' : ''); b.textContent = '◷  ' + c.title; b.title = c.title; b.onclick = () => openConversation(c.id); $('#history').append(b); }); } catch {} }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function addMessage(role, content) { $('#welcome').classList.add('hidden'); $('#messages').classList.remove('hidden'); const el = document.createElement('div'); el.className = 'message ' + role; el.innerHTML = '<div class="msg-avatar">' + (role === 'user' ? '●' : '✳') + '</div><div><div class="role">' + (role === 'user' ? 'You' : 'FACELESS AI') + '</div><div class="message-content">' + escapeHtml(content) + '</div></div>'; $('#messages').append(el); $('#messages').scrollTop = $('#messages').scrollHeight; return el; }
async function openConversation(id) { try { const data = await api('/api/conversations/' + id); state.conversationId = id; $('#messages').innerHTML = ''; $('#welcome').classList.add('hidden'); $('#messages').classList.remove('hidden'); data.messages.forEach(m => addMessage(m.role, m.content)); loadHistory(); } catch (e) { toast(e.message); } }
function newChat() { state.conversationId = null; $('#messages').innerHTML = ''; $('#messages').classList.add('hidden'); $('#welcome').classList.remove('hidden'); $('#message-input').focus(); loadHistory(); }
$('#new-chat').onclick = newChat;
document.querySelectorAll('[data-prompt]').forEach(b => b.addEventListener('click', () => { $('#message-input').value = b.dataset.prompt; $('#message-input').focus(); }));
$('#message-input').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 180) + 'px'; });
$('#message-input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form').requestSubmit(); } });
$('#chat-form').addEventListener('submit', async e => {
  e.preventDefault(); if (state.busy) return; const input = $('#message-input'); const message = input.value.trim(); if (!message) return;
  state.busy = true; $('#send-button').disabled = true; input.value = ''; input.style.height = 'auto'; addMessage('user', message); const pending = addMessage('assistant', 'Thinking…'); pending.querySelector('.message-content').classList.add('typing');
  try { const data = await api('/api/chat', { method: 'POST', body: JSON.stringify({ message, conversationId: state.conversationId }) }); state.conversationId = data.conversationId; pending.querySelector('.message-content').textContent = data.message; pending.querySelector('.message-content').classList.remove('typing'); loadHistory(); }
  catch (err) { pending.querySelector('.message-content').textContent = err.message; pending.querySelector('.message-content').classList.remove('typing'); }
  finally { state.busy = false; $('#send-button').disabled = false; input.focus(); }
});
function switchView(view) { const chat = view === 'chat'; $('#chat-view').classList.toggle('hidden', !chat); $('#developer-view').classList.toggle('hidden', chat); $('#page-name').textContent = chat ? 'AI Chat' : 'API & Developers'; document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view)); if (!chat) loadKeys(); }
document.querySelectorAll('.nav-item').forEach(b => b.onclick = () => switchView(b.dataset.view));
async function loadKeys() { try { const data = await api('/api/keys'); $('#keys-list').innerHTML = data.keys.length ? '' : '<div class="empty-keys">No API keys yet. Create one to connect your application.</div>'; data.keys.forEach(k => { const row = document.createElement('div'); row.className = 'key-row'; row.innerHTML = '<span>' + escapeHtml(k.name) + '</span><code>' + escapeHtml(k.key_prefix) + '••••••</code><button title="Revoke key">Revoke</button>'; row.querySelector('button').onclick = async () => { if (!confirm('Revoke this API key?')) return; await api('/api/keys/' + k.id, { method: 'DELETE' }); loadKeys(); }; $('#keys-list').append(row); }); } catch (e) { $('#keys-list').textContent = e.message; } }
$('#create-key').onclick = async () => { const name = prompt('Name this API key:', 'My application'); if (name === null) return; try { const data = await api('/api/keys', { method: 'POST', body: JSON.stringify({ name }) }); const key = data.key; await loadKeys(); const overlay = document.createElement('div'); overlay.className = 'auth-screen'; overlay.innerHTML = '<div class="auth-card"><div class="brand-mark">✓</div><h2>API key created</h2><p class="muted">Copy it now. It will not be displayed again.</p><pre></pre><button class="primary full">Copy key</button><button class="copy-btn" style="margin-top:12px">Close</button></div>'; overlay.querySelector('pre').textContent = key; overlay.querySelector('.primary').onclick = async () => { await navigator.clipboard.writeText(key); toast('API key copied'); }; overlay.querySelector('.copy-btn').onclick = () => overlay.remove(); document.body.append(overlay); } catch (e) { toast(e.message); } };
$('#copy-example').onclick = async () => { const text = 'curl -X POST https://YOUR-HOST/v1/chat/completions \\\n  -H "Authorization: Bearer fai_YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"model":"llama3.2:3b","messages":[{"role":"user","content":"Hello"}]}\''; await navigator.clipboard.writeText(text); toast('Example copied'); };
$('#profile-button').onclick = () => $('#profile-menu').classList.toggle('hidden');
$('#logout').onclick = () => { localStorage.removeItem('fai_token'); state.token = null; state.user = null; showAuth(); };
$('#theme-toggle').onclick = () => { document.body.classList.toggle('light'); toast('Theme toggle is ready for light theme styling'); };
$('#open-sidebar').onclick = () => $('#sidebar').classList.add('open');
$('#close-sidebar').onclick = () => $('#sidebar').classList.remove('open');
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); newChat(); } });
boot();
