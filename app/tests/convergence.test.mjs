import test from 'node:test';import assert from 'node:assert/strict';import {waitForRelease} from '../scripts/operator/convergence.mjs';import {hash} from '../scripts/operator/data.mjs';
const response=s=>({status:200,bytes:Buffer.from(s)}),file=s=>({sha256:hash(s)}),missing={status:404,bytes:Buffer.from('not found')};
const old={'/':file('old'),'/api/club':file('old-data')},next={'/':file('new'),'/api/club':file('new-data'),'/assets/new.js':file('new-code')},urls=['/','/api/club','/assets/new.js'];
test('waits through known old, mixed, then two exact new observations',async()=>{
 let i=-1;const reads=[['old','old-data',null],['new','old-data',null],['new','new-data','new-code'],['new','new-data','new-code']];
 await waitForRelease({read:async u=>{if(u==='/')i++;const v=reads[i][urls.indexOf(u)];return v===null?missing:response(v)},assertLive:async()=>{},from:old,to:next,urls,delay:async()=>{},attempts:5});assert.equal(i,3);
});
test('unexpected hash, auth failure, external live change stop immediately',async()=>{
 for(const unexpected of [response('alien'),{status:401,bytes:Buffer.from('no')}]){
  let calls=0;await assert.rejects(waitForRelease({read:async()=>{calls++;return unexpected},assertLive:async()=>{},from:old,to:next,urls,delay:async()=>{}}),/Unexpected response/);assert.equal(calls,1);
 }
 await assert.rejects(waitForRelease({read:async()=>{throw Error('must not read')},assertLive:async()=>{throw Error('external')},from:old,to:next,urls}),/external/);
});
test('known old bytes only never pass after bounded timeout',async()=>{
 await assert.rejects(waitForRelease({read:async u=>u==='/'?response('old'):u==='/api/club'?response('old-data'):missing,assertLive:async()=>{},from:old,to:next,urls,delay:async()=>{},attempts:2}),/did not converge/);
});
