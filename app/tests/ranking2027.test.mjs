import test from 'node:test';import assert from 'node:assert/strict';
import {ranking,race,archive2026,categoryFor,standardPoints,finalsPoints,eventEnd,week52,nextMonday,finalsCutoff} from '../src/ranking2027.mjs';
const event=(id,date,category='OCT 250',extra={})=>({id,name:id,date,category,status:'completed',rated:true,...extra});
const player=(id,rows)=>({id,name:id,points:rows.reduce((s,r)=>s+r[1],0),results:rows.map(([tournamentId,points])=>({tournamentId,points}))});
const club=(tournaments,players,rankingPolicy)=>({tournaments,players,rankingPolicy});
test('category rules, ATP singles and Finals stage points',()=>{
 assert.deepEqual([7,8,11,12,15,16,17].map(categoryFor),[null,250,250,500,500,1000,null]);
 assert.equal(standardPoints(250,'F'),165);assert.equal(standardPoints(500,'QF'),100);assert.equal(standardPoints(1000,'SF'),400);
 assert.throws(()=>standardPoints(250,'qualifier'));assert.equal(finalsPoints(3,true,true),1500);assert.equal(finalsPoints(3,true,false),1000);assert.equal(finalsPoints(0,false,false),0);assert.throws(()=>finalsPoints(0,false,true));
});
test('52 weeks from the confirmed end date, 16 May',()=>{
 assert.equal(eventEnd({id:'test',date:'2026-05-11',endDate:'2026-05-16'}),'2026-05-16');
 assert.equal(week52('2026-05-16'),'2027-05-15');
 const c=club([event('t1','2026-05-11','OCT 500',{endDate:'2026-05-16'})],[player('a',[['t1',500]])]);
 assert.equal(ranking(c,'2027-05-14')[0].points,500);assert.equal(ranking(c,'2027-05-15')[0].points,0);
});
test('best nine ordinary plus Finals, historical 2026 unchanged, race starts at zero',()=>{
 const ts=Array.from({length:11},(_,i)=>event('t'+i,'2026-12-'+String(i+1).padStart(2,'0')));
 ts.push(event('fin','2026-12-20','Итоговый турнир'));
 const p=player('a',[...ts.slice(0,-1).map((t,i)=>[t.id,(i+1)*10]),['fin',1500]]);
 const c=club(ts,[p]);assert.equal(ranking(c,'2027-01-01')[0].points,2130);
 assert.equal(archive2026(c)[0].points,2160);assert.equal(race(c,'2027-01-01')[0].rank,null);assert.equal(race(c,'2027-01-01')[0].points,0);
 assert.equal(ranking(c,'2027-12-31')[0].points,1500,'Finals remain until confirmed cutoff');
});
test('category raises from 250 to 500, old points removed regardless of attendance',()=>{
 const a=event('old','2026-07-01'),b=event('new','2027-06-30','OCT 500');
 const c=club([a,b],[player('winner',[['old',250],['new',500]]),player('absent',[['old',165]])]);
 assert.equal(ranking(c,'2027-06-29')[0].points,250);
 assert.equal(ranking(c,'2027-06-30').find(p=>p.id==='winner').points,500);
 assert.equal(ranking(c,'2027-06-30').find(p=>p.id==='absent').points,0);
 assert.equal(race(c,'2027-06-30')[0].points,500);
});
test('Finals prior year drops at approved cutoff, new Finals is extra not in race',()=>{
 const ts=[event('fin26','2026-12-20','Итоговый турнир'),event('last','2027-12-11'),event('fin27','2027-12-19','Итоговый турнир')];
 const c=club(ts,[player('a',[['fin26',1500],['last',250],['fin27',1000]])]);
 assert.equal(nextMonday('2027-12-11'),'2027-12-13');assert.equal(finalsCutoff(c,2027),'2027-12-13');
 assert.equal(ranking(c,'2027-12-12')[0].points,1750);assert.equal(ranking(c,'2027-12-13')[0].points,250);assert.equal(ranking(c,'2027-12-19')[0].points,1250);
 assert.equal(race(c,'2027-12-20')[0].points,250);
});
test('fewer tournaments breaks equal points, then highest individual results, then shared rank',()=>{
 const ts=[event('x','2027-01-01'),event('y','2027-01-02'),event('z','2027-01-03')];
 const c=club(ts,[player('b',[['x',100],['y',100]]),player('a',[['x',200]]),player('c',[['x',150],['y',50]]),player('d',[['y',150],['z',50]])]);
 const r=ranking(c,'2027-01-05');assert.deepEqual(r.map(p=>[p.id,p.rank]),[['a',1],['c',2],['d',2],['b',4]]);
});
test('zero point participation counts; non-participants in race unranked; no historic mutation',()=>{
 const c=club([event('x','2027-01-01')],[player('a',[]),player('b',[['x',0]])]);const original=JSON.stringify(c);
 const r=race(c,'2027-01-02');assert.equal(r[0].id,'b');assert.equal(r[0].rank,1);assert.equal(r[1].rank,null);assert.equal(JSON.stringify(c),original);
});
