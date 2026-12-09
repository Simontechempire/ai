require('dotenv').config();
const express=require('express'),path=require('path'),crypto=require('crypto'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),helmet=require('helmet'),cors=require('cors'),rateLimit=require('express-rate-limit');
const {v4:uuid}=require('uuid');const db=require('./db');const engine=require('./engine');
const app=express(),PORT=Number(process.env.PORT||3000),HOST=process.env.HOST||'0.0.0.0';
const JWT_SECRET=process.env.JWT_SECRET;
if(process.env.NODE_ENV==='production'&&(!JWT_SECRET||JWT_SECRET.length<32))throw new Error('Set a strong JWT_SECRET (at least 32 characters) before production.');
const secret=JWT_SECRET||'development-only-change-this-secret-before-deploying';
const savedModel=db.prepare("SELECT value FROM settings WHERE key='default_model'").get();
if(savedModel)engine.setDefaultModel(savedModel.value);
app.use(helmet({contentSecurityPolicy:false}));app.use(cors({origin:process.env.CORS_ORIGIN||true}));app.use(express.json({limit:'1mb'}));app.use(express.static(path.join(__dirname,'..','public')));
app.use('/auth',rateLimit({windowMs:15*60*1000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}));
const adminEmail=process.env.ADMIN_EMAIL,adminPassword=process.env.ADMIN_PASSWORD;
if(adminEmail&&adminPassword&&adminPassword!=='change-this-admin-password'){
 const existingAdmin=db.prepare('SELECT id FROM users WHERE email=?').get(adminEmail);
 if(!existingAdmin)db.prepare('INSERT INTO users(id,name,email,password_hash,role) VALUES(?,?,?,?,?)').run(uuid(),'Administrator',adminEmail,bcrypt.hashSync(adminPassword,12),'admin');
 else db.prepare("UPDATE users SET role='admin' WHERE id=?").run(existingAdmin.id);
}
function signToken(user){return jwt.sign({sub:user.id,role:user.role},secret,{expiresIn:'7d'});}
function auth(req,res,next){const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!token)return res.status(401).json({error:{message:'Sign in to continue.'}});
 try{const payload=jwt.verify(token,secret),user=db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(payload.sub);if(!user)return res.status(401).json({error:{message:'Account not found.'}});req.user=user;next();}
 catch{return res.status(401).json({error:{message:'Invalid or expired session.'}});}}
function admin(req,res,next){if(req.user?.role!=='admin')return res.status(403).json({error:{message:'Administrator access required.'}});next();}
function apiKeyAuth(req,res,next){const key=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!key.startsWith('fai_'))return res.status(401).json({error:{message:'A FACELESS API key is required.'}});
 const hash=crypto.createHash('sha256').update(key).digest('hex'),row=db.prepare('SELECT users.id,users.role FROM api_keys JOIN users ON users.id=api_keys.user_id WHERE api_keys.key_hash=?').get(hash);
 if(!row)return res.status(401).json({error:{message:'Invalid API key.'}});db.prepare('UPDATE api_keys SET last_used_at=CURRENT_TIMESTAMP WHERE key_hash=?').run(hash);req.apiUser=row;next();}
function safeError(res,error){const message=error.message||'Unexpected server error',status=/fetch failed|ECONNREFUSED|Local model server|Local AI engine/i.test(message)?503:500;res.status(status).json({error:{message:status===503?'The self-hosted AI engine is unavailable. Check Ollama and the selected model.':message}});}
function recordUsage(userId,endpoint,model,usage={}){db.prepare('INSERT INTO usage_events(id,user_id,endpoint,model,prompt_tokens,completion_tokens) VALUES(?,?,?,?,?,?)').run(uuid(),userId,endpoint,model||null,usage.prompt_tokens||0,usage.completion_tokens||0);}
app.get('/health',async(_req,res)=>res.json({status:'ok',service:'FACELESS AI API',engine:await engine.health()}));
app.get('/api/status',async(_req,res)=>res.json({name:'FACELESS AI',engine:await engine.health()}));
app.post('/auth/register',async(req,res)=>{const{name,email,password}=req.body||{};if(!name||!email||!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length<8)return res.status(400).json({error:{message:'Provide a name, valid email and password of at least 8 characters.'}});
 try{const id=uuid();db.prepare('INSERT INTO users(id,name,email,password_hash) VALUES(?,?,?,?)').run(id,String(name).trim().slice(0,80),email.trim().toLowerCase(),await bcrypt.hash(password,12));const user=db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(id);res.status(201).json({token:signToken(user),user});}
 catch(error){if(String(error.code).includes('CONSTRAINT'))return res.status(409).json({error:{message:'An account with that email already exists.'}});safeError(res,error);}});
