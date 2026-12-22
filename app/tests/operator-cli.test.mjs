import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import {existsSync} from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {execFileSync,spawnSync} from 'node:child_process';
import {makeConfig} from '../server/auth.mjs';import {hash} from '../scripts/operator/data.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const venv=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const py=existsSync(venv)?venv:process.platform==='win32'?'py':'python3',pyArgs=py==='py'?['-3']:[];
test('portable CLI: pull, real photo prepare, candidate validation, publish, replay, stale reject, rollback and failure recovery',async t=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'out-operator-test-'));t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
 for(const dir of ['scripts','server','serverless','tests','src'])await fs.cp(path.join(root,dir),path.join(tmp,dir),{recursive:true});
 await fs.copyFile(path.join(root,'operator.config.json'),path.join(tmp,'operator.config.json'));const config=JSON.parse(await fs.readFile(path.join(tmp,'operator.config.json')));
 const passwordFile=path.join(tmp,'password.txt');await fs.writeFile(passwordFile,'fixture password 123');const sources=['serverless/app.mjs','serverless/index.js','serverless/index.mjs','serverless/storage.mjs','server/auth.mjs'];const codeHash=hash(await Promise.all(sources.map(async f=>[f,hash(await fs.readFile(path.join(tmp,f)))])));
 const data={schemaVersion:1,updatedAt:'2026-01-01T00:00:00Z',players:[{id:'player-01',name:'Test Player',rank:1,points:3,results:[{tournamentId:'t01',points:3}]}],tournaments:[{id:'t01',name:'Test',date:'2026-01-01',category:'Test',format:'singles',venue:'Court',participants:['player-01'],results:[{playerId:'player-01',points:3}],photos:[],documents:[],matches:[],status:'completed'}],imageVariants:{},coverage:{}};
 const objects={};const put=(k,b)=>objects[k]={bytes:Buffer.from(b).toString('base64'),etag:hash(b)};
 put('runtime/auth.json',JSON.stringify(makeConfig('fixture password 123')));put('releases/base/index','OUT test');put('releases/base/data',JSON.stringify(data));
 const files={'/':{key:'releases/base/index',type:'text/html',private:false,sha256:hash('OUT test')},'/api/club':{key:'releases/base/data',type:'application/json',private:true,sha256:hash(JSON.stringify(data))}};
 put('operator/versions/test-base.json',JSON.stringify({versionId:'test-base',files,origin:config.origin,bucket:config.bucket,codeHash}));
 const stateFile=path.join(tmp,'cloud.json');await fs.writeFile(stateFile,JSON.stringify({config,objects,counter:0,live:'test-base',versions:{'test-base':{id:'test-base',function_id:config.functionId,environment:{BUCKET:config.bucket,PUBLIC_ORIGIN:config.origin},service_account_id:config.serviceAccountId,runtime:'nodejs22',entrypoint:'serverless/index.handler',resources:{memory:'268435456'},execution_timeout:'30s',concurrency:'8',files}}}));
 const run=(...args)=>{const r=spawnSync(process.execPath,['--import',pathToFileURL(path.join(tmp,'tests/operator-preload.mjs')).href,path.join(tmp,'scripts/out.mjs'),...args],{encoding:'utf8',env:{...process.env,OUT_TEST_STATE:stateFile,OUT_PASSWORD_FILE:passwordFile,OUT_TEST_PYTHON:py,OUT_PYTHON:py,OUT_TEST_PY_ARGS:JSON.stringify(pyArgs)}});return {code:r.status,output:r.stdout+r.stderr};};
 const ok=(...args)=>{const r=run(...args);assert.equal(r.code,0,r.output);return r;};
 ok('pull');const input=path.join(tmp,'private/inbox/test');await fs.mkdir(input,{recursive:true});
 execFileSync(py,[...pyArgs,'-c',"from PIL import Image; import sys; Image.new('RGB',(600,400),'green').save(sys.argv[1])",path.join(input,'photo.jpg')]);
 const p={operationId:'test-release-one',mode:'results',eventId:'t01',updatedAt:'2026-01-02T12:00:00Z',sources:['results.txt'],results:[{playerId:'player-01',points:9}],photos:[{file:'photo.jpg',caption:'Test photo'}]};const inputFile=path.join(input,'patch.json');await fs.writeFile(inputFile,JSON.stringify(p));ok('prepare',inputFile);
 const plan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',p.operationId,'plan.json')));assert.equal(run('publish',p.operationId,'--confirm','wrong').code,1);
 ok('publish',p.operationId,'--confirm',plan.fingerprint);let state=JSON.parse(await fs.readFile(stateFile));const published=state.live;assert.notEqual(published,'test-base');assert.ok(!state.objects['operator/publish-lock.json']);ok('publish',p.operationId,'--confirm',plan.fingerprint);
 const stale={...p,operationId:'test-stale-release'};await fs.writeFile(inputFile,JSON.stringify(stale));ok('prepare',inputFile);const stalePlan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',stale.operationId,'plan.json')));assert.equal(run('publish',stale.operationId,'--confirm',stalePlan.fingerprint).code,1);assert.equal(JSON.parse(await fs.readFile(stateFile)).live,published);
 ok('rollback',p.operationId,'--confirm',published);assert.equal(JSON.parse(await fs.readFile(stateFile)).live,'test-base');
 ok('pull');const failure={...p,operationId:'test-failed-release'};await fs.writeFile(inputFile,JSON.stringify(failure));ok('prepare',inputFile);const failPlan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',failure.operationId,'plan.json')));state=JSON.parse(await fs.readFile(stateFile));state.failLiveCandidate=true;await fs.writeFile(stateFile,JSON.stringify(state));assert.equal(run('publish',failure.operationId,'--confirm',failPlan.fingerprint).code,1);state=JSON.parse(await fs.readFile(stateFile));assert.equal(state.live,'test-base');assert.ok(!state.objects['operator/publish-lock.json']);
 ok('pull');const crash={...p,operationId:'test-crashed-release'};await fs.writeFile(inputFile,JSON.stringify(crash));ok('prepare',inputFile);const crashPlan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',crash.operationId,'plan.json')));state=JSON.parse(await fs.readFile(stateFile));state.objects['operator/publish-lock.json']={bytes:Buffer.from(JSON.stringify({owner:'crashed-process',operationId:crash.operationId,fingerprint:crashPlan.fingerprint,baseVersion:'test-base'})).toString('base64'),etag:'lock'};await fs.writeFile(stateFile,JSON.stringify(state));ok('recover',crash.operationId);assert.ok(JSON.parse(await fs.readFile(stateFile)).objects['operator/publish-lock.json']);ok('recover',crash.operationId,'--confirm-stopped');assert.ok(!JSON.parse(await fs.readFile(stateFile)).objects['operator/publish-lock.json']);
 // Separate season release must not alter prior awards and must verify newly served static assets.
 state=JSON.parse(await fs.readFile(stateFile));state.failLiveCandidate=false;await fs.writeFile(stateFile,JSON.stringify(state));
 ok('pull');
 const dist=path.join(tmp,'dist/client');await fs.mkdir(path.join(dist,'assets'),{recursive:true});
 await fs.writeFile(path.join(dist,'index.html'),'<html>2027<script src="/assets/new.js"></script></html>');await fs.writeFile(path.join(dist,'assets/new.js'),'console.log("2027")');
 const photoPath=path.join(input,'photo.jpg'),specPath=path.join(input,'season.json');await fs.writeFile(specPath,JSON.stringify({eventId:'t01',eventName:'Test',oldDate:'2026-01-01',startDate:'2026-01-01',endDate:'2026-01-02',playerId:'player-01',playerName:'Test Player',photoSHA:hash(await fs.readFile(photoPath))}));
 const season='2027-season-test';ok('prepare-season',season,photoPath,specPath);
 const seasonPlan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',season,'plan.json')));const seasonData=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',season,'club.json')));assert.equal(seasonData.players[0].points,3);assert.equal(seasonData.rankingPolicy.version,2027);assert.ok(seasonPlan.files[seasonData.players[0].photo].private);
 // Force ordinary publish to roll back, then resume the same immutable version.
 state=JSON.parse(await fs.readFile(stateFile));state.failLiveCandidate=true;await fs.writeFile(stateFile,JSON.stringify(state));
 assert.equal(run('publish',season,'--confirm',seasonPlan.fingerprint).code,1);
 state=JSON.parse(await fs.readFile(stateFile));assert.equal(state.live,'test-base');const journal=JSON.parse(Buffer.from(state.objects['operator/operations/'+season+'.json'].bytes,'base64'));assert.equal(journal.status,'rolled-back');const versionCount=Object.keys(state.versions).length;
 state.failLiveCandidate=false;state.staleReads=3;await fs.writeFile(stateFile,JSON.stringify(state));
 assert.equal(run('resume-season',season,'--confirm','wrong').code,1);
 ok('resume-season',season,'--confirm',seasonPlan.fingerprint);state=JSON.parse(await fs.readFile(stateFile));assert.equal(state.live,journal.versionId);assert.equal(Object.keys(state.versions).length,versionCount);assert.ok(!state.objects['operator/publish-lock.json']);

 // A cosmetic release changes public files only; the private ledger remains byte-identical.
 ok('pull');const beforeUI=JSON.parse(await fs.readFile(stateFile));const uiOld=beforeUI.versions[beforeUI.live].files['/api/club'];
 await fs.writeFile(path.join(dist,'index.html'),'<html>2027 UI corrected<link rel="stylesheet" href="/assets/ui.css"></html>');await fs.writeFile(path.join(dist,'assets/ui.css'),'body {background:#111614}');
 const ui='2027-ui-test';ok('prepare-ui',ui);const uiPlan=JSON.parse(await fs.readFile(path.join(tmp,'private/operator/candidates',ui,'plan.json')));assert.deepEqual(uiPlan.files['/api/club'],uiOld);assert.ok(uiPlan.uploads.every(u=>!uiPlan.files[u.url].private));ok('publish',ui,'--confirm',uiPlan.fingerprint);
 state=JSON.parse(await fs.readFile(stateFile));assert.deepEqual(state.versions[state.live].files['/api/club'],uiOld);assert.ok(!state.objects['operator/publish-lock.json']);

});
