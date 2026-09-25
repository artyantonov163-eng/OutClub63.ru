import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {hash} from './data.mjs';
export class Cloud {
 constructor(config){this.config=config;this.token=null;}
 yc(args){
  const cmd=process.env.OUT_YC || (process.platform==='win32'?'yc.exe':'yc');
  try{return execFileSync(cmd,[...args,'--folder-id',this.config.folderId,'--format','json'],{encoding:'utf8',maxBuffer:16*1024*1024,timeout:240000,env:{...process.env,YC_CLI_INITIALIZATION_SILENCE:'true'}}).trim();}
  catch(e){throw Error(`Yandex CLI failed (${args.slice(0,4).join(' ')}); check sign-in/permissions. No credentials were printed.`);}
 }
 async auth(){
  if(this.token)return;
  try{const raw=this.yc(['iam','create-token']);this.token=raw.startsWith('{')?JSON.parse(raw).iam_token:raw.trim();if(typeof this.token!=='string'||!/^[A-Za-z0-9._-]+$/.test(this.token))throw Error();}
  catch{this.token=null;throw Error('Could not obtain an IAM token. Sign in using yc init.');}
 }
 async request(key,options={}){
  await this.auth();const r=await fetch(`https://storage.yandexcloud.net/${this.config.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`,{...options,headers:{Authorization:`Bearer ${this.token}`,'Accept-Encoding':'identity',...options.headers},signal:AbortSignal.timeout(60000)});return r;
 }
 async get(key){const r=await this.request(key);if(r.status===404)return null;if(!r.ok)throw Error(`Storage GET failed (${r.status}): ${key}`);return {bytes:Buffer.from(await r.arrayBuffer()),etag:r.headers.get('etag')};}
 async json(key){const r=await this.get(key);if(!r)return null;return {...r,value:JSON.parse(r.bytes)};}
 async put(key,bytes,type='application/json',condition={}){
  const r=await this.request(key,{method:'PUT',headers:{'Content-Type':type,...condition},body:bytes});
  if([409,412].includes(r.status))return false;if(!r.ok)throw Error(`Storage PUT failed (${r.status}): ${key}`);return true;
 }
 async immutable(key,bytes,type){
  if(!await this.put(key,bytes,type,{'If-None-Match':'*'})){const old=await this.get(key);if(!old||hash(old.bytes)!==hash(bytes))throw Error('Existing object differs: '+key);}
  const stored=await this.get(key);if(hash(stored.bytes)!==hash(bytes))throw Error('Readback mismatch: '+key);
 }
 async invoke(tag,event){
  await this.auth();const response=await fetch(`https://functions.yandexcloud.net/${this.config.functionId}?tag=${encodeURIComponent(tag)}&integration=raw`,{method:'POST',headers:{Authorization:`Bearer ${this.token}`,'Content-Type':'application/json'},body:JSON.stringify(event),signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Error('Candidate invocation failed: '+response.status);return response.json();
 }
 async live(){
  const versions=JSON.parse(this.yc(['serverless','function','version','list','--function-id',this.config.functionId]));
  const v=versions.find(v=>v.tags?.includes(this.config.liveTag));if(!v)throw Error('Live tag missing');
  if(JSON.stringify(Object.keys(v.environment||{}).sort())!==JSON.stringify(['BUCKET','PUBLIC_ORIGIN']))throw Error('Function environment changed; maintainer review required');
  if(v.function_id!==this.config.functionId||v.environment?.BUCKET!==this.config.bucket||v.environment?.PUBLIC_ORIGIN!==this.config.origin||v.service_account_id!==this.config.serviceAccountId)throw Error('Deployment identity/environment changed: stop and review');
  return v;
 }
 async assertBase(id){if((await this.live()).id!==id)throw Error('Production advanced. Pull and prepare a new candidate.');}
 async acquire(context={}){
  // Fail closed after a crashed publisher; never steal a lock based only on its age.
  const key='operator/publish-lock.json',value={...context,owner:randomUUID(),startedAt:new Date().toISOString()};
  if(!await this.put(key,JSON.stringify(value),'application/json',{'If-None-Match':'*'}))throw Error('Publisher lock exists. Inspect previous operation; do not retry or delete blindly.');
  return value;
 }
 async release(lock){
  const state=await this.json('operator/publish-lock.json');if(state?.value.owner!==lock.owner)throw Error('Publisher lock ownership changed');
  // Yandex Storage DELETE expects the bare ETag; compressed GETs weaken it.
  const r=await this.request('operator/publish-lock.json',{method:'DELETE',headers:{'If-Match':state.etag.replace(/^"|"$/g,'')}});if(!r.ok)throw Error('Could not release publisher lock');
 }
 activate(id){this.yc(['serverless','function','version','set-tag',id,'--tag',this.config.liveTag]);}
}
