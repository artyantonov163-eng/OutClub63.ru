// Derived rankings never overwrite the historical ledger in /api/club.
const DAY=86400000;
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s));
const utc=s=>Date.parse(s+'T00:00:00Z');
const iso=t=>new Date(t).toISOString().slice(0,10);
export const week52=s=>iso(utc(s)+364*DAY);
export const nextMonday=s=>{const t=utc(s),dow=new Date(t).getUTCDay();return iso(t+((8-dow)%7||7)*DAY)};
export const isFinals=t=>['finals','итоговый турнир','out club finals','out finals'].includes(String(t.category||'').trim().toLowerCase()) || t.isFinals===true;
export function eventEnd(t) {
 return validDate(t.endDate)?t.endDate:validDate(t.date)?t.date:null;
}
export function samaraDate(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Samara',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const get=k=>parts.find(p=>p.type===k).value;
 return get('year')+'-'+get('month')+'-'+get('day');
}
export const activeSeasonDate=(now=new Date())=>[samaraDate(now),'2027-01-01'].sort().at(-1);
export function finalsCutoff(club,year) {
 const explicit=club.rankingPolicy?.finalsCutoffs?.[year];
 if(validDate(explicit)&&explicit.startsWith(String(year)))return explicit;
 // A cutoff without a confirmed calendar is unknown, not an invented date.
 // Once the Finals has concluded, the last regular edition can be recovered.
 const final=club.tournaments.filter(t=>isFinals(t)&&t.status==='completed'&&eventEnd(t)?.startsWith(String(year))).sort((a,b)=>eventEnd(a).localeCompare(eventEnd(b)))[0];
 if(!final)return null;
 const last=club.tournaments.filter(t=>!isFinals(t)&&t.status==='completed'&&eventEnd(t)?.startsWith(String(year))&&eventEnd(t)<(final.date||eventEnd(final))).map(eventEnd).sort().at(-1);
 return last?nextMonday(last):final.date;
}
function awardRecords(club,player){
 const events=new Map(club.tournaments.map(t=>[t.id,t]));
 return player.results.flatMap(r=>{
  const t=events.get(r.tournamentId),date=t&&eventEnd(t);
  if(!t||t.status!=='completed'||t.rated===false||!date)return [];
  const finals=isFinals(t),expiry=finals?finalsCutoff(club,Number(date.slice(0,4))+1):week52(date);
  return [{id:t.id,name:t.name,date,expiry,points:r.points,finals,tournament:t}];
 });
}
function vectorCompare(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){const diff=(b[i]||0)-(a[i]||0);if(diff)return diff}return 0}
export function compare(a,b){return b.points-a.points||a.played-b.played||vectorCompare(a.vector,b.vector)}
function ordered(rows,unranked=false){
 const sorted=rows.sort((a,b)=>unranked?(a.played===0)-(b.played===0)||compare(a,b)||a.id.localeCompare(b.id):compare(a,b)||a.id.localeCompare(b.id));
 let prev,rank=0;return sorted.map((p,i)=>{if(!prev||compare(prev,p)!==0)rank=i+1;prev=p;return {...p,rank:unranked&&!p.played?null:rank}});
}
const best9=rows=>[...rows].sort((a,b)=>b.points-a.points||a.date.localeCompare(b.date)||a.id.localeCompare(b.id)).slice(0,9);
function tally(rows,allowFinal=true){
 const ordinary=best9(rows.filter(r=>!r.finals)),finals=allowFinal?rows.filter(r=>r.finals):[],counted=[...ordinary,...finals];
 return {points:counted.reduce((s,r)=>s+r.points,0),played:rows.length,vector:counted.map(r=>r.points).sort((a,b)=>b-a),counted,ordinary,finals};
}
export function ranking(club,asOf=activeSeasonDate()){
 return ordered(club.players.map(p=>{
  const ledger=awardRecords(club,p),active=ledger.filter(r=>r.date<=asOf&&(!r.expiry||asOf<r.expiry));
  const stats=tally(active),upcoming=active.filter(r=>r.expiry&&r.expiry>asOf).sort((a,b)=>a.expiry.localeCompare(b.expiry)||b.points-a.points);
  const next=upcoming[0]||null;
  return {...p,...stats,ledger,active,next};
 }));
}
export function race(club,asOf=activeSeasonDate(),year=Number(asOf.slice(0,4))){
 const cutoff=finalsCutoff(club,year);
 return ordered(club.players.map(p=>{
  const ledger=awardRecords(club,p),active=ledger.filter(r=>!r.finals&&r.date.startsWith(String(year))&&r.date<=asOf&&(!cutoff||r.date<cutoff));
  return {...p,...tally(active,false),ledger,active};
 }),true);
}
export function archive2026(club){
 return ordered(club.players.map(p=>{
  const active=awardRecords(club,p).filter(r=>r.date.startsWith('2026'));
  return {...p,points:active.reduce((sum,r)=>sum+r.points,0),played:active.length,vector:active.map(r=>r.points).sort((a,b)=>b-a)};
 }));
}
export function categoryFor(count){return count>=8&&count<=11?250:count>=12&&count<=15?500:count===16?1000:null}
const singlesPoints={250:{W:250,F:165,SF:100,QF:50,R16:25},500:{W:500,F:330,SF:200,QF:100,R16:50},1000:{W:1000,F:650,SF:400,QF:200,R16:100}};
export function standardPoints(category,stage){if(!Object.hasOwn(singlesPoints[category]||{},stage))throw new Error('Stage or category requires organizer confirmation');return singlesPoints[category][stage]}
export function finalsPoints(groupWins,semiWin,finalWin){if(!Number.isInteger(groupWins)||groupWins<0||groupWins>3||typeof semiWin!=='boolean'||typeof finalWin!=='boolean'||(finalWin&&!semiWin))throw new Error('Invalid Finals outcome');return groupWins*200+Number(semiWin)*400+Number(finalWin)*500}
