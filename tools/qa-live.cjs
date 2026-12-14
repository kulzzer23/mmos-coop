'use strict';
// Node 22+; operates exclusively on existing isolated test-game CDP targets.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const args=process.argv.slice(2);
function arg(name,fallback){const i=args.indexOf(name);return i<0?fallback:args[i+1];}
const ports=[Number(arg('--host-cdp',19372)),Number(arg('--client-cdp',19373))];
const sessionPort=Number(arg('--port',47000));
const reportPath=path.resolve(__dirname,'../qa-report.json');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function call(port,expression){
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(5000)})).json();
 const page=pages.find(p=>p.type==='page'&&p.url.startsWith('file:')&&decodeURI(p.url).includes('/local/test-game/'));
 if(!page)throw Error('No isolated /local/test-game/ page on CDP port '+port);
 const address=new URL(page.webSocketDebuggerUrl);
 if(address.protocol!=='ws:'||!['127.0.0.1','localhost'].includes(address.hostname)||Number(address.port)!==port)throw Error('Unexpected CDP endpoint');
 const ws=new WebSocket(address);
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>finish(Error('CDP request timed out')),15000);
  function finish(error,value){clearTimeout(timer);ws.close();if(error)reject(error);else resolve(value);}
  ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));
  ws.onerror=()=>finish(Error('CDP connection failed'));
  ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id!==1)return;if(m.error||m.result?.exceptionDetails)return finish(Error('Game evaluation failed'));finish(null,m.result?.result?.value);};
 });
}
const both=expression=>Promise.all(ports.map(port=>call(port,expression)));
async function until(label,predicate,timeout=60000){const deadline=Date.now()+timeout;while(Date.now()<deadline){const result=await predicate();if(result)return result;await wait(150);}throw Error('Timed out: '+label);}
function sameSnapshot(a,b){
 function clean(value){if(Array.isArray(value))return value.map(clean);if(value&&typeof value==='object'){const out={};for(const key of Object.keys(value).sort())if(key!=='savedAt')out[key]=clean(value[key]);return out;}return value;}
 return JSON.stringify(clean(a))===JSON.stringify(clean(b));
}
const command=(name,args=[])=>call(ports[1],'__mmosCoopSession.command('+JSON.stringify(name)+','+JSON.stringify(args)+');true');
async function main(){
 const report={schema:1,startedAt:new Date().toISOString(),gameBuild:'27321324',result:'FAIL',checks:[],limitations:['Native snapshots omit transient state. This scenario does not prove full game synchronization.']};
 let connected=false;
 try{
  const before=await both('({game:__mmosCoopGame.summary(),session:__mmosCoopSession.state()})');
  assert(before.every(s=>!s.game.menu&&s.game.paused&&s.game.tick===0),'Expected fresh paused tick-zero worlds');
  assert(before.every(s=>s.session.mode==='offline'),'Expected disconnected sessions');
  assert(before.every(s=>s.game.worldWidth===100&&s.game.worldHeight===100),'Expected size-100 worlds');
  report.checks.push('fresh-paused-worlds');
  const token=crypto.randomBytes(24).toString('hex');
  connected=true;
  await call(ports[0],'__mmosCoopSession.connect('+JSON.stringify({mode:'host',host:'127.0.0.1',port:sessionPort,token})+')');
  await call(ports[1],'__mmosCoopSession.connect('+JSON.stringify({mode:'join',host:'127.0.0.1',port:sessionPort,token})+')');
  await until('active sessions',async()=>{const s=await both('__mmosCoopSession.state()');if(s.some(x=>x.phase==='failed'))throw Error('Session failed during handshake');return s.every(x=>x.phase==='active');});
  report.checks.push('real-client-handshake');
  const created=await Promise.all(ports.map((port,index)=>call(port,
   '__mmosCoopSession.commandAsync("createItem",[{name:'+JSON.stringify('Concurrent '+index)+'}])')));
  assert(created.every(Number.isInteger)&&created[0]!==created[1],'Concurrent creates must return distinct IDs');
  await Promise.all(ports.map((port,index)=>call(port,
   '__mmosCoopSession.commandAsync("updateItem",['+created[index]+',{name:'+JSON.stringify('Confirmed '+index)+'}])')));
  const compound=await call(ports[1],`(async()=>{
   const g=__mmosCoopGame;
   const itemId=await g.invokeAsync(g.api,'createItem',[]);
   const questId=await __mmosCoopSession.commandAsync('createQuest',[]);
   await __mmosCoopSession.commandAsync('updateItem',[itemId,{name:'Async quest item',kind:'questItem'}]);
   await __mmosCoopSession.commandAsync('updateQuest',[questId,{objective:{type:'collect',itemId,count:3}}]);
   return {itemId,questId};
  })()`);
  assert(Number.isInteger(compound.itemId)&&Number.isInteger(compound.questId));
  const compoundSnapshots=await both('__mmosCoopGame.snapshot()');
  assert(sameSnapshot(...compoundSnapshots),'Snapshots differ after compound creation');
  for(const s of compoundSnapshots){
   for(let index=0;index<2;index++)assert.equal(s.items.defs.find(i=>i.id===created[index])?.name,'Confirmed '+index);
   assert.equal(s.items.defs.find(i=>i.id===compound.itemId)?.kind,'questItem');
   assert.equal(s.quests.defs.find(q=>q.id===compound.questId)?.objective.itemId,compound.itemId);
  }
  report.checks.push('simultaneous-host-and-partner-create-results','updates-use-confirmed-ids','compound-quest-item-reference');
  await command('createItem',[{name:'Coop QA sword',kind:'gear',slot:'mainHand',minLevel:1}]);
  await command('createQuest',[]);
  await command('createZone',[[{x:45,y:24},{x:62,y:24},{x:62,y:40},{x:45,y:40}]]);
  await command('@place',['factionSpawner',51,30,{faction:'Alliance'},0]);
  await command('@place',['mobSpawner',55,30,{},0]);
  await until('placements',async()=>{const s=await both('__mmosCoopGame.summary()');return s.every(x=>x.spawners===1);});
  await command('togglePause');
  await until('200 simulation ticks',async()=>{const s=await both('__mmosCoopSession.state()');if(s.some(x=>x.phase==='failed'))throw Error('Session failed while simulating');return s.every(x=>x.summary.tick>=200);},90000);
  await command('togglePause');
  await until('both worlds paused',async()=>{const s=await both('__mmosCoopSession.state()');if(s.some(x=>x.phase==='failed'))throw Error('Session failed while pausing');return s.every(x=>x.summary.paused);});
  const snapshots=await both('__mmosCoopGame.snapshot()');
  assert(sameSnapshot(...snapshots),'Native snapshots differ');
  for(const s of snapshots){assert.equal(s.mobs.length,5,'Expected five mobs');assert(s.adventurers.length>0,'Expected adventurers');assert.equal(s.mobSpawners.length,1);assert.equal(s.factionSpawners.length,1);assert.equal(s.zones.length,1);assert(s.items.defs.some(i=>i.name==='Coop QA sword'),'Created item missing');assert(s.quests.defs.length>0,'Created quest missing');}
  report.checks.push('client-authored-item-quest-zone-spawners','200-native-ticks','native-snapshots-equal-except-savedAt','five-mobs-and-adventurers');
  report.counts={mobs:snapshots[0].mobs.length,adventurers:snapshots[0].adventurers.length};
  report.ticks=(await both('__mmosCoopGame.summary().tick'));
  report.result='PASS';
 }catch(error){report.error=String(error.message||error);process.exitCode=1;}
 finally{
  if(connected){
   const cleanup=await Promise.allSettled(ports.map(port=>call(port,'(async()=>{if(!__mmosCoopGame.summary().paused)__mmosCoopGame.command("togglePause",[]);await __mmosCoopSession.stop();if(!__mmosCoopGame.summary().paused)__mmosCoopGame.command("togglePause",[]);return __mmosCoopGame.summary().paused;})()')));
   report.cleanupPaused=cleanup.every(r=>r.status==='fulfilled'&&r.value===true);
   if(!report.cleanupPaused){report.result='FAIL';report.error='Cleanup could not confirm both worlds paused';process.exitCode=1;}
  }
  report.finishedAt=new Date().toISOString();fs.writeFileSync(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={sameSnapshot};

