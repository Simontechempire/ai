const crypto = require('crypto');
const GROQ_URL = 'https://api.groq.com/openai/v1';
let configuredModel = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

function apiKey() {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    const error = new Error('FACELESS AI is not connected yet. Add GROQ_API_KEY in Render → Environment, then redeploy.');
    error.status = 503;
    throw error;
  }
  return key;
}
function setDefaultModel(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,120}$/.test(name)) throw new Error('Invalid model name.');
  configuredModel = name;
  return configuredModel;
}
function getDefaultModel() { return configuredModel; }
function normalizeMessages(messages) {
  return messages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : String(m.content ?? '') }));
}
function explainError(status, bodyText, headers) {
  let providerMessage = '';
  let providerCode = '';
  try {
    const payload = JSON.parse(bodyText || '{}');
    providerMessage = payload.error?.message || payload.message || '';
    providerCode = payload.error?.code || payload.error?.type || '';
  } catch {
    providerMessage = String(bodyText || '').slice(0, 700);
  }
  if (status === 401) return 'Groq rejected the API key (401). Check that GROQ_API_KEY is correct in Render. Do not share the key. ' + providerMessage;
  if (status === 429) {
    const retry = headers?.get('retry-after');
    const resetTokens = headers?.get('x-ratelimit-reset-tokens');
    const resetRequests = headers?.get('x-ratelimit-reset-requests');
    const details = [];
    if (retry) details.push('Retry after ' + retry + ' seconds.');
    if (resetTokens) details.push('Token limit reset: ' + resetTokens + '.');
    if (resetRequests) details.push('Daily request limit reset: ' + resetRequests + '.');
    return 'Groq returned HTTP 429 (rate/quota limit). ' +
      (providerMessage || 'The model or organization has reached a Groq usage limit.') +
      (providerCode ? ' [' + providerCode + ']' : '') +
      (details.length ? ' ' + details.join(' ') : ' Check Groq Console → Limits and Usage to see which limit was reached and its reset time.');
  }
  if (status === 413) return 'Groq rejected this request because its input is too large for the current token limit. Shorten the conversation or attached text. ' + providerMessage;
  if (status === 402) return 'Groq reports a billing or payment issue for this account. Check Groq Console → Billing. ' + providerMessage;
  return 'Groq API error (' + status + '): ' + (providerMessage || String(bodyText || 'Unknown provider error').slice(0, 700));
}
async function chat(messages, options = {}) {
  const key = apiKey();
  let response;
  try {
    response = await fetch(GROQ_URL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: options.model || configuredModel,
        messages: normalizeMessages(messages),
        temperature: options.temperature ?? 0.7,
        max_completion_tokens: options.max_tokens || 1800,
        stream: false
      }),
      signal: AbortSignal.timeout(120000)
    });
  } catch (error) {
    if (error.status) throw error;
    throw new Error('Could not connect to Groq: ' + error.message);
  }
  if (!response.ok) { const status=response.status; const body=await response.text(); const error=new Error(explainError(status,body,response.headers)); error.status=status===401?502:status; throw error; }
  const data = await response.json();
  return {
    id: data.id || 'chatcmpl-' + crypto.randomUUID(),
    object: 'chat.completion',
    created: data.created || Math.floor(Date.now() / 1000),
    model: data.model || options.model || configuredModel,
    choices: data.choices || [],
    usage: data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  };
}
async function *streamChat(messages, options = {}) {
  const key = apiKey();
  let response;
  try {
    response = await fetch(GROQ_URL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({
        model: options.model || configuredModel,
        messages: normalizeMessages(messages),
        temperature: options.temperature ?? 0.7,
        max_completion_tokens: options.max_tokens || 1800,
        stream: true,
        stream_options: { include_usage: true }
      }),
      signal: AbortSignal.timeout(180000)
    });
  } catch (error) {
    if (error.status) throw error;
    throw new Error('Could not connect to Groq: ' + error.message);
  }
  if (!response.ok) { const status=response.status; const body=await response.text(); const error=new Error(explainError(status,body,response.headers)); error.status=status===401?502:status; throw error; }
  if (!response.body) throw new Error('Groq returned an empty streaming response.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', usage = {};
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() || '';
    for (const event of events) {
      const line = event.split('\n').find(v => v.startsWith('data:'));
      if (!line) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') continue;
      let item;
      try { item = JSON.parse(raw); } catch { continue; }
      if (item.error) throw new Error(item.error.message || 'Groq streaming error.');
      const content = item.choices?.[0]?.delta?.content;
      if (typeof content === 'string' && content) yield { content, model: item.model };
      if (item.usage) usage = item.usage;
    }
  }
  yield {
    done: true,
    model: options.model || configuredModel,
    usage: {
      prompt_tokens: usage.prompt_tokens || 0,
      completion_tokens: usage.completion_tokens || 0,
      total_tokens: usage.total_tokens || 0
    }
  };
}
async function listModels() {
  return [{ id: configuredModel, name: configuredModel, provider: 'Groq', hosted: true }];
}
async function health() {
  if (!process.env.GROQ_API_KEY) return { online: false, provider: 'Groq', configured: false, model: configuredModel, error: 'GROQ_API_KEY is not configured.' };
  try {
    const response = await fetch(GROQ_URL + '/models', {
      headers: { authorization: 'Bearer ' + process.env.GROQ_API_KEY },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return { online: false, provider: 'Groq', configured: true, model: configuredModel, error: 'Groq returned HTTP ' + response.status };
    return { online: true, provider: 'Groq', configured: true, model: configuredModel };
  } catch (error) {
    return { online: false, provider: 'Groq', configured: true, model: configuredModel, error: error.message };
  }
}
async function pullModel() { throw new Error('Models are hosted by Groq. Local model downloads are not used.'); }
async function deleteModel() { throw new Error('Groq-hosted models cannot be deleted from FACELESS AI.'); }
module.exports = { chat, streamChat, health, listModels, pullModel, deleteModel, setDefaultModel, getDefaultModel, MODEL: configuredModel };
