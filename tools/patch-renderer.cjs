'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Anchors for Steam build 1.0.1. The two "strict" replacements are required for
// the co-op lockstep to run. The optional ones only correct specific UI flows
// (item editor / quest pick / dungeon reopen); if the build reshuffles them they
// are skipped with a warning instead of failing the whole install.

const strict = [
  // Skip the native clock advance while the co-op bridge drives stepping.
  ['clock[cOo(0x857a)](Jt,sim[cOo(0x1f2f9)])',
   '(globalThis.__mmosCoopGame?.clientMode ? void 0 : clock[cOo(0x857a)](Jt,sim[cOo(0x1f2f9)]))']
];

const optional = [
  // Item editor "recommend item" button.
  ["'onClick':()=>{const b3k=b2M;JD?.[b3k(0xcb0d)](b3k(0x161d1));const LE=JD?.['recommendItem'](KQ());",
   "'onClick':async()=>{const b3k=b2M;JD?.[b3k(0xcb0d)](b3k(0x161d1));const LE=await globalThis.__mmosCoopGame.invokeAsync(JD,'recommendItem',[KQ()]);"],
  // Quest objective "create item".
  ["'onCreate':()=>{const bUS=bUJ,Kn=Js?.['createItem']();",
   "'onCreate':async()=>{const bUS=bUJ,Kn=await globalThis.__mmosCoopGame.invokeAsync(Js,'createItem',[]);"],
  // Quest limit "create item".
  ["'onCreateItem':Kn=>{const bUV=bUJ,Ko=Js?.[bUV(0x522c)]();",
   "'onCreateItem':async Kn=>{const bUV=bUJ,Ko=await globalThis.__mmosCoopGame.invokeAsync(Js,'createItem',[]);"],
  // Reopen a dungeon family after the editor prompt.
  ["const Jz=reopenFamily(sim['ctx'],Jt);",
   "const Jz=(globalThis.__mmosCoopGame?.clientMode?globalThis.__mmosCoopGame.reopenFamily(Jt):reopenFamily(sim['ctx'],Jt));"]
];

function patchRenderer(source) {
  for (const [before, after] of strict) {
    if (source.split(before).length !== 2) throw new Error('Unsupported MMOS build (expected 1.0.1): ' + before.slice(0, 60));
    source = source.replace(before, after);
  }
  const skipped = [];
  for (const [before, after] of optional) {
    if (source.split(before).length !== 2) { skipped.push(before.slice(0, 60)); continue; }
    source = source.replace(before, after);
  }
  if (skipped.length) console.warn('[coop patch] skipped non-critical anchors:', skipped);
  const hooks = fs.readFileSync(path.join(__dirname, '../src/game-hooks.js'), 'utf8');
  const ready = "reportBoot(0.98),globalThis[WS(0x1631f)]='frame-loop'";
  if (source.split(ready).length !== 2) throw new Error('Unsupported MMOS build (expected 1.0.1): ready anchor');
  return source.replace(ready, '\ntry {\n' + hooks + '\n} catch(error) { globalThis.__mmosCoopHookError=String(error.stack||error); console.error("[coop hooks]",error); }\n' + ready);
}
module.exports = { patchRenderer, asyncEditors: optional, strict };
if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node patch-renderer.cjs input.js output.js');
  fs.writeFileSync(output, patchRenderer(fs.readFileSync(input, 'utf8')));
}
