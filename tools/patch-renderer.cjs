'use strict';
const fs = require('node:fs');
const path = require('node:path');
// Exact shipped-build handlers. Keep the native post-create UI logic, but wait
// until ordered replay supplies its actual ID. These anchors are not decompiled code.
const asyncEditors = [
  ["'onClick':()=>{const b3E=b36;JB?.['playUi'](b3E(0x20675));const LC=JB?.['recommendItem'](KO());",
   "'onClick':async()=>{const b3E=b36;JB?.['playUi'](b3E(0x20675));const LC=await globalThis.__mmosCoopGame.invokeAsync(JB,'recommendItem',[KO()]);"],
  ["'onClick':()=>{const b3D=b36;JB?.[b3D(0x19154)](b3D(0x20675));const LC=JB?.[b3D(0x13fc1)](Kk['id'],KO());",
   "'onClick':async()=>{const b3D=b36;JB?.[b3D(0x19154)](b3D(0x20675));const LC=await globalThis.__mmosCoopGame.invokeAsync(JB,'rerollRecommendedItem',[Kk['id'],KO()]);"],
  ['function Lq(){const b3n=b36,LC=JB?.[b3n(0x1376f)](Lp());',
   "async function Lq(){const b3n=b36,LC=await globalThis.__mmosCoopGame.invokeAsync(JB,'createItem',[Lp()]);"],
  ["'onCreate':()=>{const b1R=b1K,JM=Jr?.[b1R(0x1376f)]();",
   "'onCreate':async()=>{const b1R=b1K,JM=await globalThis.__mmosCoopGame.invokeAsync(Jr,'createItem',[]);"],
  ["'onCreate':()=>{const bV9=bV1,Kl=Jq?.[bV9(0x1376f)]();",
   "'onCreate':async()=>{const bV9=bV1,Kl=await globalThis.__mmosCoopGame.invokeAsync(Jq,'createItem',[]);"],
  ["'onCreate':()=>{const bVb=bV1,Kn=Jq?.[bVb(0x1376f)]();",
   "'onCreate':async()=>{const bVb=bV1,Kn=await globalThis.__mmosCoopGame.invokeAsync(Jq,'createItem',[]);"],
  ["'onCreateItem':Kl=>{const bVc=bV1,Km=Jq?.[bVc(0x1376f)]();",
   "'onCreateItem':async Kl=>{const bVc=bV1,Km=await globalThis.__mmosCoopGame.invokeAsync(Jq,'createItem',[]);"],
  ["function JK(JL){const b1p=b1m;if(!Js)return;const JM=Js[b1p(0x1376f)]({'kind':'gear','slot':JL,'minLevel':JJ});",
   "async function JK(JL){const b1p=b1m;if(!Js)return;const JM=await globalThis.__mmosCoopGame.invokeAsync(Js,'createItem',[{'kind':'gear','slot':JL,'minLevel':JJ}]);if(typeof JM!=='number')return;"]
];
function patchRenderer(source) {
  for (const [before,after] of asyncEditors) {
    if (source.split(before).length !== 2) throw new Error('Unsupported MMOS build: editor anchor mismatch');
    source = source.replace(before,after);
  }
  const anchor = 'clock[cOW(0x1f0ff)](Jr,sim[cOW(0x8a3a)])';
  if (source.split(anchor).length !== 2) throw new Error('Unsupported MMOS build: clock anchor mismatch');
  source = source.replace(anchor, '(globalThis.__mmosCoopGame?.clientMode ? void 0 : '+anchor+')');
  // The quest map-pick handler calls internal helpers directly and bypasses the
  // mod API. Route those picks through the shared API commands instead.
  const questPicks = [
    ['ef(sim[cEv(0x127c8)],Js[cEv(0x11db5)],Jw,!![])', 'useGameStore.getState().api.setQuestGiver(Js[cEv(0x11db5)],Jw,!![])'],
    ["lh(sim['ctx'],Js[cEv(0x11db5)],", 'useGameStore.getState().api.updateQuest(Js[cEv(0x11db5)],'],
    ['lh(sim[cEv(0x127c8)],Js[cEv(0x11db5)],', 'useGameStore.getState().api.updateQuest(Js[cEv(0x11db5)],']
  ];
  for (const [before, after] of questPicks) {
    if (source.split(before).length !== 2) throw new Error('Unsupported MMOS build: quest pick anchor mismatch: ' + before.slice(0, 48));
    source = source.replace(before, after);
  }
  // Reopening a dungeon/PvP map after the editor prompt also bypasses the API.
  const reopenPicks = [
    ['const Jx=reopenFamily(sim[cGg(0x127c8)],Jr);',
     'const Jx=(globalThis.__mmosCoopGame?.clientMode?globalThis.__mmosCoopGame.reopenFamily(Jr):reopenFamily(sim[cGg(0x127c8)],Jr));'],
    ['const Jt=Hw(sim[cGh(0x127c8)],Jp,cGh(0x6bb6));',
     'const Jt=(globalThis.__mmosCoopGame?.clientMode?globalThis.__mmosCoopGame.reopenPvpMap(Jp):Hw(sim[cGh(0x127c8)],Jp,cGh(0x6bb6)));']
  ];
  for (const [before, after] of reopenPicks) {
    if (source.split(before).length !== 2) throw new Error('Unsupported MMOS build: reopen anchor mismatch: ' + before.slice(0, 48));
    source = source.replace(before, after);
  }
  // Creating a subclass (spellbook) returns its real ID synchronously in the
  // original UI. In co-op it must await the ordered command result.
  const subclassCreate = [
    "JB=()=>{const c61=c60,JC=Jq?.[c61(0x281a)](Jp['id'])??null;if(JC!==null)Js(JC);};",
    "JB=async()=>{const c61=c60,JC=await globalThis.__mmosCoopGame.invokeAsync(Jq,'createSubclass',[Jp['id']]);if(JC!==null&&JC!==undefined)Js(JC);};"
  ];
  if (source.split(subclassCreate[0]).length !== 2) throw new Error('Unsupported MMOS build: subclass create anchor mismatch');
  source = source.replace(subclassCreate[0], subclassCreate[1]);
  const hooks = fs.readFileSync(path.join(__dirname, '../src/game-hooks.js'), 'utf8');
  const ready="reportBoot(0.98),globalThis[WP(0x40c3)]='frame-loop'";
  if(source.split(ready).length!==2)throw new Error('Unsupported MMOS build: ready anchor mismatch');
  return source.replace(ready, '\ntry {\n'+hooks+'\n} catch(error) { globalThis.__mmosCoopHookError=String(error.stack||error); console.error("[coop hooks]",error); }\n'+ready);
}
module.exports = { patchRenderer, asyncEditors };
if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node patch-renderer.cjs input.js output.js');
  fs.writeFileSync(output, patchRenderer(fs.readFileSync(input,'utf8')));
}
