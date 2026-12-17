'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/game-hooks.js'),'utf8');
function fixture(hookSource=source){
 let rng=10,items=0,phase='active';const queued=[],snapshots=[];
 const api={recommendItem:()=>({id:++items,roll:++rng}),rollItemName:()=>++rng,suggestItemStats:()=>++rng,previewItemNames:()=>++rng,
  difficultyGateReadout:()=>({qualify:1,atLevel:1,gate:1,median:1})};
  const painted=[],decorated=[],demolished=[];
 const zones=[{id:1,faction:'Alliance',pvpEnabled:false},{id:2,faction:null,pvpEnabled:false}];
 const control=(zone)=>zone.control??(zone.control={enabled:false,point:null,progress:0,challengerFaction:null});
 const validate=(id,x,y)=>zones.some(z=>z.id===id)&&x>=0&&y>=0&&x<20&&y<20?{ok:true,point:{x:Math.floor(x)+.5,y:Math.floor(y)+.5,radius:4}}:{ok:false,reason:'outsideZone'};
 const setCapture=(id,x,y)=>{const r=validate(id,x,y);if(r.ok){const z=zones.find(z=>z.id===id),c=control(z);c.point=r.point;c.enabled=true;c.progress=0;c.challengerFaction=null;z.pvpEnabled=true;}return r;};
 const setContested=(id,on)=>{const z=zones.find(z=>z.id===id);if(!z)return false;const c=control(z);if(on&&!c.point)return false;c.enabled=on;c.progress=0;c.challengerFaction=null;if(on)z.pvpEnabled=true;return true;};
 const callbacks={place:()=>false,createZone:()=>false,updateZonePoints:()=>false,
  placeDecoration:(x,y,kind)=>decorated.push([x,y,kind]),
  removeTreesNear:()=>true,
    commitEditorElevationStroke:()=>true,
  validateCapturePoint:(id,x,y)=>validate(id,x,y).ok?'':'outsideZone',
  placeCapturePoint:(id,x,y)=>{const result=setCapture(id,x,y);if(result.ok)store.armCapturePoint(null);return result.ok;}};
  const store={api,setSnapshot:s=>snapshots.push(s),setPlacementHint(hint){this.hint=hint;},placeRot:0,capturePointZoneId:null,
  armCapturePoint(id){this.capturePointZoneId=id;}};
 api.armCapturePointPlacement=id=>store.armCapturePoint(id);
 api.cancelCapturePointPlacement=()=>store.armCapturePoint(null);
 api.setZoneContested=(id,on)=>{if(!setContested(Number(id),on)&&on)store.armCapturePoint(id);};
 const ground={paint:(x,y,terrain)=>{painted.push([x,y,terrain]);return 'ok';},erase:()=> 'ok',
  planElevationEdit:()=>({status:'changed',cells:[],blockedCells:0}),applyElevationEdit:()=>({status:'changed'}),
  planElevationStroke:()=>({status:'changed'}),applyElevationStroke:()=>({status:'changed'})};
 const grid={width:2,height:1,ground:[1,1],elevation:[0,0]};
 const clock={paused:false,speed:1,accumulator:0,tick:0,advance(dt,step){
   this.accumulator+=dt*this.speed;const limit=Math.ceil(this.speed*Math.min(dt,0.1)/0.1)+1;let n=0;
   while(this.accumulator>=0.1&&n<limit){n++;this.accumulator-=0.1;this.tick++;step(0.1,this.tick);}}};
 const context={useGameStore:{getState:()=>store},MOD_GAME_API_KEYS:Object.keys(api),buildInput:{callbacks},groundEditor:ground,clock,
  menuMode:false,
  finishDemolish:target=>demolished.push(target),
  sim:{ctx:{rng:{getState:()=>rng,setState:s=>rng=s},stats:{money:800,worldW:2,worldH:1},unlocks:{contestedZones:true},zones,grid,decorations:[],instances:[{blueprint:{ground:[1,1],elevation:[0,0],decor:[],trees:[]}}],mobSpawners:[],items:{defs:[]},quests:{defs:[]}},step:()=>{}},
  __mmosCoopSession:{state:()=>({phase})},dispatchEvent(){},Event:class{},
  ym:(_ctx,points)=>({ok:points.length>=3,reason:'polygon'}),G4:()=>({ok:true,reason:''}),placementHintText:s=>s,placementOpts:()=>({faction:'Alliance'}),
  jS:(_ctx,id,x,y)=>setCapture(id,x,y),kv:(_ctx,id,on)=>setContested(id,on),i18n_default:{t:k=>k},buildZoneSnapshots:()=>structuredClone(zones),buildZoneControlSnapshots:()=>structuredClone(zones),bj:()=>true,iq:()=>-1,buildFactionSnapshots:()=>['Alliance'],buildFactionChoices:()=>['Alliance']};
 vm.runInNewContext(hookSource,context);const g=context.__mmosCoopGame;
 g.clientMode=true;g.onCommand=(name,args)=>queued.push({name,args});
 return {g,api,callbacks,queued,snapshots,rng:()=>rng,items:()=>items,fail:()=>phase='failed',painted,decorated,demolished,grid,clock,zones,store,unlocks:context.sim.ctx.unlocks,stats:context.sim.ctx.stats,instances:context.sim.ctx.instances};
}
test('recommended item and item mutations queue without touching the local world',()=>{
 const f=fixture();f.api.recommendItem({});f.api.rollItemName(1);f.api.suggestItemStats(1);
 assert.equal(f.items(),0);assert.equal(f.rng(),10);
 assert.deepEqual(f.queued.map(x=>x.name),['recommendItem','rollItemName','suggestItemStats']);
 const result=f.g.command(f.queued[0].name,f.queued[0].args);assert.equal(result.id,1);assert.equal(f.items(),1);
});
test('local item-name preview does not consume shared RNG',()=>{
 const f=fixture();assert.equal(f.api.previewItemNames([]),11);assert.equal(f.rng(),10);
 f.g.clientMode=false;f.api.previewItemNames([]);assert.equal(f.rng(),11);
});
test('difficultyGateReadout stays local and returns the real object for the editor',()=>{
 const f=fixture();const readout=f.api.difficultyGateReadout({instanceId:1});
 assert.equal(readout.qualify,1);assert.equal(f.queued.length,0);
});
test('canvas acknowledges accepted zone and placement; invalid polygons and stopped sessions stay rejected',()=>{
 const f=fixture();assert.equal(f.callbacks.createZone([]),false);assert.equal(f.queued.length,0);
 assert.equal(f.callbacks.createZone([{x:1,y:1},{x:2,y:1},{x:2,y:2}]),true);
 assert.equal(f.callbacks.place('factionSpawner',1,1),true);assert.equal(f.queued.length,2);
 f.fail();assert.equal(f.callbacks.place('factionSpawner',2,2),false);assert.equal(f.callbacks.createZone([1,2,3]),false);assert.equal(f.queued.length,2);
});
test('replayed placement refreshes faction choices and money for both interfaces',()=>{
 const f=fixture();assert.equal(f.g.command('@place',['factionSpawner',1,1,{},0]),true);
 assert.equal(f.snapshots[0].money,800);assert.deepEqual([...f.snapshots[0].factionChoices],['Alliance']);
});

