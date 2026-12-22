import test from 'node:test';import assert from 'node:assert/strict';
import {migrate2027,seasonReview} from '../scripts/operator/season-release.mjs';
import {applyPatch,validate,diffSummary} from '../scripts/operator/data.mjs';
const spec={eventId:'t08',eventName:'Test event',oldDate:'2026-05-09',startDate:'2026-05-11',endDate:'2026-05-16',playerId:'player-20',playerName:'Test Player'};
const photo={url:'/media/players/test.webp',variants:[{url:'/media/players/test.webp',width:480,height:640,bytes:12}]};
const base=()=>({schemaVersion:1,updatedAt:'2026-12-22T12:00:00Z',players:[{id:'player-20',name:'Test Player',rank:1,points:250,results:[{tournamentId:'t08',points:250}]}],tournaments:[{id:'t08',name:'Test event',date:'2026-05-09',format:'singles',category:'OCT 250',venue:'Test Court',status:'completed',rated:true,participants:['player-20'],results:[{playerId:'player-20',points:250}],photos:[],documents:[],matches:[]}],coverage:{photos:0,notes:[]},imageVariants:{}});
test('migration preserves ledger and all old fields except authorized changes',()=>{
 const a=base(),copy=JSON.stringify(a),b=migrate2027(a,photo,'2026-12-22T13:00:00Z',spec);assert.equal(JSON.stringify(a),copy);validate(b,{'/media/players/test.webp':{private:true}});
 assert.equal(b.players[0].points,250);assert.equal(b.players[0].photo,photo.url);assert.deepEqual(b.players[0].results,a.players[0].results);assert.deepEqual(b.tournaments[0].results,a.tournaments[0].results);
 const review=seasonReview(a,b,spec);assert.equal(review.dateCorrection.expiry,'2027-05-15');assert.equal(review.race[0].points,0);assert.equal(review.archive[0].points,250);
 assert.throws(()=>migrate2027(b,photo,'2026-12-22T13:00:00Z',spec));assert.throws(()=>migrate2027(a,photo,'2026-12-22T13:00:00Z',{...spec,playerName:'Wrong'}));const existing=base();existing.players[0].photo='/media/players/old.webp';assert.throws(()=>migrate2027(existing,photo,'2026-12-22T13:00:00Z',spec));
});
test('subsequent regular event produces ranking and race diff and explicit last-event cutoff',()=>{
 const a=migrate2027(base(),photo,'2026-12-22T13:00:00Z',spec);const patch={operationId:'test-regular-2027',mode:'new',eventId:'t09',updatedAt:'2027-12-11T20:00:00+04:00',event:{name:'Test new',date:'2027-12-11',format:'singles',category:'OCT 500',venue:'Test Court'},results:[{playerId:'player-20',points:500}],sources:['result'],lastRegularEvent:true};
 const b=applyPatch(a,patch);assert.equal(b.rankingPolicy.finalsCutoffs['2027'],'2027-12-13');const diff=diffSummary(a,b,patch);assert.equal(diff.rankingChanges[0].afterPoints,500);assert.equal(diff.raceChanges[0].afterPoints,500);assert.equal(diff.ledgerChanges[0].afterPoints,750);
});
