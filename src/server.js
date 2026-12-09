require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { v4: uuid } = require('uuid');
const db = require('./db');
const engine = require('./engine');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const JWT_SECRET = process.env.JWT_SECRET;
if (process.env.NODE_ENV === 'production' && (!JWT_SECRET || JWT_SECRET.length < 32)) {
  throw new Error('Set a strong JWT_SECRET (at least 32 characters) before production.');
}
const secret = JWT_SECRET || 'development-only-change-this-secret-before-deploying';
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN || true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));

const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword && adminPassword !== 'change-this-admin-password') {
  const found = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!found) db.prepare('INSERT INTO users (id,name,email,password_hash,role) VALUES (?,?,?,?,?)')
    .run(uuid(), 'Administrator', adminEmail, bcrypt.hashSync(adminPassword, 12), 'admin');
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, secret, { expiresIn: '7d' });
}
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: { message: 'Sign in to continue.' } });
  try {
    const payload = jwt.verify(token, secret);
    const user = db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(payload.sub);
    if (!user) return res.status(401).json({ error: { message: 'Account not found.' } });
    req.user = user;
    next();
  } catch { return res.status(401).json({ error: { message: 'Invalid or expired session.' } }); }
}
function apiKeyAuth(req, res, next) {
  const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!key.startsWith('fai_')) return res.status(401).json({ error: { message: 'A FACELESS API key is required.' } });
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const row = db.prepare('SELECT users.id,users.role FROM api_keys JOIN users ON users.id=api_keys.user_id WHERE api_keys.key_hash=?').get(hash);
  if (!row) return res.status(401).json({ error: { message: 'Invalid API key.' } });
  db.prepare('UPDATE api_keys SET last_used_at=CURRENT_TIMESTAMP WHERE key_hash=?').run(hash);
  req.apiUser = row;
  next();
}
function safeError(res, error) {
  const message = error.message || 'Unexpected server error';
  const status = /fetch failed|ECONNREFUSED|Local model server/i.test(message) ? 503 : 500;
  res.status(status).json({ error: { message: status === 503 ? 'The self-hosted AI engine is offline. Start Ollama and install a model.' : message } });
}

app.get('/health', async (_req, res) => res.json({ status: 'ok', service: 'FACELESS AI API', engine: await engine.health() }));
app.get('/api/status', async (_req, res) => res.json({ name: 'FACELESS AI', engine: await engine.health() }));

app.post('/auth/register', async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !/^\S+@\S+\.\S+$/.test(email) || typeof password !== 'string' || password.length < 8)
    return res.status(400).json({ error: { message: 'Provide a name, valid email and password of at least 8 characters.' } });
  try {
    const id = uuid();
    db.prepare('INSERT INTO users (id,name,email,password_hash) VALUES (?,?,?,?)')
      .run(id, String(name).trim().slice(0, 80), email.trim().toLowerCase(), await bcrypt.hash(password, 12));
    const user = db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(id);
    res.status(201).json({ token: signToken(user), user });
  } catch (error) {
    if (String(error.code).includes('CONSTRAINT')) return res.status(409).json({ error: { message: 'An account with that email already exists.' } });
    safeError(res, error);
  }
});
app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const row = db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').trim().toLowerCase());
  if (!row || !(await bcrypt.compare(String(password || ''), row.password_hash)))
    return res.status(401).json({ error: { message: 'Incorrect email or password.' } });
  const user = { id: row.id, name: row.name, email: row.email, role: row.role };
  res.json({ token: signToken(user), user });
});
app.get('/auth/me', auth, (req, res) => res.json({ user: req.user }));