test('main-map decor and paint queue as ordered commands and apply once on replay',()=>{
 const f=fixture();
 assert.equal(f.callbacks.placeDecoration(3,4,'tree'),true);
 assert.equal(f.queued[0].name,'@placeDecoration');
 assert.equal(JSON.stringify(f.queued[0].args),JSON.stringify([3,4,'tree',null,null,null]));
 assert.equal(f.decorated.length,0);
 f.g.command('@placeDecoration',f.queued[0].args);
 assert.deepEqual(f.decorated,[[3,4,'tree']]);
 assert.equal(f.callbacks.placeDecoration(3,4,'tree'),true);
 assert.equal(f.queued.length,2);
 assert.equal(f.g.command('@paint',[1,0,2,null,null,null,null]),'ok');
 assert.deepEqual(f.painted,[[1,0,2]]);
});

test('demolish confirmation broadcasts the final target instead of removing locally',()=>{
 const f=fixture();const target={kind:'decor',x:5,y:6};
 f.g.command('@finishDemolish',[target]);
 assert.deepEqual(f.demolished,[target]);
});

test('shared speed setting advances the same number of native ticks',()=>{
 const f=fixture();f.clock.speed=2;assert.equal(f.g.step(),1);
 f.clock.speed=4;assert.equal(f.g.step(),2);
 f.clock.paused=true;assert.equal(f.g.step(),3);
});

test('summary content hash is space-independent and notices instance blueprint changes',()=>{
 const f=fixture();const before=f.g.summary().content;
 f.grid.ground[0]=9;assert.equal(f.g.summary().content,before);
 f.instances[0].blueprint.ground[0]=9;assert.notEqual(f.g.summary().content,before);
});

test('negative control catches recommendation incorrectly treated as local',()=>{
 const broken=source.replace('|lab|suggestGearStat|','|lab|recommend|suggestGearStat|');assert.notEqual(broken,source);
 const f=fixture(broken);f.api.recommendItem({});
 assert.throws(()=>assert.equal(f.items(),0),{code:'ERR_ASSERTION'});
});

