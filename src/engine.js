const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const MODEL = process.env.OLLAMA_MODEL || 'llama3.2:3b';

async function listModels() {
  const response = await fetch(OLLAMA_URL + '/api/tags', { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Local model server returned ' + response.status);
  const data = await response.json();
  return (data.models || []).map(m => ({ id: m.name, size: m.size, modified_at: m.modified_at }));
}

async function chat(messages, options = {}) {
  const response = await fetch(OLLAMA_URL + '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: options.model || MODEL,
      messages,
      stream: false,
      options: { temperature: options.temperature ?? 0.7, num_ctx: 4096 }
    }),
    signal: AbortSignal.timeout(180000)
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error('Local AI engine error (' + response.status + '): ' + body.slice(0, 300));
  }
  const data = await response.json();
  return {
    id: 'chatcmpl-' + require('crypto').randomUUID(),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: data.model || options.model || MODEL,
    choices: [{ index: 0, message: data.message, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: data.prompt_eval_count || 0,
      completion_tokens: data.eval_count || 0,
      total_tokens: (data.prompt_eval_count || 0) + (data.eval_count || 0)
    }
  };
}

async function health() {
  try {
    const models = await listModels();
    return { online: true, model: MODEL, installedModels: models };
  } catch (error) {
    return { online: false, model: MODEL, error: error.message, installedModels: [] };
  }
}

module.exports = { chat, health, listModels, MODEL };
