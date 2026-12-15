'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/game-hooks.js'),'utf8');
function fixture(hookSource=source){
 let rng=10,items=0,phase='active';const queued=[],snapshots=[];
 const api={recommendItem:()=>({id:++items,roll:++rng}),rollItemName:()=>++rng,suggestItemStats:()=>++rng,previewItemNames:()=>++rng,
  difficultyGateReadout:()=>({qualify:1,atLevel:1,gate:1,median:1})};
 const painted=[],decorated=[],demolished=[];
 const callbacks={place:()=>false,createZone:()=>false,updateZonePoints:()=>false,
  placeDecoration:(x,y,kind)=>decorated.push([x,y,kind]),
  removeTreesNear:()=>true,
  commitEditorElevationStroke:()=>true};
 const store={api,setSnapshot:s=>snapshots.push(s),setPlacementHint(){},placeRot:0};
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
  sim:{ctx:{rng:{getState:()=>rng,setState:s=>rng=s},stats:{money:800},grid,decorations:[],instances:[{blueprint:{ground:[1,1],elevation:[0,0],decor:[],trees:[]}}],mobSpawners:[],items:{defs:[]},quests:{defs:[]}},step:()=>{}},
  __mmosCoopSession:{state:()=>({phase})},dispatchEvent(){},Event:class{},
  ym:(_ctx,points)=>({ok:points.length>=3,reason:'polygon'}),G4:()=>({ok:true,reason:''}),placementHintText:s=>s,placementOpts:()=>({faction:'Alliance'}),
  bj:()=>true,iq:()=>-1,buildFactionSnapshots:()=>['Alliance'],buildFactionChoices:()=>['Alliance']};
 vm.runInNewContext(hookSource,context);const g=context.__mmosCoopGame;
 g.clientMode=true;g.onCommand=(name,args)=>queued.push({name,args});
 return {g,api,callbacks,queued,snapshots,rng:()=>rng,items:()=>items,fail:()=>phase='failed',painted,decorated,demolished,grid,clock,instances:context.sim.ctx.instances};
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
