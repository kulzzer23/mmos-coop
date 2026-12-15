'use strict';
// Release launcher: finds the player's own MMOS install, prepares an isolated
// patched copy and starts it with a persistent profile. No game files are shipped.
const fs=require('node:fs'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {prepare}=require('./prepare.cjs');
const packageRoot=path.resolve(__dirname,'..');

function parseArgs(argv){
  const out={game:null,profile:'player'};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==='--game')out.game=argv[++i];
    else if(argv[i]==='--profile')out.profile=argv[++i];
    else if(argv[i]==='--help'||argv[i]==='-h')out.help=true;
    else throw new Error('Неизвестный параметр: '+argv[i]);
  }
  if(!out.profile||!/^[A-Za-z0-9_-]{1,32}$/.test(out.profile))throw new Error('Некорректное имя профиля');
  return out;
}
function regQuery(key,value){
  for(const view of ['', '/reg:32', '/reg:64']){
    try{
      const args=['query',key,'/v',value,'/t','REG_SZ'].concat(view?[view]:[]);
      const out=execFileSync('reg',args,{encoding:'utf8',windowsHide:true});
      const match=out.match(/REG_SZ\s+(.+)/i);
      if(match)return match[1].trim();
    }catch{}
  }
  return null;
}
function steamLibraries(){
  const libs=[],seen=new Set();
  const add=p=>{ if(p&&fs.existsSync(p)&&!seen.has(p.toLowerCase())){ seen.add(p.toLowerCase()); libs.push(p); } };
  for(const key of ['HKCU\\Software\\Valve\\Steam','HKLM\\Software\\Valve\\Steam','HKLM\\Software\\WOW6432Node\\Valve\\Steam']){
    add(regQuery(key,'SteamPath'));
  }
  for(const lib of [...libs]){
    const vdf=path.join(lib,'steamapps','libraryfolders.vdf');
    if(!fs.existsSync(vdf))continue;
    try{
      const text=fs.readFileSync(vdf,'utf8');
      for(const entry of text.matchAll(/"path"\s*"([^"]+)"/g)){
        add(entry[1].replace(/\\\\/g,'\\').replace(/\\\//g,'\\'));
      }
    }catch{}
  }
  for(const base of [process.env['ProgramFiles'],process.env['ProgramFiles(x86)']]){
    if(base)add(path.join(base,'Steam'));
  }
  for(const drive of ['C:','D:','E:','F:','G:']){
    add(path.join(drive,'Steam'));
    add(path.join(drive,'SteamLibrary'));
    add(path.join(drive,'Games','Steam'));
    add(path.join(drive,'Games','SteamLibrary'));
    add(path.join(drive,'Program Files (x86)','Steam'));
    add(path.join(drive,'Program Files','Steam'));
  }
  return libs;
}
function findMmos(common){
  try{
    for(const dir of fs.readdirSync(common,{withFileTypes:true})){
      if(!dir.isDirectory())continue;
      const full=path.join(common,dir.name);
      const inner=path.join(full,'MMOS-win32-x64');
      if(fs.existsSync(path.join(inner,'MMOS.exe')))return inner;
      if(fs.existsSync(path.join(full,'MMOS.exe')))return full;
    }
  }catch{}
  return null;
}
function findGame(){
  for(const lib of steamLibraries()){
    const exact=path.join(lib,'steamapps','common','MMOS MMO Simulator','MMOS-win32-x64');
    if(fs.existsSync(path.join(exact,'MMOS.exe')))return exact;
    const found=findMmos(path.join(lib,'steamapps','common'));
    if(found)return found;
  }
  return null;
}
function main(){
  const options=parseArgs(process.argv.slice(2));
  if(options.help){
    console.log('Start-MMOS-Co-op.cmd [--game <папка MMOS-win32-x64>] [--profile <имя>]');
    return;
  }
  let game=options.game?path.resolve(options.game):findGame();
  if(!game||!fs.existsSync(path.join(game,'MMOS.exe'))){
    console.error('MMOS не найдена. Укажите папку с MMOS.exe:');
    console.error('  Start-MMOS-Co-op.cmd --game "D:\\Games\\Steam\\steamapps\\common\\MMOS MMO Simulator\\MMOS-win32-x64"');
    process.exitCode=1;return;
  }
  try{game=fs.realpathSync.native(game);}catch{}
  const runtime=path.join(packageRoot,'runtime');
  console.log('Игра: '+game);
  console.log('Подготовка изолированной копии (оригинал не изменяется)…');
  prepare(game,runtime);
  const profile=path.join(packageRoot,'profiles',options.profile);
  fs.mkdirSync(profile,{recursive:true});
  const child=spawn(path.join(runtime,'MMOS.exe'),[],{cwd:runtime,detached:true,stdio:'ignore',windowsHide:false,
    env:{...process.env,SteamAppId:'4873130',SteamGameId:'4873130',MMOS_COOP_PROFILE:profile}});
  child.unref();
  console.log('Запущено. Откройте Sandbox (или загрузите сохранение), затем кнопку Co-op внизу справа.');
  console.log('Хост: Host или Steam-пригласить. Партнёр: Join или примите приглашение в Steam.');
  console.log('Профиль сохранений: '+profile);
}
if(require.main===module){
  try{main();}catch(error){console.error('Ошибка запуска: '+String(error.message||error));process.exitCode=1;}
}
module.exports={findGame,steamLibraries,parseArgs};
