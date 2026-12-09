const crypto = require('crypto');
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
let configuredModel = process.env.OLLAMA_MODEL || 'llama3.2:3b';

function setDefaultModel(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,120}$/.test(name)) throw new Error('Invalid model name.');
  configuredModel = name;
  return configuredModel;
}
function getDefaultModel() { return configuredModel; }

async function listModels() {
  const response = await fetch(OLLAMA_URL + '/api/tags', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Local model server returned ' + response.status);
  const data = await response.json();
  return (data.models || []).map(m => ({ id: m.name, name: m.name, size: m.size, modified_at: m.modified_at, digest: m.digest }));
}
async function chat(messages, options = {}) {
  let response;
  try { response = await fetch(OLLAMA_URL + '/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: options.model || configuredModel, messages, stream: false, options: { temperature: options.temperature ?? 0.7, num_ctx: 4096 } }),
    signal: AbortSignal.timeout(180000)
  }); } catch (error) { throw new Error('Cannot connect to Ollama. Set OLLAMA_URL to the reachable Ollama server address and make sure the server is running. Details: ' + error.message); }
  if (!response.ok) throw new Error('Local AI engine error (' + response.status + '): ' + (await response.text()).slice(0, 300));
  const data = await response.json();
  return { id: 'chatcmpl-' + crypto.randomUUID(), object: 'chat.completion', created: Math.floor(Date.now()/1000), model: data.model || options.model || configuredModel,
    choices: [{ index: 0, message: data.message, finish_reason: 'stop' }],
    usage: { prompt_tokens: data.prompt_eval_count || 0, completion_tokens: data.eval_count || 0, total_tokens: (data.prompt_eval_count || 0)+(data.eval_count || 0) } };
}
async function *streamChat(messages, options = {}) {
  let response;
  try { response = await fetch(OLLAMA_URL + '/api/chat', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({model:options.model || configuredModel,messages,stream:true,options:{temperature:options.temperature ?? 0.7,num_ctx:4096}}),
    signal:AbortSignal.timeout(180000)
  }); } catch (error) { throw new Error('Cannot connect to Ollama. Set OLLAMA_URL to the reachable Ollama server address and make sure the server is running. Details: ' + error.message); }
  if (!response.ok) throw new Error('Local AI engine error ('+response.status+'): '+(await response.text()).slice(0,300));
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    buffer += decoder.decode(value,{stream:true});
    const lines = buffer.split('\n'); buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const item = JSON.parse(line);
      if (item.error) throw new Error(item.error);
      if (item.message?.content) yield {content:item.message.content,model:item.model};
      if (item.done) { yield {done:true,model:item.model || options.model || configuredModel,usage:{prompt_tokens:item.prompt_eval_count||0,completion_tokens:item.eval_count||0,total_tokens:(item.prompt_eval_count||0)+(item.eval_count||0)}}; return; }
    }
  }
  if (buffer.trim()) { const item=JSON.parse(buffer); if(item.error) throw new Error(item.error); if(item.message?.content) yield {content:item.message.content,model:item.model}; if(item.done) yield {done:true,model:item.model || options.model || configuredModel,usage:{prompt_tokens:item.prompt_eval_count||0,completion_tokens:item.eval_count||0,total_tokens:(item.prompt_eval_count||0)+(item.eval_count||0)}}; }
  return {model:options.model || configuredModel,usage:{prompt_tokens:0,completion_tokens:0,total_tokens:0}};
}
async function health() {
  try { const models = await listModels(); return {online:true,model:configuredModel,installedModels:models}; }
  catch(error) { return {online:false,model:configuredModel,error:error.message,installedModels:[]}; }
}
async function pullModel(name, onProgress) {
  const response = await fetch(OLLAMA_URL + '/api/pull', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,stream:true}),signal:AbortSignal.timeout(3600000)});
  if (!response.ok) throw new Error('Model download failed ('+response.status+'): '+(await response.text()).slice(0,200));
  const reader=response.body.getReader(), decoder=new TextDecoder(); let buffer='';
  while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split('\n');buffer=lines.pop()||'';for(const line of lines){if(!line.trim())continue;const item=JSON.parse(line);if(item.error)throw new Error(item.error);onProgress(item);}}
}
async function deleteModel(name) {
  const response=await fetch(OLLAMA_URL+'/api/delete',{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({name}),signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error('Could not delete model ('+response.status+'): '+(await response.text()).slice(0,200));
  return true;
}
module.exports={chat,streamChat,health,listModels,pullModel,deleteModel,setDefaultModel,getDefaultModel,MODEL:configuredModel};
