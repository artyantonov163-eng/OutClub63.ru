// Separate, narrow 2027 migration. No runtime, DNS, IAM, auth or historical awards change.
import assert from 'node:assert/strict';
import {validate,hash} from './data.mjs';
import {ranking,race,archive2026} from '../../src/ranking2027.mjs';
export function migrate2027(base,portrait,updatedAt,spec){
 validate(base);assert.ok(!base.rankingPolicy,'Season migration already performed');
 const d=structuredClone(base);const event=d.tournaments.find(t=>t.id===spec.eventId);
 assert.ok(event&&event.name===spec.eventName&&event.date===spec.oldDate,'Unexpected historical event');
 assert.ok(/^2026-\d{2}-\d{2}$/.test(spec.startDate)&&/^2026-\d{2}-\d{2}$/.test(spec.endDate)&&spec.startDate<=spec.endDate,'Invalid confirmed event dates');
 event.date=spec.startDate;event.endDate=spec.endDate;
 const p=d.players.find(p=>p.id===spec.playerId);assert.ok(p&&p.name===spec.playerName,'Unexpected portrait owner');
 assert.ok(!p.photo&&!p.portrait,'Portrait exists; no overwrite allowed');
 assert.ok(portrait?.url?.startsWith('/media/players/')&&portrait.variants?.length,'Require verified original portrait');
 p.photo=portrait.url;d.imageVariants||={};d.imageVariants[portrait.url]=portrait.variants;
 d.rankingPolicy={version:2027,ordinaryLimit:9,finalsExtra:true,finalsCutoffs:{}};
 d.updatedAt=updatedAt;d.coverage.photos=d.players.filter(p=>p.photo||p.portrait).length;
 validate(d);
 const ledger=x=>({players:x.players.map(p=>[p.id,p.rank,p.points,p.results]),tournaments:x.tournaments.map(t=>[t.id,t.results,t.participants,t.matches])});
 assert.equal(hash(ledger(base)),hash(ledger(d)),'Historical ledger changed');
 const prev=archive2026(base),next=archive2026(d);assert.deepEqual(prev.map(p=>[p.id,p.points]),next.map(p=>[p.id,p.points]));
 return d;
}
export function seasonReview(base,next,spec){
 return {source:'Organizer-approved 2027 regulation',historicalAwardsPreserved:true,players:next.players.length,events:next.tournaments.length,dateCorrection:{id:spec.eventId,start:spec.startDate,end:spec.endDate,expiry:new Date(Date.parse(spec.endDate)+364*86400000).toISOString().slice(0,10)},portrait:{id:spec.playerId,url:next.players.find(p=>p.id===spec.playerId).photo},ranking:ranking(next,'2027-01-01').map(p=>({id:p.id,name:p.name,rank:p.rank,points:p.points})),race:race(next,'2027-01-01').map(p=>({id:p.id,rank:p.rank,points:p.points})),archive:archive2026(next).map(p=>({id:p.id,name:p.name,rank:p.rank,points:p.points}))};
}
