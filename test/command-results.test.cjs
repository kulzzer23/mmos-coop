'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/renderer.js'),'utf8');
function element(){return {style:{},textContent:'',contains:()=>false,querySelector(k){return (this.nodes??={})[k]??=element();}};}
async function pair(rendererSource=source){
  const queue=[],seats=[];
  function seat(index){
    let receive,timer,state={tick:0,rng:1,paused:true,speed:1,menu:false,worldWidth:100,worldHeight:100,items:[]};
    const g={commandNames:['createItem','updateItem','explode'],summary:()=>({...state,items:state.items.length}),
      snapshot:()=>({grid:{width:100,height:100},state:structuredClone(state)}),apply:d=>{state=structuredClone(d.state)},step:()=>state.tick++,
      setRng:value=>{state.rng=value},
      command(name,args){if(name==='explode')throw Error('Native command failed');if(name==='createItem'){const id=state.items.length;state.items.push({id,...args[0]});return id;}if(name==='updateItem')Object.assign(state.items[args[0]],args[1]);}};
    const diagnostics=[];
    const wire={connect:async()=>{},close:async()=>{},diagnostic:d=>diagnostics.push(structuredClone(d)),send:m=>queue.push({to:1-index,message:structuredClone(m)}),onEvent:fn=>receive=fn};
    const window={mmosCoop:wire,__mmosCoopGame:g,addEventListener(){}};
    vm.runInNewContext(rendererSource,{window,document:{createElement:element,body:{append(){}}},console:{info(){}},performance:{now:()=>0},setInterval:fn=>(timer=fn,1),clearInterval(){},setTimeout:()=>1,clearTimeout(){},requestAnimationFrame(){},innerWidth:100,innerHeight:100});
    return {session:window.__mmosCoopSession,g,diagnostics,tick:()=>timer(),receive:m=>receive({type:'message',data:{message:m,peerId:'1'}}),disconnect:()=>receive({type:'disconnect',data:'1'}),items:()=>state.items};
  }
  seats.push(seat(0),seat(1));
  const flush=()=>{let n=0;while(queue.length){assert(++n<1000);const {to,message}=queue.shift();seats[to].receive(message);}};
  await seats[0].session.connect({mode:'host',token:'1234567890123456'});
  await seats[1].session.connect({mode:'join',host:'127.0.0.1',token:'1234567890123456'});
  flush();
  assert(seats.every(s=>s.session.state().phase==='active'));
  return {host:seats[0],join:seats[1],flush};
}
async function assertConcurrentResults(rendererSource){
  const {host,join,flush}=await pair(rendererSource);
  const a=host.session.commandAsync('createItem',[{name:'host'}]);
  const b=join.session.commandAsync('createItem',[{name:'partner'}]);
  let settled=false;b.then(()=>settled=true);await Promise.resolve();assert.equal(settled,false);
  flush();host.tick();flush();
  const [aId,bId]=await Promise.all([a,b]);assert.equal(aId,0);assert.equal(bId,1);
  host.session.command('updateItem',[aId,{kind:'gear'}]);join.session.command('updateItem',[bId,{kind:'questItem'}]);
  flush();host.tick();flush();
  assert.deepEqual(host.items(),join.items());assert.equal(host.items()[0].kind,'gear');assert.equal(host.items()[1].kind,'questItem');
  assert.equal(host.session.state().summary.tick,0);assert.equal(join.session.state().pendingResults,0);
}
test('simultaneous creations return distinct real IDs to their own caller, then update the right items',()=>assertConcurrentResults(source));
test('negative control: the same scenario detects lost creation results',async()=>{
  const broken=source.replace('pending.resolve(result);','pending.resolve(undefined);');
  assert.notEqual(broken,source);
  await assert.rejects(assertConcurrentResults(broken),error=>error.code==='ERR_ASSERTION');
});
test('stop and disconnect reject pending results without inventing an ID',async()=>{
  for(const action of ['stop','disconnect']){
    const {join}=await pair();const pending=join.session.commandAsync('createItem',[]);
    const rejected=assert.rejects(pending,/stopped/);
    if(action==='stop')await join.session.stop();else join.disconnect();
    await rejected;assert.equal(join.session.state().pendingResults,0);assert.equal(join.items().length,0);
  }
});
test('a later native error in the same step cancels earlier results',async()=>{
  const {host,join,flush}=await pair();const pending=join.session.commandAsync('createItem',[]);const rejected=assert.rejects(pending,/stopped/);
  join.session.command('explode',[]);flush();host.tick();flush();await rejected;
  assert.equal(host.session.state().phase,'failed');assert.equal(join.session.state().phase,'failed');
});
test('peer cannot claim the host result namespace',async()=>{
  const {host,flush}=await pair();
  host.receive({type:'command',name:'createItem',args:[{name:'peer'}],origin:'host',requestId:1});
  const pending=host.session.commandAsync('createItem',[{name:'host'}]);host.tick();flush();
  assert.equal(await pending,1);assert.equal(host.items()[1].name,'host');
});
test('pending results are bounded and invalid requests fail closed',async()=>{
  const {join}=await pair();const pending=[];
  for(let n=0;n<101;n++)pending.push(join.session.commandAsync('createItem',[]));
  const results=await Promise.allSettled(pending);assert(results.every(r=>r.status==='rejected'));
  assert.equal(join.session.state().pendingResults,0);assert.equal(join.session.state().phase,'failed');
});
test('desync diagnostic contains expected and actual summary plus recent command names',async()=>{
  const {host}=await pair();host.session.command('createItem',[{name:'diagnostic test'}]);host.tick();
  host.receive({type:'hash',seq:1,hash:'different'});
  assert.equal(host.session.state().phase,'failed');
  const d=host.diagnostics[0];assert.equal(d.mismatch.actual,'different');
  assert.equal(JSON.parse(d.mismatch.expected).items,1);assert.deepEqual([...d.recentSteps[0].commands],['createItem']);
});