test('regression: local dungeon editor arena capacity does not desync checkpoint or later steps',()=>{
 const host=fixture(),join=fixture();
 for(const f of [host,join]){
  f.stats.worldW=300;f.stats.worldH=300;
  f.grid.width=300;f.grid.height=300;
  f.clock.tick=8840;f.clock.currentDay=8;f.clock.paused=true;f.clock.speed=2;
 }
 // Exact dimensions reported in the failed 17 Dec session.
 host.grid.height=5116;
 assert.equal(host.g.contentParts().allocatedHeight,5116);
 assert.equal(join.g.contentParts().allocatedHeight,300);
 assert.equal(host.g.summary().worldHeight,300);
 assert.equal(JSON.stringify(host.g.summary()),JSON.stringify(join.g.summary()));
 // Arena capacity can change again during a local editor session.
 join.grid.height=16160;
 assert.equal(JSON.stringify(host.g.summary()),JSON.stringify(join.g.summary()));
 // A real mainland size mismatch still fails the equality check.
 join.stats.worldH=400;
 assert.notEqual(JSON.stringify(host.g.summary()),JSON.stringify(join.g.summary()));
 // A real blueprint change still fails even if the arena is local.
 join.stats.worldH=300;join.instances[0].blueprint.ground[0]=8;
 assert.notEqual(JSON.stringify(host.g.summary()),JSON.stringify(join.g.summary()));
});
test('contested first placement uses local arming but shared authoritative tower commit from either player',()=>{
 const host=fixture(),join=fixture();
 const replay=origin=>{for(const {name,args} of origin.queued.splice(0)){host.g.command(name,args);join.g.command(name,args);}};
 for(const [origin,other,id] of [[host,join,1],[join,host,2]]){
  origin.api.setZoneContested(String(id),true);
  assert.equal(origin.store.capturePointZoneId,String(id));assert.equal(other.store.capturePointZoneId,null);
  replay(origin);assert.equal(other.store.capturePointZoneId,null);assert.equal(origin.zones[id-1].control.enabled,false);
  assert.equal(origin.callbacks.placeCapturePoint(id,-1,3),false);assert.equal(origin.queued.length,0);
  assert.equal(origin.store.hint,'outsideZone');
  assert.equal(origin.callbacks.placeCapturePoint(id,6.5,7.5),true);
  assert.equal(origin.zones[id-1].control.point,null);assert.equal(other.zones[id-1].control.point,null);
  assert.equal(origin.queued[0].name,'@capturePoint');replay(origin);
  assert.deepEqual(host.zones,join.zones);assert.deepEqual(origin.zones[id-1].control.point,{x:6.5,y:7.5,radius:4});
  assert.equal(origin.zones[id-1].control.enabled,true);assert.equal(origin.zones[id-1].pvpEnabled,true);
  assert.equal(origin.store.capturePointZoneId,null);assert.equal(other.store.capturePointZoneId,null);
  assert(host.snapshots.at(-1).zoneControls);assert(join.snapshots.at(-1).zoneControls);
  assert.equal(host.g.contentHash(),join.g.contentHash());
 }
 // Both can arm independent zones; a partner's commit does not cancel the other tool.
 host.api.armCapturePointPlacement('1');join.api.armCapturePointPlacement('2');
 assert.equal(host.queued.length,0);assert.equal(join.queued.length,0);
 join.callbacks.placeCapturePoint(2,10.5,11.5);replay(join);
 assert.equal(host.store.capturePointZoneId,'1');assert.equal(join.store.capturePointZoneId,null);
 assert.deepEqual(host.zones,join.zones);host.api.cancelCapturePointPlacement();assert.equal(host.queued.length,0);
 join.api.setZoneContested('2',false);replay(join);assert.equal(host.zones[1].control.enabled,false);
 assert.deepEqual(host.zones[1].control.point,{x:10.5,y:11.5,radius:4});
 host.api.setZoneContested('2',true);replay(host);assert.equal(join.zones[1].control.enabled,true);
 assert.equal(host.store.capturePointZoneId,null);assert.deepEqual(host.zones,join.zones);
 const hash=join.g.contentHash();join.zones[1].control.point.x=12.5;assert.notEqual(join.g.contentHash(),hash);
});
test('contested rejects malformed, locked and inactive capture commands without mutating zones',()=>{
 const f=fixture();assert.throws(()=>f.g.command('@capturePoint',[1,Infinity,1]),/Invalid capture point/);
 assert.throws(()=>f.g.command('setZoneContested',['oops',true]),/Invalid contested zone command/);
 f.unlocks.contestedZones=false;assert.equal(f.callbacks.placeCapturePoint(1,1,1),false);
 assert.equal(f.g.command('@capturePoint',[1,1,1]),false);assert.equal(f.zones[0].control,undefined);
 f.unlocks.contestedZones=true;f.fail();assert.equal(f.callbacks.placeCapturePoint(1,1,1),false);assert.equal(f.queued.length,0);
 f.g.clientMode=false;assert.equal(f.callbacks.placeCapturePoint(1,1,1),true);assert.equal(f.zones[0].control.enabled,true);
});