app.post('/auth/login',async(req,res)=>{const{email,password}=req.body||{},row=db.prepare('SELECT * FROM users WHERE email=?').get(String(email||'').trim().toLowerCase());if(!row||!(await bcrypt.compare(String(password||''),row.password_hash)))return res.status(401).json({error:{message:'Incorrect email or password.'}});const user={id:row.id,name:row.name,email:row.email,role:row.role};res.json({token:signToken(user),user});});
app.get('/auth/me',auth,(req,res)=>res.json({user:req.user}));
app.get('/api/conversations',auth,(req,res)=>res.json({conversations:db.prepare('SELECT id,title,created_at,updated_at FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 100').all(req.user.id)}));
app.get('/api/conversations/:id',auth,(req,res)=>{const conversation=db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(req.params.id,req.user.id);if(!conversation)return res.status(404).json({error:{message:'Conversation not found.'}});res.json({conversation,messages:db.prepare('SELECT role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at').all(conversation.id)});});
app.delete('/api/conversations/:id',auth,(req,res)=>{const result=db.prepare('DELETE FROM conversations WHERE id=? AND user_id=?').run(req.params.id,req.user.id);res.json({deleted:result.changes>0});});
async function prepareChat(req,res){const{message,conversationId}=req.body||{};if(typeof message!=='string'||!message.trim()||message.length>12000){res.status(400).json({error:{message:'Message must contain 1–12,000 characters.'}});return null;}
 let conversation=conversationId&&db.prepare('SELECT * FROM conversations WHERE id=? AND user_id=?').get(conversationId,req.user.id);if(conversationId&&!conversation){res.status(404).json({error:{message:'Conversation not found.'}});return null;}
 if(!conversation){const id=uuid(),title=message.trim().slice(0,55);db.prepare('INSERT INTO conversations(id,user_id,title) VALUES(?,?,?)').run(id,req.user.id,title);conversation={id,title};}
 db.prepare('INSERT INTO messages(id,conversation_id,role,content) VALUES(?,?,?,?)').run(uuid(),conversation.id,'user',message.trim());
 const history=db.prepare('SELECT role,content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 20').all(conversation.id).reverse();
 return{conversation,history};}
