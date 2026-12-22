#!/usr/bin/env node
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import readline from 'node:readline';
import {activateChecked} from './operator/publication.mjs';
import {waitForRelease} from './operator/convergence.mjs';
import {migrate2027,seasonReview} from './operator/season-release.mjs';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {Cloud} from './operator/cloud.mjs';
import {hash,validate,applyPatch,mediaUrls,diffSummary} from './operator/data.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const args=process.argv.slice(2),command=args.shift();
const config=JSON.parse(await fs.readFile('operator.config.json'));
const cloud=new Cloud(config), state=path.join(root,'private/operator');
const sources=['serverless/app.mjs','serverless/index.js','serverless/index.mjs','serverless/storage.mjs','server/auth.mjs'];
const read=async p=>JSON.parse(await fs.readFile(p));
const save=async(p,d)=>{await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,JSON.stringify(d,null,2)+'\n',{mode:0o600});};
const id=value=>{assert.match(value||'',/^[a-z0-9][a-z0-9-]{2,80}$/,'Invalid operation/release ID');return value;};
const candidatePath=value=>path.join(state,'candidates',id(value));
const codeHash=async()=>hash(await Promise.all(sources.map(async f=>[f,hash(await fs.readFile(f))])));
function python(args){
 const venv=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
 const candidates=process.env.OUT_PYTHON?[[process.env.OUT_PYTHON,process.env.OUT_PYTHON==='py'?['-3']:[]]]:existsSync(venv)?[[venv,[]]]:(process.platform==='win32'?[['py',['-3']],['python',[]]]:[['python3',[]],['python',[]]]);
 for(const [cmd,prefix] of candidates){
  try{return execFileSync(cmd,[...prefix,path.join(root,'scripts/operator/media.py'),...args],{encoding:'utf8',maxBuffer:1024*1024});}
  catch(e){if(e.code==='ENOENT')continue;throw Error('Python image/ZIP processing failed. Install Python3 and Pillow; check the supplied file.');}
 }throw Error('Python3 not found');
}
async function active(){
 const version=await cloud.live();const record=await cloud.json(`operator/versions/${version.id}.json`);
 if(!record)throw Error('No operator manifest for live version. Maintainer must bootstrap it once.');
 const meta=record.value;assert.equal(meta.versionId,version.id);assert.equal(meta.origin,config.origin);assert.equal(meta.bucket,config.bucket);
 for(const [url,f] of Object.entries(meta.files)){assert.ok(f.key.startsWith('releases/')&&!f.key.includes('..'));assert.match(f.sha256,/^[a-f0-9]{64}$/);assert.equal(typeof f.private,'boolean');assert.ok(url.startsWith('/'));if(url==='/api/club'||url.startsWith('/media/'))assert.equal(f.private,true,'Private route is marked public');}
 const obj=await cloud.get(meta.files['/api/club'].key);assert.equal(hash(obj.bytes),meta.files['/api/club'].sha256,'Live dataset changed outside operator');
 const data=JSON.parse(obj.bytes);validate(data,meta.files);return {version,meta,data};
}
async function bootstrap(){
 const [manifestFile,expected]=args;assert.ok(manifestFile&&expected,'bootstrap requires file map and expected live version');
 const version=await cloud.live();assert.equal(version.id,expected,'Unexpected live version');
 const input=await read(path.resolve(manifestFile));const files={};
 for(const [url,f] of Object.entries(input)){assert.ok(f.key.startsWith('releases/')&&!f.key.includes('..'),'Unexpected object key');const b=await cloud.get(f.key);assert.ok(b,'Missing object');files[url]={...f,sha256:hash(b.bytes)};}
 const data=JSON.parse((await cloud.get(files['/api/club'].key)).bytes);validate(data,files);
 const meta={schema:1,versionId:version.id,origin:config.origin,bucket:config.bucket,releaseId:'baseline-'+version.id,codeHash:await codeHash(),files};
 await cloud.assertBase(version.id);await cloud.immutable(`operator/versions/${version.id}.json`,JSON.stringify(meta),'application/json');
 console.log('Operator baseline recorded; website and auth unchanged.');
}
async function pull(){const a=await active();await save(path.join(state,'base.json'),a);console.log(JSON.stringify({liveVersion:a.version.id,players:a.data.players.length,events:a.data.tournaments.length,origin:config.origin}));}
async function prepare(){
 const input=await fs.realpath(path.resolve(args[0]||''));assert.ok(input.startsWith(path.join(root,'private')+path.sep),'Put input under app/private/inbox/');
 const patch=await read(input),base=await read(path.join(state,'base.json'));id(patch.operationId);assert.equal(await codeHash(),base.meta.codeHash,'Runtime code changed; content publisher cannot deploy code changes');
 const dir=candidatePath(patch.operationId);try{await fs.access(dir);throw Error('Candidate exists. Use a new operationId; candidate files are immutable.');}catch(e){if(e.code!=='ENOENT')throw e;}
 const temp=path.join(state,'preparing-'+randomBytes(8).toString('hex'));await fs.mkdir(temp,{recursive:true});
 try{
  const uploads=[],photos=[];const files=structuredClone(base.meta.files);
  for(const photo of patch.photos||[]){
   assert.ok(typeof photo.caption==='string','Provide photo caption');
   const file=await fs.realpath(path.resolve(path.dirname(input),photo.file));assert.ok(file.startsWith(path.dirname(input)+path.sep),'Photo must be inside input folder');
   const variants=JSON.parse(python(['image',file,path.join(temp,'images')]));
   const entries=variants.map(v=>{const url='/media/tournaments/'+v.name;const key=`releases/${patch.operationId}/media/${v.name}`;files[url]={key,type:'image/webp',private:true,sha256:v.name.slice(0,-5)};uploads.push({file:'images/'+v.name,url});return {url,width:v.width,height:v.height,bytes:v.bytes};});
   photos.push({url:entries.at(-1).url,caption:photo.caption,variants:entries});
  }
  const data=applyPatch(base.data,patch,photos);validate(data,files);
  await save(path.join(temp,'club.json'),data);files['/api/club']={key:`releases/${patch.operationId}/private/data/club.json`,private:true,type:'application/json; charset=utf-8',sha256:hash(await fs.readFile(path.join(temp,'club.json')))};uploads.push({file:'club.json',url:'/api/club'});
  const unique=[...new Map(uploads.map(u=>[u.url,u])).values()];
  const plan={schema:1,operationId:patch.operationId,baseVersion:base.version.id,baseDataHash:base.meta.files['/api/club'].sha256,codeHash:base.meta.codeHash,files,uploads:unique,patch};plan.fingerprint=hash(plan);
  await save(path.join(temp,'plan.json'),plan);await save(path.join(temp,'review.json'),diffSummary(base.data,data,patch));await save(path.join(temp,'base.json'),base);
  await fs.mkdir(path.dirname(dir),{recursive:true});await fs.rename(temp,dir);
  console.log(JSON.stringify({candidate:patch.operationId,fingerprint:plan.fingerprint,review:path.relative(root,path.join(dir,'review.json')),next:'preview candidate, then publish candidate --confirm fingerprint'}));
 }catch(e){await fs.rm(temp,{recursive:true,force:true});throw e;}
}
// Explicit 2027 season release only; separate from routine tournament publishing.
async function prepareSeason(){
 const operationId=id(args[0]),input=await fs.realpath(path.resolve(args[1]||''));
 assert.match(operationId,/^2027-season-[a-z0-9-]+$/,'Use dedicated season release ID');
 assert.ok(input.startsWith(path.join(root,'private')+path.sep),'Photo must be under private/');const specFile=await fs.realpath(path.resolve(args[2]||''));assert.ok(specFile.startsWith(path.join(root,'private')+path.sep),'Migration spec must be under private/');const spec=await read(specFile);assert.match(spec.photoSHA,/^[a-f0-9]{64}$/,'Expected photo SHA required');assert.equal(hash(await fs.readFile(input)),spec.photoSHA,'Original portrait mismatch');
 const base=await read(path.join(state,'base.json'));assert.equal(await codeHash(),base.meta.codeHash,'Runtime code changed; separate maintainer review required');
 const dir=candidatePath(operationId);assert.ok(!existsSync(dir),'Candidate exists');
 const temp=path.join(state,'preparing-'+randomBytes(8).toString('hex'));await fs.mkdir(temp,{recursive:true});
 try{
  const uploads=[],files=structuredClone(base.meta.files);
  const variants=JSON.parse(python(['image',input,path.join(temp,'images')])).map(v=>{const url='/media/players/'+v.name;files[url]={key:'releases/'+operationId+'/media/'+v.name,type:'image/webp',private:true,sha256:v.name.slice(0,-5)};uploads.push({file:'images/'+v.name,url});return {url,width:v.width,height:v.height,bytes:v.bytes};});
  const d=migrate2027(base.data,{url:variants.at(-1).url,variants},new Date().toISOString(),spec);
  await save(path.join(temp,'club.json'),d);const dataBytes=await fs.readFile(path.join(temp,'club.json'));files['/api/club']={key:'releases/'+operationId+'/private/data/club.json',private:true,type:'application/json; charset=utf-8',sha256:hash(dataBytes)};uploads.push({file:'club.json',url:'/api/club'});
  const staticRoot=path.join(root,'dist/client');assert.ok(existsSync(path.join(staticRoot,'index.html')),'Build the reviewed frontend first');
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.webmanifest':'application/manifest+json','.ttf':'font/ttf'};
  async function walk(folder){for(const ent of (await fs.readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
   const full=path.join(folder,ent.name);assert.ok(!ent.isSymbolicLink(),'Unsafe build input');if(ent.isDirectory()){await walk(full);continue;}assert.ok(ent.isFile(),'Invalid build file');
   const rel=path.relative(staticRoot,full).split(path.sep).join('/');assert.ok(!rel.includes('..')&&!rel.startsWith('.')&&!rel.includes('/.'),'Unexpected static path');
   const type=mime[path.extname(rel)];assert.ok(type,'Unexpected public file type '+rel);
   assert.ok(rel==='index.html'||rel==='favicon.ico'||rel==='manifest.webmanifest'||rel.startsWith('assets/')||rel.startsWith('icons/'),'Unapproved public path '+rel);
   const bytes=await fs.readFile(full);const file='public/'+rel;await fs.mkdir(path.dirname(path.join(temp,file)),{recursive:true});await fs.writeFile(path.join(temp,file),bytes);
   const urls=rel==='index.html'?['/','/index.html']:['/'+rel];
   for(const url of urls){if(files[url]?.sha256===hash(bytes)&&!files[url].private)continue;files[url]={key:'releases/'+operationId+'/public/'+rel,type,private:false,sha256:hash(bytes)};uploads.push({file,url});}
  }}
  await walk(staticRoot);
  assert.ok(uploads.some(u=>u.url==='/')&&uploads.some(u=>u.url.endsWith('.js')),'New frontend not detected');
  validate(d,files);
  const patch={mode:'season-release',operationId,eventId:spec.eventId};
  const plan={schema:1,operationId,baseVersion:base.version.id,baseDataHash:base.meta.files['/api/club'].sha256,codeHash:base.meta.codeHash,files,uploads,patch};plan.fingerprint=hash(plan);
  await save(path.join(temp,'plan.json'),plan);await save(path.join(temp,'review.json'),seasonReview(base.data,d,spec));await save(path.join(temp,'base.json'),base);
  await fs.mkdir(path.dirname(dir),{recursive:true});await fs.rename(temp,dir);
  console.log(JSON.stringify({candidate:operationId,fingerprint:plan.fingerprint,review:path.relative(root,path.join(dir,'review.json')),next:'preview and review; then publish exact fingerprint'}));
 }catch(e){await fs.rm(temp,{recursive:true,force:true});throw e;}
}
// UI-only release: exact private manifest/ledger are retained, no data or runtime changes.
async function prepareUI(){
 const operationId=id(args[0]);assert.match(operationId,/^2027-ui-[a-z0-9-]+$/,'Use dedicated UI release ID');
 const base=await read(path.join(state,'base.json'));await cloud.assertBase(base.version.id);assert.equal(await codeHash(),base.meta.codeHash,'Runtime code changed');
 const dir=candidatePath(operationId);assert.ok(!existsSync(dir),'Candidate exists');
 const temp=path.join(state,'preparing-'+randomBytes(8).toString('hex'));await fs.mkdir(temp,{recursive:true});
 try{
  const files=structuredClone(base.meta.files),uploads=[],staticRoot=path.join(root,'dist/client');
  assert.ok(existsSync(path.join(staticRoot,'index.html')),'Build UI first');
  const oldData=await cloud.get(files['/api/club'].key);assert.ok(oldData);assert.equal(hash(oldData.bytes),files['/api/club'].sha256,'Base ledger changed');
  await fs.writeFile(path.join(temp,'club.json'),oldData.bytes,{mode:0o600});
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.webmanifest':'application/manifest+json','.ttf':'font/ttf'};
  async function walk(folder){for(const ent of (await fs.readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
   const full=path.join(folder,ent.name);assert.ok(!ent.isSymbolicLink(),'Unsafe build input');if(ent.isDirectory()){await walk(full);continue;}assert.ok(ent.isFile(),'Invalid build file');
   const rel=path.relative(staticRoot,full).split(path.sep).join('/');assert.ok(!rel.includes('..')&&!rel.startsWith('.')&&!rel.includes('/.'),'Unexpected static path');
   const type=mime[path.extname(rel)];assert.ok(type,'Unexpected public file type');
   assert.ok(rel==='index.html'||rel==='favicon.ico'||rel==='manifest.webmanifest'||rel.startsWith('assets/')||rel.startsWith('icons/'),'Unapproved public path');
   const bytes=await fs.readFile(full),file='public/'+rel;const urls=rel==='index.html'?['/','/index.html']:['/'+rel];
   for(const url of urls){assert.ok(!files[url]?.private,'Refusing to overwrite private file');if(files[url]?.sha256===hash(bytes))continue;files[url]={key:'releases/'+operationId+'/public/'+rel,type,private:false,sha256:hash(bytes)};await fs.mkdir(path.dirname(path.join(temp,file)),{recursive:true});await fs.writeFile(path.join(temp,file),bytes);uploads.push({file,url});}
  }}
  await walk(staticRoot);
  assert.ok(uploads.some(u=>u.url==='/'),'New HTML required');
  assert.ok(uploads.every(u=>!files[u.url].private),'Private files cannot change');
  for(const [url,f] of Object.entries(base.meta.files))if(f.private)assert.deepEqual(files[url],f);
  validate(JSON.parse(oldData.bytes),files);
  const patch={mode:'ui-release',operationId,eventId:'ranking'};
  const plan={schema:1,operationId,baseVersion:base.version.id,baseDataHash:base.meta.files['/api/club'].sha256,codeHash:base.meta.codeHash,files,uploads,patch};plan.fingerprint=hash(plan);
  await save(path.join(temp,'plan.json'),plan);await save(path.join(temp,'review.json'),{mode:'ui-release',privateManifestUnchanged:true,ledgerHash:plan.baseDataHash,changes:uploads.map(u=>({url:u.url,sha256:files[u.url].sha256}))});await save(path.join(temp,'base.json'),base);
  await fs.mkdir(path.dirname(dir),{recursive:true});await fs.rename(temp,dir);
  console.log(JSON.stringify({candidate:operationId,fingerprint:plan.fingerprint,review:path.relative(root,path.join(dir,'review.json'))}));
 }catch(e){await fs.rm(temp,{recursive:true,force:true});throw e;}
}
async function loadCandidate(name){const dir=candidatePath(name),plan=await read(path.join(dir,'plan.json'));const {fingerprint,...rest}=plan;assert.equal(hash(rest),fingerprint,'Candidate changed');assert.equal(await codeHash(),plan.codeHash,'Runtime code changed');for(const u of plan.uploads)assert.equal(hash(await fs.readFile(path.join(dir,u.file))),plan.files[u.url].sha256,'Candidate file changed');validate(await read(path.join(dir,'club.json')),plan.files);return {dir,plan};}
async function preview(){
 const {dir,plan}=await loadCandidate(args[0]);const local=path.join(dir,'preview');
 for(const [url,f] of Object.entries(plan.files)){
  const relative=url==='/api/club'?'private/data/club.json':f.private?'private'+url:url==='/'?'dist/client/index.html':'dist/client'+url;
  assert.ok(!relative.includes('..'));const dest=path.join(local,relative);let bytes;
  const u=plan.uploads.find(u=>u.url===url);if(u)bytes=await fs.readFile(path.join(dir,u.file));else {try{bytes=await fs.readFile(dest);}catch{}if(!bytes||hash(bytes)!==f.sha256)bytes=(await cloud.get(f.key))?.bytes;}
  assert.ok(bytes);assert.equal(hash(bytes),f.sha256);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,bytes);
 }
 const {createServer}=await import('../server/index.mjs');const {makeConfig,issueSession}=await import('../server/auth.mjs');const auth=makeConfig(randomBytes(32).toString('hex'));
 const server=await createServer({root:local,config:auth,secureCookie:false,trustProxy:false,origin:'http://127.0.0.1:4180'});
 // Local preview is loopback-only and intentionally preauthenticated. Never deployed.
 server.prependListener('request',req=>{req.headers.cookie='out_session='+issueSession(auth,Date.now(),3600000);});
 server.listen(4180,'127.0.0.1',()=>console.log('Preview: http://127.0.0.1:4180/#/tournament/'+plan.patch.eventId+' (Ctrl+C to stop)'));
}
async function passwordInput(){
 if(process.env.OUT_PASSWORD_FILE)return (await fs.readFile(process.env.OUT_PASSWORD_FILE,'utf8')).trim();
 if(!process.stdin.isTTY)throw Error('Run publish/verify in a terminal to enter the site password privately.');
 process.stdout.write('Пароль сайта (ввод скрыт): ');readline.emitKeypressEvents(process.stdin);process.stdin.setRawMode(true);process.stdin.resume();
 return new Promise((resolve,reject)=>{let value='';const finish=()=>{process.stdin.off('keypress',key);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');};const key=(text,k)=>{if(k.name==='return'){finish();resolve(value);}else if(k.ctrl&&k.name==='c'){finish();reject(Error('Cancelled'));}else if(k.name==='backspace')value=value.slice(0,-1);else if(text&&!k.ctrl&&!k.meta)value+=text;};process.stdin.on('keypress',key);});
}
async function checkSite(plan,password,tag){
 let cookie='';
 const request=async(url,method='GET',body)=>{
  if(tag){const r=await cloud.invoke(tag,{url,httpMethod:method,headers:{Origin:config.origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body||{}),requestContext:{identity:{sourceIp:'out-operator-validation'}}});return {status:r.statusCode,headers:r.headers||{},bytes:Buffer.from(r.body||'',r.isBase64Encoded?'base64':'utf8')};}
  const r=await fetch(config.origin+url,{method,headers:{Origin:config.origin,'Content-Type':'application/json',Cookie:cookie},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});return {status:r.status,headers:Object.fromEntries(r.headers),bytes:Buffer.from(await r.arrayBuffer())};
 };
 assert.equal((await request('/api/club')).status,401,'Anonymous access is open');
 const login=await request('/api/login','POST',{password});assert.equal(login.status,200,'Site login failed');cookie=(login.headers['Set-Cookie']||login.headers['set-cookie']||'').split(';')[0];assert.ok(cookie.startsWith('out_session='),'Missing session');
 try {
  assert.equal(JSON.parse((await request('/api/session')).bytes).authenticated,true,'Session not retained');
  for(const u of [{url:'/api/club'},...plan.uploads.filter(u=>u.url.startsWith('/media/'))]){const r=await request(u.url);assert.equal(r.status,200,'Private route failed');assert.equal(hash(r.bytes),plan.files[u.url].sha256,'Published content mismatch');}
  assert.equal((await request('/')).status,200,'Public page failed');
  if(['season-release','ui-release'].includes(plan.patch?.mode))for(const u of plan.uploads.filter(u=>!plan.files[u.url].private)){const r=await request(u.url);assert.equal(r.status,200,'Public asset failed: '+u.url);assert.equal(hash(r.bytes),plan.files[u.url].sha256,'Public asset mismatch: '+u.url);}
 }finally{assert.equal((await request('/api/logout','POST',{})).status,200,'Logout failed');}
 assert.equal((await request('/api/club')).status,401,'Logged-out token still works');
 cookie='';for(const u of plan.uploads.filter(u=>u.url.startsWith('/media/')))assert.equal((await request(u.url)).status,401,'Media accessible without login');
}
async function publish(){
 const {dir,plan}=await loadCandidate(args[0]);assert.equal(args[1],'--confirm','Require owner approval');assert.equal(args[2],plan.fingerprint,'Approve exact fingerprint');
 const journalKey=`operator/operations/${plan.operationId}.json`;const existing=await cloud.json(journalKey);
 if(existing){assert.equal(existing.value.fingerprint,plan.fingerprint,'operationId already used');if(existing.value.status==='published'&&(await cloud.live()).id===existing.value.versionId){console.log('Already published: '+existing.value.versionId);return;}throw Error('An earlier attempt exists. Run recover with the candidate ID.');}
 const password=await passwordInput();
 const lock=await cloud.acquire({operationId:plan.operationId,fingerprint:plan.fingerprint,baseVersion:plan.baseVersion});let versionId,releaseSafe=false,activationAttempted=false;const journal={operationId:plan.operationId,fingerprint:plan.fingerprint,baseVersion:plan.baseVersion,status:'preparing',lockOwner:lock.owner};
 try {
  const a=await active();assert.equal(a.version.id,plan.baseVersion,'Stale candidate');assert.equal(a.meta.files['/api/club'].sha256,plan.baseDataHash,'Stale data');
  await cloud.put(journalKey,JSON.stringify(journal));
  for(const u of plan.uploads){const f=plan.files[u.url];await cloud.immutable(f.key,await fs.readFile(path.join(dir,u.file)),f.type);}
  const pkg=path.join(dir,'package');for(const file of sources){await fs.mkdir(path.dirname(path.join(pkg,file)),{recursive:true});await fs.copyFile(file,path.join(pkg,file));}
  await save(path.join(pkg,'serverless/files.json'),plan.files);const zip=path.join(dir,'function.zip');python(['zip',pkg,zip]);
  const v=JSON.parse(cloud.yc(['serverless','function','version','create','--function-id',config.functionId,'--runtime',a.version.runtime,'--entrypoint',a.version.entrypoint,'--memory',a.version.resources.memory+'B','--execution-timeout',a.version.execution_timeout,'--concurrency',String(a.version.concurrency||1),'--service-account-id',config.serviceAccountId,'--source-path',zip,'--environment',`BUCKET=${config.bucket},PUBLIC_ORIGIN=${config.origin}`,'--tags','candidate-'+plan.operationId,'--no-logging']));versionId=v.id;
  const meta={schema:1,versionId,origin:config.origin,bucket:config.bucket,releaseId:plan.operationId,codeHash:plan.codeHash,files:plan.files,parentVersion:plan.baseVersion};
  await cloud.immutable(`operator/versions/${versionId}.json`,JSON.stringify(meta),'application/json');
  Object.assign(journal,{versionId,status:'candidate'});await cloud.put(journalKey,JSON.stringify(journal));await checkSite(plan,password,'candidate-'+plan.operationId);await cloud.assertBase(plan.baseVersion);
  journal.status='activating';await cloud.put(journalKey,JSON.stringify(journal));activationAttempted=true;const verifyLive=async()=>{
   if(plan.patch.mode==='ui-release'){
    const urls=[...new Set(['/',...plan.uploads.map(u=>u.url)])];
    const readPublic=async url=>{const r=await fetch(config.origin+url,{headers:{'Cache-Control':'no-cache'},cache:'no-store',signal:AbortSignal.timeout(20000)});return {status:r.status,bytes:Buffer.from(await r.arrayBuffer())};};
    await waitForRelease({read:readPublic,assertLive:()=>cloud.assertBase(versionId),from:a.meta.files,to:plan.files,urls});
   }
   await checkSite(plan,password);
  };
  await activateChecked(cloud,plan.baseVersion,versionId,verifyLive);
  journal.status='published';journal.publishedAt=new Date().toISOString();await cloud.put(journalKey,JSON.stringify(journal));await save(path.join(dir,'receipt.json'),journal);
  releaseSafe=true;console.log(JSON.stringify({published:versionId,url:config.origin+(['season-release','ui-release'].includes(plan.patch.mode)?'/#/ranking':'/#/tournament/'+plan.patch.eventId),rollback:plan.baseVersion,note:'Login, data hashes, new photos and logout verified. Also review the mobile layout.'}));
 }catch(e){
  try {const live=await cloud.live();if(!activationAttempted||(live.id===plan.baseVersion&&!e.activationUncertain)){journal.status=e.rolledBack?'rolled-back':'aborted';releaseSafe=true;}else if(live.id===versionId){journal.status='verification-uncertain';}else journal.status='external-change';await cloud.put(journalKey,JSON.stringify(journal));}catch{}
  throw e;
 }finally{if(releaseSafe)await cloud.release(lock);else console.error('Publisher lock retained: run recover before another publication.');}
}

// Resume ONLY a fully created, verified season candidate whose prior activation was rolled back.
async function resumeSeason(){
 const {dir,plan}=await loadCandidate(args[0]);assert.equal(plan.patch.mode,'season-release','Only reviewed season releases can resume');assert.equal(args[1],'--confirm');assert.equal(args[2],plan.fingerprint,'Approve exact fingerprint');
 const journalKey='operator/operations/'+plan.operationId+'.json';const previous=await cloud.json(journalKey);
 assert.ok(previous?.value.status==='rolled-back','Only a verified rolled-back candidate is eligible');
 const journal=previous.value;assert.equal(journal.operationId,plan.operationId);assert.equal(journal.fingerprint,plan.fingerprint);assert.equal(journal.baseVersion,plan.baseVersion);assert.ok(journal.versionId&&journal.versionId!==plan.baseVersion);
 const versionId=journal.versionId, tag='candidate-'+plan.operationId;
 const validateCandidate=async()=>{
  const record=await cloud.json('operator/versions/'+versionId+'.json');assert.ok(record,'Candidate manifest missing');
  const m=record.value;assert.equal(m.versionId,versionId);assert.equal(m.parentVersion,plan.baseVersion);assert.equal(m.origin,config.origin);assert.equal(m.bucket,config.bucket);assert.equal(m.codeHash,plan.codeHash);assert.equal(m.releaseId,plan.operationId);assert.deepEqual(m.files,plan.files,'Candidate manifest changed');
  const versions=JSON.parse(cloud.yc(['serverless','function','version','list','--function-id',config.functionId]));
  assert.equal(versions.find(v=>v.tags?.includes(tag))?.id,versionId,'Candidate tag changed');
  assert.equal((await cloud.live()).id,plan.baseVersion,'Live base changed');
 };
 await validateCandidate();assert.ok(!await cloud.json('operator/publish-lock.json'),'Publisher lock exists');
 const password=await passwordInput();
 // Verify isolated target before any live change.
 await checkSite(plan,password,tag);
 const lock=await cloud.acquire({operationId:plan.operationId,fingerprint:plan.fingerprint,baseVersion:plan.baseVersion});
 let safe=false,switched=false,cookie='',oldFiles,request,allUrls;
 try{
  await validateCandidate();const priorRelease=await cloud.json('operator/versions/'+plan.baseVersion+'.json');assert.ok(priorRelease,'Rollback manifest missing');assert.equal(priorRelease.value.versionId,plan.baseVersion);assert.equal(priorRelease.value.origin,config.origin);assert.equal(priorRelease.value.bucket,config.bucket);assert.equal(priorRelease.value.codeHash,plan.codeHash);oldFiles=priorRelease.value.files;
  assert.equal(oldFiles['/api/club'].sha256,plan.baseDataHash,'Rollback data changed');
  const nowJournal=await cloud.json(journalKey);assert.deepEqual(nowJournal.value,journal,'Journal changed');
  request=async(url,method='GET',body,anonymous=false)=>{
   const r=await fetch(config.origin+url,{method,headers:{Origin:config.origin,'Content-Type':'application/json',Cookie:anonymous?'':cookie,'Cache-Control':'no-cache'},cache:'no-store',...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
   return {status:r.status,headers:Object.fromEntries(r.headers),bytes:Buffer.from(await r.arrayBuffer())};
  };
  assert.equal((await request('/api/club','GET',null,true)).status,401,'Anonymous data access');
  const login=await request('/api/login','POST',{password},true);assert.equal(login.status,200,'Base login failed');cookie=(login.headers['set-cookie']||'').split(';')[0];assert.ok(cookie.startsWith('out_session='),'No session');
  allUrls=[...new Set(['/', '/api/club',...plan.uploads.map(u=>u.url)])];
  await waitForRelease({read:request,assertLive:()=>cloud.assertBase(plan.baseVersion),from:oldFiles,to:oldFiles,urls:allUrls,attempts:1,stable:1});
  assert.equal(JSON.parse((await request('/api/session')).bytes).authenticated,true);
  journal.status='activating';journal.lockOwner=lock.owner;journal.resumedAt=new Date().toISOString();await cloud.put(journalKey,JSON.stringify(journal));
  switched=true;await cloud.activate(versionId);await cloud.assertBase(versionId);
  await waitForRelease({read:request,assertLive:()=>cloud.assertBase(versionId),from:oldFiles,to:plan.files,urls:allUrls});
  // Verify private routes still inaccessible anonymously and existing session is valid.
  assert.equal((await request('/api/club','GET',null,true)).status,401,'Anonymous data access');
  for(const u of plan.uploads.filter(u=>u.url.startsWith('/media/')))assert.equal((await request(u.url,'GET',null,true)).status,401,'Anonymous media access');
  assert.equal(JSON.parse((await request('/api/session')).bytes).authenticated,true,'Session lost');
  assert.equal((await request('/api/logout','POST',{})).status,200,'Logout failed');
  assert.equal((await request('/api/club')).status,401,'Logged-out session still active');cookie='';
  await cloud.assertBase(versionId);
  journal.status='published';journal.publishedAt=new Date().toISOString();await cloud.put(journalKey,JSON.stringify(journal));await save(path.join(dir,'receipt.json'),journal);safe=true;
  console.log(JSON.stringify({published:versionId,url:config.origin+'/#/ranking',rollback:plan.baseVersion,note:'Exact candidate, stable gateway hashes, authentication and private media verified.'}));
 }catch(e){
  // Restore only our own activation. Never roll back another publisher's version.
  try{
   const live=await cloud.live();
   if(switched&&live.id===versionId)await cloud.activate(plan.baseVersion);
   else if(live.id!==plan.baseVersion)throw Error('External live change; lock retained');
   await cloud.assertBase(plan.baseVersion);
   if(switched){
    assert.ok(request&&cookie&&oldFiles&&allUrls,'Rollback verification session unavailable');
    await waitForRelease({read:request,assertLive:()=>cloud.assertBase(plan.baseVersion),from:plan.files,to:oldFiles,urls:allUrls});
    assert.equal((await request('/api/club','GET',null,true)).status,401,'Rollback privacy check failed');
   }
   if(cookie&&request){await request('/api/logout','POST',{});cookie='';}
   if(switched){journal.status='rolled-back';await cloud.put(journalKey,JSON.stringify(journal));}safe=true;
  }catch(rollbackError){console.error('Rollback verification uncertain:',rollbackError.message);}
  throw e;
 }finally{if(safe)await cloud.release(lock);else console.error('Publisher lock retained for recovery.');}
}
async function rollback(){
 const op=id(args[0]);const j=await cloud.json(`operator/operations/${op}.json`);assert.ok(j?.value.versionId,'No published candidate');assert.equal(args[1],'--confirm');assert.equal(args[2],j.value.versionId,'Confirm current candidate version ID');
 const password=await passwordInput();const lock=await cloud.acquire();let safe=false;try{await cloud.assertBase(j.value.versionId);const old=await cloud.json(`operator/versions/${j.value.baseVersion}.json`);assert.ok(old);cloud.activate(j.value.baseVersion);await cloud.assertBase(j.value.baseVersion);await checkSite({files:old.value.files,uploads:[]},password);safe=true;j.value.status='rolled-back';await cloud.put(`operator/operations/${op}.json`,JSON.stringify(j.value));console.log('Restored '+j.value.baseVersion);}finally{if(safe)await cloud.release(lock);}
}
async function recover(){
 const {plan}=await loadCandidate(args[0]);let j=await cloud.json(`operator/operations/${plan.operationId}.json`);const lock=await cloud.json('operator/publish-lock.json');if(!j&&lock?.value.operationId===plan.operationId)j={value:{...lock.value,lockOwner:lock.value.owner,status:'preparing'}};assert.ok(j,'No journal');assert.equal(j.value.fingerprint,plan.fingerprint);const live=await cloud.live();
 console.log(JSON.stringify({liveVersion:live.id,operation:j.value,lock:lock?.value||null,next:'After confirming the previous publisher is stopped: recover ID --confirm-stopped'}));
 if(args[1]!=='--confirm-stopped')return;
 if(lock)assert.equal(lock.value.owner,j.value.lockOwner,'Another publisher owns lock');
 if(live.id===j.value.versionId){await checkSite(plan,await passwordInput());j.value.status='published';}
 else if(live.id===j.value.baseVersion){j.value.status='aborted';}
 else throw Error('Another release is live. Do not change it or clear the lock.');
 await cloud.put(`operator/operations/${plan.operationId}.json`,JSON.stringify(j.value));if(lock)await cloud.release(lock.value);
 console.log('Recovered state: '+j.value.status+'. Never reuse an aborted operation ID; prepare a new one.');
}
try {
 if(command==='status'){const v=await cloud.live();console.log(JSON.stringify({origin:config.origin,bucket:config.bucket,liveVersion:v.id,operatorReady:!!await cloud.json(`operator/versions/${v.id}.json`)}));}
 else if(command==='bootstrap')await bootstrap();else if(command==='pull')await pull();else if(command==='prepare')await prepare();else if(command==='prepare-season')await prepareSeason();else if(command==='prepare-ui')await prepareUI();else if(command==='preview')await preview();else if(command==='verify'){const {plan}=await loadCandidate(args[0]);await checkSite(plan,await passwordInput());console.log('Verified.');}else if(command==='publish')await publish();else if(command==='resume-season')await resumeSeason();else if(command==='rollback')await rollback();else if(command==='recover')await recover();else console.log('OUT operator: status | pull | prepare private/inbox/.../patch.json | preview ID | publish ID --confirm HASH | rollback ID --confirm VERSION | recover ID [--confirm-stopped]');
}catch(e){console.error('STOP:',String(e.message).replace(/t1\.[A-Za-z0-9._-]+/g,'<REDACTED>'));process.exitCode=1;}
