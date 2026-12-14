'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/local-test.js'),'utf8');
async function run({mode='host',menu=false,config=true,retries=0,alreadyCreated=false}={}){
 const calls=[],badge={style:{}},stored=new Map(alreadyCreated?[['mmos-local-join-world','1']]:[]);
 const launch={mode,seed:42,worldSize:100,token:'1234',port:47000};
 const window={mmosCoop:{launchConfig:async()=>config?launch:null},
   __mmosCoopGame:{summary:()=>({menu,worldWidth:100,worldHeight:100}),startTestWorld:async(...args)=>calls.push(['world',...args])},
   __mmosCoopLobby:{open:async options=>calls.push(['lobby',options.mode])},
   __mmosCoopSession:{connect:async options=>{calls.push(['connect',options]);if(retries-->0)throw Error('Host not ready')},stop:async()=>calls.push(['stop']),state:()=>({phase:'active',summary:{tick:0,paused:true}})}};
 await vm.runInNewContext(source,{window,document:{title:'',body:{append:()=>calls.push(['badge'])},createElement:()=>badge,querySelector:()=>null},sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v)},setTimeout:fn=>{fn();},setInterval:()=>1,console:{error(){}},Date});
 return {calls,badge};
}
test('ordinary launch does not auto-create a world or connect',async()=>assert.equal((await run({config:false})).calls.length,0));
test('local host at the title screen opens the save lobby and does not create a world',async()=>{
 const {calls}=await run({menu:true});
 assert.deepEqual(calls.find(x=>x[0]==='lobby'),['lobby','local-host']);
 assert(!calls.some(x=>x[0]==='world'||x[0]==='connect'));
});
test('local partner at the title screen creates one matching world, not a second after returning to menu',async()=>{
 const first=await run({mode:'join',menu:true});assert.deepEqual(first.calls.find(x=>x[0]==='world'),['world',42,100]);assert(!first.calls.some(x=>x[0]==='connect'));
 const second=await run({mode:'join',menu:true,alreadyCreated:true});
 assert(!second.calls.some(x=>x[0]==='world'));assert.match(second.badge.textContent,/не создался/);
});
test('local partner retries while host starts and reports connection only after connect succeeds',async()=>{
 const {calls,badge}=await run({mode:'join',retries:2});assert.equal(calls.filter(x=>x[0]==='connect').length,3);assert.equal(calls.filter(x=>x[0]==='stop').length,2);assert.match(badge.textContent,/Подключён/);
});
test('host bind failure is surfaced without retrying indefinitely',async()=>{
 const {calls,badge}=await run({retries:1});assert.equal(calls.filter(x=>x[0]==='connect').length,1);assert.match(badge.textContent,/Ошибка/);
});