app.post('/api/chat',auth,async(req,res)=>{try{const prepared=await prepareChat(req,res);if(!prepared)return;const result=await engine.chat([{role:'system',content:'You are FACELESS AI, a helpful, honest and capable AI assistant. Be clear and accurate.'},...prepared.history]);const answer=result.choices[0].message.content;
 db.prepare('INSERT INTO messages(id,conversation_id,role,content) VALUES(?,?,?,?)').run(uuid(),prepared.conversation.id,'assistant',answer);db.prepare('UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(prepared.conversation.id);recordUsage(req.user.id,'dashboard',result.model,result.usage);
 res.json({conversationId:prepared.conversation.id,title:prepared.conversation.title,message:answer,model:result.model,usage:result.usage});}catch(error){safeError(res,error);}});
app.post('/api/chat/stream',auth,async(req,res)=>{let prepared;try{prepared=await prepareChat(req,res);if(!prepared)return;
 res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders?.();
 let answer='',meta={model:engine.getDefaultModel(),usage:{}};for await(const part of engine.streamChat([{role:'system',content:'You are FACELESS AI, a helpful, honest and capable AI assistant. Be clear and accurate.'},...prepared.history])){answer+=part.content;res.write('data: '+JSON.stringify({content:part.content})+'\n\n');if(part.model)meta.model=part.model;}
 // Ollama stream generator returns its final metadata as iterator return value.
 const iteratorMeta=await Promise.resolve(meta);
 db.prepare('INSERT INTO messages(id,conversation_id,role,content) VALUES(?,?,?,?)').run(uuid(),prepared.conversation.id,'assistant',answer);
 db.prepare('UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?').run(prepared.conversation.id);
 recordUsage(req.user.id,'dashboard',meta.model,meta.usage);res.write('data: '+JSON.stringify({done:true,conversationId:prepared.conversation.id,title:prepared.conversation.title,model:meta.model,usage:meta.usage})+'\n\n');res.end();
 }catch(error){if(res.headersSent){res.write('data: '+JSON.stringify({error:'AI response failed: '+error.message})+'\n\n');res.end();}else safeError(res,error);}});
function validateMessages(messages,res){if(!Array.isArray(messages)||!messages.length||messages.length>40){res.status(400).json({error:{message:'messages must be a non-empty array (maximum 40).'}});return false;}if(!messages.every(m=>m&&['system','user','assistant'].includes(m.role)&&typeof m.content==='string')){res.status(400).json({error:{message:'Each message needs a valid role and string content.'}});return false;}return true;}
app.post('/v1/chat/completions',apiKeyAuth,async(req,res)=>{try{const{messages,model,temperature,stream}=req.body||{};if(!validateMessages(messages,res))return;
 if(stream){res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});res.flushHeaders?.();const id='chatcmpl-'+uuid(),created=Math.floor(Date.now()/1000),selected=model||engine.getDefaultModel();let finalUsage={};
 try{for await(const part of engine.streamChat(messages,{model,temperature})){res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model:selected,choices:[{index:0,delta:{content:part.content},finish_reason:null}]})+'\n\n');}
 res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created,model:selected,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');res.write('data: [DONE]\n\n');res.end();recordUsage(req.apiUser.id,'api',selected,finalUsage);
 }catch(e){res.write('data: '+JSON.stringify({error:{message:e.message}})+'\n\n');res.end();}return;}
 const result=await engine.chat(messages,{model,temperature});recordUsage(req.apiUser.id,'api',result.model,result.usage);res.json(result);
 }catch(error){safeError(res,error);}});
app.get('/v1/models',apiKeyAuth,async(_req,res)=>{try{res.json({object:'list',data:await engine.listModels()});}catch(error){safeError(res,error);}});
app.get('/v1/health',apiKeyAuth,async(_req,res)=>res.json(await engine.health()));
app.get('/api/keys',auth,(req,res)=>res.json({keys:db.prepare('SELECT id,name,key_prefix,created_at,last_used_at FROM api_keys WHERE user_id=? ORDER BY created_at DESC').all(req.user.id)}));
app.post('/api/keys',auth,(req,res)=>{const name=String(req.body?.name||'My application').trim().slice(0,60),key='fai_'+crypto.randomBytes(32).toString('hex'),id=uuid();db.prepare('INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix) VALUES(?,?,?,?,?)').run(id,req.user.id,name,crypto.createHash('sha256').update(key).digest('hex'),key.slice(0,12));res.status(201).json({id,name,key,warning:'Copy this key now. It will not be shown again.'});});
app.delete('/api/keys/:id',auth,(req,res)=>{const result=db.prepare('DELETE FROM api_keys WHERE id=? AND user_id=?').run(req.params.id,req.user.id);res.json({deleted:result.changes>0});});

