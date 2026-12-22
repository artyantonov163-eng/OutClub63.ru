// Test-only cloud double. Every network request is intercepted or rejected.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {Cloud} from '../scripts/operator/cloud.mjs';
import {createHandler} from '../serverless/app.mjs';
const stateFile=process.env.OUT_TEST_STATE;
if(!stateFile)throw Error('Missing isolated test state');
const load=()=>JSON.parse(fs.readFileSync(stateFile));const save=s=>fs.writeFileSync(stateFile,JSON.stringify(s));
Cloud.prototype.get=async function(k){const v=load().objects[k];return v?{bytes:Buffer.from(v.bytes,'base64'),etag:v.etag}:null;};
Cloud.prototype.put=async function(k,bytes,type,condition={}){const s=load(),v=s.objects[k];if(condition['If-None-Match']==='*'&&v)return false;if(condition['If-Match']&&condition['If-Match']!==v?.etag)return false;s.counter++;s.objects[k]={bytes:Buffer.from(bytes).toString('base64'),etag:String(s.counter)};save(s);return true;};
Cloud.prototype.request=async function(k,options){if(options.method!=='DELETE')throw Error('Unexpected request');const s=load();if(options.headers?.['If-Match']!==s.objects[k]?.etag)return new Response('',{status:412});delete s.objects[k];save(s);return new Response('',{status:200});};
Cloud.prototype.yc=function(args){const s=load();if(args.includes('list'))return JSON.stringify(Object.values(s.versions).map(v=>({...v,tags:v.id===s.live?['live']:['candidate-'+v.operationId]})));
 if(args.includes('create')){const archive=args[args.indexOf('--source-path')+1];const files=JSON.parse(execFileSync(process.env.OUT_TEST_PYTHON,[...JSON.parse(process.env.OUT_TEST_PY_ARGS),' -c'.trim(),"import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert 'serverless/index.js' in z.namelist(); print(z.read('serverless/files.json').decode())",archive],{encoding:'utf8'}));const operationId=args[args.indexOf('--tags')+1].slice(10);const v={...s.versions[s.live],id:'test-version-'+(Object.keys(s.versions).length+1),files,operationId};s.versions[v.id]=v;save(s);return JSON.stringify(v);}
 if(args.includes('set-tag')){s.live=args[4];save(s);return '{}';}throw Error('Unexpected yc command');};
const storeFor=cloud=>({get:async k=>{const r=await cloud.get(k);return r?{body:r.bytes,etag:r.etag}:null;},exists:async k=>!!await cloud.get(k),put:(k,b,etag)=>cloud.put(k,b,'application/json',etag?{'If-Match':etag}:{'If-None-Match':'*'}),putUnconditional:async(k,b)=>{await cloud.put(k,b);}});
Cloud.prototype.invoke=async function(tag,event){const s=load(),v=Object.values(s.versions).find(v=>'candidate-'+v.operationId===tag);if(!v)throw Error('Unknown test tag');return createHandler({store:storeFor(this),files:v.files,origin:this.config.origin})(event);};
globalThis.fetch=async (url,options={})=>{const s=load(),u=new URL(url);if(u.origin!==s.config.origin)throw Error('Unexpected network call in isolated test');const cloud=new Cloud(s.config);let v=s.versions[s.live];if(s.staleReads>0&&s.live!=='test-base'){s.staleReads--;save(s);v=s.versions['test-base'];}if(s.failLiveCandidate&&v.id!=='test-base'&&u.pathname==='/api/club'&&options.headers?.Cookie)return new Response('broken',{status:503});
 const r=await createHandler({store:storeFor(cloud),files:v.files,origin:s.config.origin})({url:u.pathname,httpMethod:options.method||'GET',headers:options.headers||{},body:options.body||'',requestContext:{identity:{sourceIp:'test-http'}}});return new Response(Buffer.from(r.body||'',r.isBase64Encoded?'base64':'utf8'),{status:r.statusCode,headers:r.headers});};
