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
function steamLibraries(){
  const libs=[];
  try{
    const out=execFileSync('reg',['query','HKCU\\Software\\Valve\\Steam','/v','SteamPath'],{encoding:'utf8',windowsHide:true});
    const match=out.match(/SteamPath\s+REG_SZ\s+(.+)/i);
    if(match){
      const steamPath=match[1].trim().replace(/\//g,'\\');
      libs.push(steamPath);
      const vdf=path.join(steamPath,'steamapps','libraryfolders.vdf');
      if(fs.existsSync(vdf)){
        const text=fs.readFileSync(vdf,'utf8');
        for(const entry of text.matchAll(/"path"\s+"([^"]+)"/g))libs.push(entry[1].replace(/\\\\/g,'\\'));
      }
    }
  }catch{}
  for(const drive of ['C:','D:','E:','F:','G:']){
    libs.push(path.join(drive,'Steam'),path.join(drive,'SteamLibrary'),path.join(drive,'Games','Steam'),path.join(drive,'Games','SteamLibrary'));
  }
  return [...new Set(libs)];
}
function findGame(){
  for(const lib of steamLibraries()){
    const candidate=path.join(lib,'steamapps','common','MMOS MMO Simulator','MMOS-win32-x64');
    if(fs.existsSync(path.join(candidate,'MMOS.exe')))return candidate;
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
