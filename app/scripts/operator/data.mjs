import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ranking,race,activeSeasonDate,nextMonday,eventEnd,isFinals} from '../../src/ranking2027.mjs';
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export function mediaUrls(d) {
 return [...new Set([...d.players.flatMap(p=>[p.photo,p.portrait].filter(Boolean)), ...d.tournaments.flatMap(t=>[...t.photos.map(p=>p.url),...t.documents.map(p=>p.url),...(t.cover?[t.cover.url]:[])]), ...Object.values(d.imageVariants||{}).flat().map(v=>v.url)])];
}
export function validate(d,files) {
 assert.equal(d.schemaVersion,1); assert.ok(Array.isArray(d.players)&&Array.isArray(d.tournaments));
 assert.equal(new Set(d.players.map(p=>p.id)).size,d.players.length,'Duplicate player ID');
 assert.equal(new Set(d.tournaments.map(t=>t.id)).size,d.tournaments.length,'Duplicate event ID');
 for(const p of d.players) {
  assert.match(p.id,/^player-\d+$/);assert.equal(new Set(p.results.map(r=>r.tournamentId)).size,p.results.length,'Duplicate award');
  assert.ok(Number.isSafeInteger(p.points)&&p.points>=0,'Invalid total');
  assert.equal(p.points,p.results.reduce((a,r)=>a+r.points,0),'Total mismatch');
  for(const r of p.results) {assert.ok(Number.isSafeInteger(r.points)&&r.points>=0,'Invalid points');const t=d.tournaments.find(t=>t.id===r.tournamentId);assert.ok(t?.results.some(x=>x.playerId===p.id&&x.points===r.points),'Missing reciprocal award');}
 }
 for(const t of d.tournaments){
  assert.match(t.id,/^t\d+$/);assert.equal(new Set(t.results.map(r=>r.playerId)).size,t.results.length,'Duplicate event award');
  assert.deepEqual(t.participants,t.results.map(r=>r.playerId),'Participants mismatch');
  for(const r of t.results){const p=d.players.find(p=>p.id===r.playerId);assert.ok(p?.results.some(x=>x.tournamentId===t.id&&x.points===r.points),'Unknown player or award');}
 }
 if(files)for(const url of mediaUrls(d)){assert.ok(url.startsWith('/media/')&&!url.includes('..'),'Unsafe media URL');assert.ok(files[url]?.private,'Missing protected media: '+url);}
}
const editable=['name','date','endDate','format','category','venue','description','coverageNote'];
export function applyPatch(base,patch,photos=[]) {
 assert.match(patch.operationId||'',/^[a-z0-9][a-z0-9-]{2,39}$/,'Provide stable operationId');
 assert.ok(['new','results','photos'].includes(patch.mode),'Unknown mode');
 assert.match(patch.eventId||'',/^t\d+$/,'Provide stable eventId');
 assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(patch.updatedAt||'')&&Number.isFinite(Date.parse(patch.updatedAt)),'updatedAt must be ISO date-time');
 for(const key of Object.keys(patch))assert.ok(['operationId','mode','eventId','updatedAt','event','results','photos','matches','sources','lastRegularEvent'].includes(key),'Unknown patch field: '+key);
 assert.ok(Array.isArray(patch.sources)&&patch.sources.length>0,'Record source filenames');
 const d=structuredClone(base);let t=d.tournaments.find(t=>t.id===patch.eventId);
 if(patch.mode==='new') {
  assert.ok(!t,'Event exists: use results mode for correction');
  t={id:patch.eventId,name:'',date:null,format:null,category:'',venue:'',description:'',status:'planned',rated:true,phases:[],participants:[],results:[],documents:[],photos:[],matches:[]};d.tournaments.push(t);
 } else assert.ok(t,'Unknown event');
 if(patch.mode==='photos'){assert.ok(!patch.event&&!patch.results&&!patch.matches,'Photo mode cannot change results');}
 else {
  for(const [key,value] of Object.entries(patch.event||{})){assert.ok(editable.includes(key),'Unsupported event field: '+key);assert.ok(typeof value==='string'&&value.trim(),'Empty event value');t[key]=value;}
  assert.ok(t.name&&/^\d{4}-\d{2}-\d{2}$/.test(t.date||'')&&new Date(t.date).toISOString().startsWith(t.date),'Invalid event date');
  assert.ok(['singles','doubles'].includes(t.format),'Confirm format');assert.ok(t.category&&t.venue,'Confirm category and venue');
  if(t.endDate)assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(t.endDate)&&new Date(t.endDate).toISOString().startsWith(t.endDate)&&t.endDate>=t.date,'Invalid endDate');
  assert.ok(Array.isArray(patch.results)&&patch.results.length,'Provide explicit point awards');
  assert.equal(new Set(patch.results.map(r=>r.playerId)).size,patch.results.length,'Duplicate player');
  t.results=patch.results.map(r=>{assert.ok(d.players.some(p=>p.id===r.playerId),'Unknown player ID');assert.ok(Number.isSafeInteger(r.points)&&r.points>=0,'Invalid points');assert.deepEqual(Object.keys(r).sort(),['playerId','points']);return {...r};});
  t.participants=t.results.map(r=>r.playerId);t.status='completed';
  for(const p of d.players){p.results=p.results.filter(r=>r.tournamentId!==t.id);const award=t.results.find(r=>r.playerId===p.id);if(award)p.results.push({tournamentId:t.id,points:award.points});p.points=p.results.reduce((s,r)=>s+r.points,0);}
  const order=new Map(base.players.map(p=>[p.id,p.rank]));d.players.sort((a,b)=>b.points-a.points||order.get(a.id)-order.get(b.id));d.players.forEach((p,i)=>p.rank=i+1);
  if(patch.matches){assert.ok(Array.isArray(patch.matches));t.matches=patch.matches.map((m,i)=>{
   assert.ok(Array.isArray(m.playerAIds)&&Array.isArray(m.playerBIds)&&m.playerAIds.length&&m.playerBIds.length,'Match requires player IDs');
   const ids=[...m.playerAIds,...m.playerBIds];assert.equal(new Set(ids).size,ids.length);assert.ok(ids.every(id=>t.participants.includes(id)),'Match player not in event awards');
   assert.ok(typeof m.score==='string'&&m.score.trim()&&typeof m.stage==='string','Provide source score/stage');
   const names=side=>side.map(id=>d.players.find(p=>p.id===id).name);
   return {id:`${t.id}-m${i+1}`,sideA:names(m.playerAIds),sideB:names(m.playerBIds),playerAIds:m.playerAIds,playerBIds:m.playerBIds,score:m.score,stage:m.stage};
  });}
 }
 for(const photo of photos){assert.ok(!t.photos.some(p=>p.url===photo.url),'Duplicate photo');t.photos.push({url:photo.url,caption:photo.caption});d.imageVariants||={};d.imageVariants[photo.url]=photo.variants;}
 if(photos.length)t.cover=undefined;
 if(Object.hasOwn(patch,'lastRegularEvent')){
  assert.equal(patch.lastRegularEvent,true,'Only explicit organizer-confirmed last regular event');
  assert.ok(d.rankingPolicy?.version===2027&&patch.mode!=='photos'&&!isFinals(t),'Only ordinary event of 2027 policy');
  const end=eventEnd(t),year=end.slice(0,4);assert.ok(Number(year)>=2027);
  assert.ok(!d.tournaments.some(x=>!isFinals(x)&&x.status==='completed'&&eventEnd(x)?.startsWith(year)&&eventEnd(x)>end),'Later completed regular event exists');
  d.rankingPolicy.finalsCutoffs||={};const cutoff=nextMonday(end);
  assert.ok(!d.rankingPolicy.finalsCutoffs[year]||d.rankingPolicy.finalsCutoffs[year]===cutoff,'Existing Finals cutoff differs; separate correction required');
  d.rankingPolicy.finalsCutoffs[year]=cutoff;
 }
 if(d.coverage.notes)d.coverage.notes=d.coverage.notes.map(note=>/^Данные (?:на |обновлены )/.test(note)?`Данные обновлены ${patch.updatedAt.slice(0,10)}. Это сохранённый снимок, без автоматического обновления.`:note);
 d.updatedAt=patch.updatedAt;d.coverage.tournaments=d.tournaments.length;d.coverage.completedTournaments=d.tournaments.filter(t=>t.status==='completed').length;d.coverage.matches=d.tournaments.reduce((s,t)=>s+(t.matches?.length||0),0);
 validate(d);return d;
}
export function diffSummary(base,next,patch){
 const rawChanges=next.players.flatMap(p=>{const old=base.players.find(x=>x.id===p.id);return old.points!==p.points||old.rank!==p.rank?[{id:p.id,name:p.name,beforePoints:old.points,afterPoints:p.points,beforeRank:old.rank,afterRank:p.rank}]:[];});
 const result={operationId:patch.operationId,mode:patch.mode,eventId:patch.eventId,event:next.tournaments.find(t=>t.id===patch.eventId),rankingChanges:rawChanges,sources:patch.sources};
 if(next.rankingPolicy?.version===2027){
  const asOf=activeSeasonDate(new Date(patch.updatedAt));
  const diff=(fn)=>{const old=new Map(fn(base,asOf).map(p=>[p.id,p]));return fn(next,asOf).flatMap(p=>{const prev=old.get(p.id);return prev.points!==p.points||prev.rank!==p.rank?[{id:p.id,name:p.name,beforePoints:prev.points,afterPoints:p.points,beforeRank:prev.rank,afterRank:p.rank}]:[];});};
  result.ledgerChanges=rawChanges;result.rankingChanges=diff(ranking);result.raceChanges=diff(race);result.asOf=asOf;
 }
 return result;
}