app.get('/api/conversations', auth, (req, res) => {
  const rows = db.prepare('SELECT id,title,created_at,updated_at FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 100').all(req.user.id);
  res.json({ conversations: rows });
});
app.get('/api/conversations/:id', auth, (req, res) => {
  const conversation = db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!conversation) return res.status(404).json({ error: { message: 'Conversation not found.' } });
  const messages = db.prepare('SELECT role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at').all(conversation.id);
  res.json({ conversation, messages });
});
app.delete('/api/conversations/:id', auth, (req, res) => {
  const result = db.prepare('DELETE FROM conversations WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  res.json({ deleted: result.changes > 0 });
});
app.post('/api/chat', auth, async (req, res) => {
  try {
    const { message, conversationId } = req.body || {};
    if (typeof message !== 'string' || !message.trim() || message.length > 12000)
      return res.status(400).json({ error: { message: 'Message must contain 1–12,000 characters.' } });
    let conversation = conversationId && db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(conversationId, req.user.id);
    if (conversationId && !conversation) return res.status(404).json({ error: { message: 'Conversation not found.' } });
    if (!conversation) {
      const id = uuid();
      const title = message.trim().slice(0, 55);
      db.prepare('INSERT INTO conversations (id,user_id,title) VALUES (?,?,?)').run(id, req.user.id, title);
      conversation = { id, title };
    }
    db.prepare('INSERT INTO messages (id,conversation_id,role,content) VALUES (?,?,?,?)').run(uuid(), conversation.id, 'user', message.trim());
    const history = db.prepare('SELECT role,content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 20').all(conversation.id).reverse();
    const result = await engine.chat([{ role: 'system', content: 'You are FACELESS AI, a helpful, honest and capable AI assistant. Be clear and accurate.' }, ...history]);
    const answer = result.choices[0].message.content;
    db.prepare('INSERT INTO messages (id,conversation_id,role,content) VALUES (?,?,?,?)').run(uuid(), conversation.id, 'assistant', answer);
    db.prepare('UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(conversation.id);
    res.json({ conversationId: conversation.id, title: conversation.title, message: answer, model: result.model, usage: result.usage });
  } catch (error) { safeError(res, error); }
});

app.post('/v1/chat/completions', apiKeyAuth, async (req, res) => {
  try {
    const { messages, model, temperature } = req.body || {};
    if (!Array.isArray(messages) || !messages.length || messages.length > 40)
      return res.status(400).json({ error: { message: 'messages must be a non-empty array (maximum 40).' } });
    const allowed = messages.every(m => m && ['system','user','assistant'].includes(m.role) && typeof m.content === 'string');
    if (!allowed) return res.status(400).json({ error: { message: 'Each message needs a valid role and string content.' } });
    res.json(await engine.chat(messages, { model, temperature }));
  } catch (error) { safeError(res, error); }
});
app.get('/v1/models', apiKeyAuth, async (_req, res) => {
  try { res.json({ object: 'list', data: await engine.listModels() }); }
  catch (error) { safeError(res, error); }
});
app.get('/v1/health', apiKeyAuth, async (_req, res) => res.json(await engine.health()));

app.get('/api/keys', auth, (req, res) => {
  const keys = db.prepare('SELECT id,name,key_prefix,created_at,last_used_at FROM api_keys WHERE user_id=? ORDER BY created_at DESC').all(req.user.id);
  res.json({ keys });
});
app.post('/api/keys', auth, (req, res) => {
  const name = String(req.body?.name || 'My application').trim().slice(0, 60);
  const key = 'fai_' + crypto.randomBytes(32).toString('hex');
  const id = uuid();
  db.prepare('INSERT INTO api_keys (id,user_id,name,key_hash,key_prefix) VALUES (?,?,?,?,?)')
    .run(id, req.user.id, name, crypto.createHash('sha256').update(key).digest('hex'), key.slice(0, 12));
  res.status(201).json({ id, name, key, warning: 'Copy this key now. It will not be shown again.' });
});
app.delete('/api/keys/:id', auth, (req, res) => {
  const result = db.prepare('DELETE FROM api_keys WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  res.json({ deleted: result.changes > 0 });
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/') || req.path.startsWith('/v1/')) return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});
app.use((req, res) => res.status(404).json({ error: { message: 'Route not found.' } }));
app.listen(PORT, HOST, () => console.log('FACELESS AI listening on http://' + HOST + ':' + PORT));
