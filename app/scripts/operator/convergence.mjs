// Wait only for an already verified old or new release. Never accept unknown content.
import assert from 'node:assert/strict';
import {hash} from './data.mjs';
function matches(response,file){return file?response.status===200&&hash(response.bytes)===file.sha256:response.status===404;}
export async function waitForRelease({read,assertLive,from,to,urls,delay=ms=>new Promise(r=>setTimeout(r,ms)),attempts=20,interval=3000,stable=2}){
 let consecutive=0;
 for(let i=0;i<attempts;i++){
  await assertLive();let allNew=true;
  for(const url of urls){
   const res=await read(url);const newMatch=matches(res,to[url]),oldMatch=matches(res,from[url]);
   assert.ok(newMatch||oldMatch,'Unexpected response for '+url+' (HTTP '+res.status+'); neither verified release matched');
   if(!newMatch)allNew=false;
  }
  if(allNew){consecutive++;if(consecutive>=stable)return;}else consecutive=0;
  if(i+1<attempts)await delay(interval);
 }
 throw Error('Gateway did not converge to exact candidate within bounded checks');
}