// Admin-only platform control plane.
app.get('/api/admin/overview',auth,admin,async(_req,res)=>{const totals=db.prepare("SELECT (SELECT COUNT(*) FROM users) users,(SELECT COUNT(*) FROM conversations) conversations,(SELECT COUNT(*) FROM usage_events) requests,(SELECT COALESCE(SUM(prompt_tokens+completion_tokens),0) FROM usage_events) tokens").get();const recent=db.prepare("SELECT DATE(created_at) day,COUNT(*) requests,COALESCE(SUM(prompt_tokens+completion_tokens),0) tokens FROM usage_events WHERE created_at>=datetime('now','-6 days') GROUP BY DATE(created_at) ORDER BY day").all();res.json({totals,recent,engine:await engine.health()});});
app.get('/api/admin/users',auth,admin,(_req,res)=>res.json({users:db.prepare("SELECT u.id,u.name,u.email,u.role,u.created_at,COUNT(DISTINCT c.id) conversations,COUNT(DISTINCT k.id) api_keys FROM users u LEFT JOIN conversations c ON c.user_id=u.id LEFT JOIN api_keys k ON k.user_id=u.id GROUP BY u.id ORDER BY u.created_at DESC LIMIT 250").all()}));
app.patch('/api/admin/users/:id/role',auth,admin,(req,res)=>{const role=req.body?.role;if(!['user','admin'].includes(role))return res.status(400).json({error:{message:'Role must be user or admin.'}});if(req.params.id===req.user.id&&role!=='admin')return res.status(400).json({error:{message:'You cannot remove your own administrator role.'}});const result=db.prepare('UPDATE users SET role=? WHERE id=?').run(role,req.params.id);res.json({updated:result.changes>0});});
app.delete('/api/admin/users/:id',auth,admin,(req,res)=>{if(req.params.id===req.user.id)return res.status(400).json({error:{message:'You cannot delete your own account.'}});const result=db.prepare('DELETE FROM users WHERE id=?').run(req.params.id);res.json({deleted:result.changes>0});});
app.get('/api/admin/usage',auth,admin,(_req,res)=>{const rows=db.prepare("SELECT usage_events.id,usage_events.endpoint,usage_events.model,usage_events.prompt_tokens,usage_events.completion_tokens,usage_events.created_at,users.email FROM usage_events LEFT JOIN users ON users.id=usage_events.user_id ORDER BY usage_events.created_at DESC LIMIT 200").all();res.json({events:rows});});
app.get('/api/admin/models',auth,admin,async(_req,res)=>{try{res.json({models:await engine.listModels(),defaultModel:engine.getDefaultModel()});}catch(error){safeError(res,error);}});
app.put('/api/admin/models/default',auth,admin,(req,res)=>{try{const name=engine.setDefaultModel(req.body?.name);db.prepare("INSERT INTO settings(key,value) VALUES('default_model',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(name);res.json({defaultModel:name});}catch(error){res.status(400).json({error:{message:error.message}});}});
app.post('/api/admin/models/pull',auth,admin,async(req,res)=>{const name=String(req.body?.name||'').trim();if(!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,120}$/.test(name))return res.status(400).json({error:{message:'Enter a valid Ollama model name, e.g. llama3.2:3b.'}});res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders?.();try{await engine.pullModel(name,progress=>res.write('data: '+JSON.stringify(progress)+'\n\n'));res.write('data: '+JSON.stringify({done:true})+'\n\n');}catch(error){res.write('data: '+JSON.stringify({error:error.message})+'\n\n');}res.end();});
app.delete('/api/admin/models/:name',auth,admin,async(req,res)=>{try{const name=decodeURIComponent(req.params.name);if(name===engine.getDefaultModel())return res.status(400).json({error:{message:'Choose another default model before deleting this model.'}});await engine.deleteModel(name);res.json({deleted:true});}catch(error){safeError(res,error);}});
app.get('*',(req,res,next)=>{if(req.path.startsWith('/api/')||req.path.startsWith('/auth/')||req.path.startsWith('/v1/'))return next();res.sendFile(path.join(__dirname,'..','public','index.html'));});
app.use((req,res)=>res.status(404).json({error:{message:'Route not found.'}}));
app.listen(PORT,HOST,()=>console.log('FACELESS AI listening on http://'+HOST+':'+PORT));
