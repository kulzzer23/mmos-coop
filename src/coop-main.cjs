'use strict';
const {app,ipcMain,BrowserWindow,screen,dialog,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const os=require('node:os'),https=require('node:https');
const {pathToFileURL}=require('node:url');
const {Transport}=require('./transport.cjs');
const localTest=require('./local-test-config.cjs').parseLocalTest(process.env.MMOS_COOP_LOCAL_TEST);
// Profile isolation happens before the game's original bootstrap executes.
const profile=process.env.MMOS_COOP_PROFILE;
if(!profile || !path.isAbsolute(profile)) throw new Error('Launch with MMOS_COOP_PROFILE set to an isolated absolute directory');
fs.mkdirSync(profile,{recursive:true});
app.setPath('appData',path.join(profile,'appdata'));
fs.mkdirSync(app.getPath('appData'),{recursive:true});
app.setPath('userData',profile);
const transport=new Transport();
const BUILD='1.0.1-coop-0.7.3';
let renderer=null,mode='offline',connecting=false;
const gamePage=pathToFileURL(path.join(__dirname,'../dist/index.html')).href;
function isGamePage(url){return url.split(/[?#]/)[0]===gamePage;}
function trusted(e){return e.senderFrame===e.sender.mainFrame && isGamePage(e.sender.getURL());}
ipcMain.handle('coop:launch-config',e=>trusted(e)?localTest:null);
let steamClient=null,steamLobby=null,steamCallbacks=false;
function lanIp(){
  for(const list of Object.values(os.networkInterfaces()))for(const item of list||[])
    if(item.family==='IPv4'&&!item.internal)return item.address;
  return '127.0.0.1';
}
function publicIp(){
  return new Promise(resolve=>{
    let done=false;const finish=value=>{if(!done){done=true;resolve(value||lanIp());}};
    try{
      const req=https.get('https://api.ipify.org',{timeout:3000},res=>{let text='';res.on('data',d=>text+=d);res.on('end',()=>finish(text.trim()));});
      req.on('error',()=>finish(lanIp()));req.on('timeout',()=>{req.destroy();finish(lanIp());});
    }catch{finish(lanIp());}
  });
}
function initSteam(){
  if(steamClient)return steamClient;
  const steam=require('steamworks.js');
  steamClient=steam.init(4873130);
  if(!steamCallbacks){
    steamCallbacks=true;
    try{
      steamClient.callback.register(steamClient.callback.SteamCallback.GameLobbyJoinRequested,async value=>{
        try{
          const lobby=await steamClient.matchmaking.joinLobby(value.lobby_steam_id);
          const data=lobby.getFullData();
          event('steam-join',{host:data.host||'',lanHost:data.lanHost||'',port:Number(data.port)||0,token:data.token||'',worldSize:Number(data.worldSize)||0});
        }catch(error){event('error','Steam: '+String(error.message||error));}
      });
    }catch(error){event('error','Steam callbacks: '+String(error.message||error));}
  }
  return steamClient;
}
ipcMain.handle('coop:steam-probe',async e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  try{const client=initSteam();const me=client.localplayer.getSteamId();return {ok:true,steamId:String(me.steamId64),name:client.localplayer.getName()};}
  catch(error){return {ok:false,error:String(error.message||error)};}
});
ipcMain.handle('coop:steam-host',async(e,options)=>{
  if(!trusted(e))throw new Error('Invalid sender');
  const port=Number(options?.port);if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid port');
  const token=String(options?.token||'');if(token.length<4)throw new Error('Password too short');
  const client=initSteam();
  const host=await publicIp();
  if(steamLobby){try{steamLobby.leave();}catch{}steamLobby=null;}
  const lobby=await client.matchmaking.createLobby(1,2);
  lobby.setData('mmos_coop','1');lobby.setData('host',host);lobby.setData('lanHost',lanIp());
  lobby.setData('port',String(port));lobby.setData('token',token);lobby.setData('worldSize',String(Number(options?.worldSize)||100));
  steamLobby=lobby;
  try{lobby.openInviteDialog();}catch{}
  return {ok:true,lobbyId:String(lobby.id),host,lanHost:lanIp(),port};
});
ipcMain.handle('coop:steam-leave',e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  if(steamLobby){try{steamLobby.leave();}catch{}steamLobby=null;}
  return {ok:true};
});
const SAVE_SEGMENT=/^[A-Za-z0-9_-]{1,128}$/;
function saveDirectory(){return path.join(profile,'saves');}
function singlePlayerSaveDirectory(){
  const appData=process.env.APPDATA||path.join(process.env.USERPROFILE||'','AppData','Roaming');
  return path.join(appData,'MMOS','saves');
}
function safeSegment(value){return typeof value==='string'&&SAVE_SEGMENT.test(value)?value:null;}
function saveMeta(record){const {data,...meta}=record;return meta;}
function readJsonFile(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}}
function listSaves(gameId){
  const id=safeSegment(gameId);if(!id)return[];
  const dir=path.join(saveDirectory(),id);
  let names=[];try{names=fs.readdirSync(dir);}catch{return[];}
  const out=[];
  for(const name of names){
    if(!name.endsWith('.json')||name.endsWith('.meta.json')||name==='game.json')continue;
    const saveId=name.slice(0,-5);if(!safeSegment(saveId))continue;
    const metaPath=path.join(dir,saveId+'.meta.json');
    let meta=readJsonFile(metaPath);
    if(!meta||meta.id!==saveId||Object.hasOwn(meta,'data')){
      const record=readJsonFile(path.join(dir,name));
      if(!record||record.id!==saveId)continue;
      meta=saveMeta(record);
      try{fs.writeFileSync(metaPath,JSON.stringify(meta));}catch{}
    }
    out.push(meta);
  }
  return out.sort((a,b)=>(b.savedAt||0)-(a.savedAt||0));
}
function listGames(){
  let entries=[];try{entries=fs.readdirSync(saveDirectory(),{withFileTypes:true});}catch{return[];}
  const games=[];
  for(const entry of entries){
    if(!entry.isDirectory()||!safeSegment(entry.name))continue;
    const game=readJsonFile(path.join(saveDirectory(),entry.name,'game.json'));
    if(game&&game.id===entry.name){games.push(game);continue;}
    const saves=listSaves(entry.name);
    if(!saves.length)continue;
    games.push({id:entry.name,name:saves[0].label||'MMO',worldSize:100,updatedAt:saves[0].savedAt||0});
  }
  return games.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
}
ipcMain.handle('coop:list-games',e=>{if(!trusted(e))throw new Error('Invalid sender');return listGames();});
ipcMain.handle('coop:list-saves',(e,gameId)=>{if(!trusted(e))throw new Error('Invalid sender');return listSaves(gameId);});
function localWorldChoiceFile(){return path.join(profile,'..','local-test-world.json');}
ipcMain.handle('coop:set-world-choice',(e,choice)=>{
  if(!trusted(e)||!localTest)throw new Error('Local test only');
  const size=Number(choice?.size);
  if(!Number.isInteger(size)||size<32||size>512)throw new Error('Invalid world size');
  const saveId=choice?.saveId??null,gameId=choice?.gameId??null;
  if(saveId!==null&&!safeSegment(saveId))throw new Error('Invalid save id');
  if(gameId!==null&&!safeSegment(gameId))throw new Error('Invalid game id');
  fs.writeFileSync(localWorldChoiceFile(),JSON.stringify({size,saveId,gameId}));
  return {size,saveId,gameId};
});
ipcMain.handle('coop:get-world-choice',e=>{
  if(!trusted(e)||!localTest)return null;
  try{const choice=JSON.parse(fs.readFileSync(localWorldChoiceFile(),'utf8'));return {size:Number(choice.size),saveId:choice.saveId??null,gameId:choice.gameId??null};}catch{return null;}
});
ipcMain.handle('coop:import-save',async e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  const parent=BrowserWindow.fromWebContents(e.sender)||undefined;
  const picked=await dialog.showOpenDialog(parent,{title:'Импорт сохранения MMOS',properties:['openFile'],filters:[{name:'MMOS save',extensions:['json']}]});
  if(picked.canceled||!picked.filePaths[0])return {canceled:true};
  let record;
  try{record=JSON.parse(fs.readFileSync(picked.filePaths[0],'utf8'));}
  catch(error){throw new Error('Не удалось прочитать JSON сохранения');}
  const id=safeSegment(record?.id),gameId=safeSegment(record?.gameId);
  if(!id||!gameId||!record?.data||typeof record.data!=='object')throw new Error('Это не файл сохранения MMOS');
  const dir=path.join(saveDirectory(),gameId);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,id+'.json'),JSON.stringify(record));
  fs.writeFileSync(path.join(dir,id+'.meta.json'),JSON.stringify(saveMeta(record)));
  const gamePath=path.join(dir,'game.json');
  if(!fs.existsSync(gamePath)){
    const width=record.data?.grid?.width,height=record.data?.grid?.height;
    fs.writeFileSync(gamePath,JSON.stringify({id:gameId,name:record.label||record.name||'Импортированный MMO',seed:record.seed||1,worldSize:width||height||100,createdAt:record.savedAt||Date.now(),updatedAt:record.savedAt||Date.now()}));
  }
  return {ok:true,id,gameId,label:record.label||record.name||'Сохранение',worldSize:record.data?.grid?.width||null};
});
ipcMain.handle('coop:export-save',async(e,options)=>{
  if(!trusted(e))throw new Error('Invalid sender');
  const id=safeSegment(options?.id),gameId=safeSegment(options?.gameId);
  if(!id||!gameId)throw new Error('Invalid save');
  const source=path.join(saveDirectory(),gameId,id+'.json');
  if(!fs.existsSync(source))throw new Error('Сохранение не найдено');
  const parent=BrowserWindow.fromWebContents(e.sender)||undefined;
  const target=await dialog.showSaveDialog(parent,{title:'Экспорт сохранения MMOS',defaultPath:'MMOS-'+id+'.json',filters:[{name:'MMOS save',extensions:['json']}]});
  if(target.canceled||!target.filePath)return {canceled:true};
  fs.copyFileSync(source,target.filePath);
  return {ok:true,path:target.filePath};
});
ipcMain.handle('coop:open-saves',async e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  fs.mkdirSync(saveDirectory(),{recursive:true});
  const error=await shell.openPath(saveDirectory());
  if(error)throw new Error(error);
  return {ok:true,path:saveDirectory()};
});
ipcMain.handle('coop:single-player-path',e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  return singlePlayerSaveDirectory();
});
ipcMain.handle('coop:import-single-player',async e=>{
  if(!trusted(e))throw new Error('Invalid sender');
  const source=singlePlayerSaveDirectory();
  if(!fs.existsSync(source))throw new Error('Папка одиночных сохранений не найдена: '+source);
  const target=saveDirectory();
  fs.mkdirSync(target,{recursive:true});
  let games=0,saves=0;
  for(const entry of fs.readdirSync(source,{withFileTypes:true})){
    if(!entry.isDirectory()||!safeSegment(entry.name))continue;
    const from=path.join(source,entry.name),to=path.join(target,entry.name);
    fs.mkdirSync(to,{recursive:true});
    for(const name of fs.readdirSync(from)){
      if(!name.endsWith('.json'))continue;
      fs.copyFileSync(path.join(from,name),path.join(to,name));
      if(!name.endsWith('.meta.json')&&name!=='game.json')saves++;
    }
    games++;
  }
  return {ok:true,games,saves,path:target};
});
ipcMain.on('coop:diagnostic',(e,data)=>{
  if(!trusted(e)||e.sender!==renderer)return;
  try{
    const text=JSON.stringify({recordedAt:new Date().toISOString(),build:BUILD,data},null,2);
    if(text.length<=262144)fs.writeFileSync(path.join(profile,'coop-diagnostic.json'),text);
  }catch(error){event('error','Could not save co-op diagnostic');}
});
function event(type,data){if(renderer&&!renderer.isDestroyed())renderer.send('coop:event',{type,data});}
function networkLog(action,details){
  try{fs.appendFileSync(path.join(profile,'coop.log'),new Date().toISOString()+' [coop] '+action+' '+JSON.stringify(details)+'\n');}catch{}
}
const networkErrors=new Map([
  ['EADDRNOTAVAIL','Адрес Host отсутствует на этом ПК. Укажите 0.0.0.0 или собственный IP Radmin VPN.'],
  ['EADDRINUSE','Порт занят на этом ПК. Закройте другой хост или выберите другой порт на обоих ПК.'],
  ['EACCES','Windows запретила использовать порт. Выберите другой порт на обоих ПК.'],
  ['ECONNREFUSED','TCP-соединение отклонено. Убедитесь, что друг нажал Host и указал этот порт.'],
  ['ECONNRESET','TCP-соединение сброшено. Проверьте порт и версию мода у хоста.'],
  ['ETIMEDOUT','Истекло время подключения TCP. Проверьте Radmin VPN и брандмауэр хоста.'],
  ['ENETUNREACH','Нет маршрута до хоста. Проверьте, что оба ПК подключены к одной сети Radmin VPN.'],
  ['EHOSTUNREACH','Хост недоступен. Проверьте адрес и статус друга в Radmin VPN.'],
  ['ENOTFOUND','Адрес хоста не найден. Введите IPv4 хоста из Radmin VPN.']
]);
transport.on('message',(message,peerId)=>event('message',{message,peerId}));
transport.on('peer',peerId=>{
  networkLog('handshake-ok',{mode:transport.mode,address:transport.peers.get(peerId)?.socket.remoteAddress});
  event('peer',peerId);
});
transport.on('handshake-failed',details=>networkLog('handshake-failed',details));
transport.on('disconnect',peerId=>event('disconnect',peerId));
transport.on('error',e=>event('error',String(e.message)));
ipcMain.handle('coop:connect',async(e,options)=>{
  if(!trusted(e)||connecting)throw new Error('Invalid sender or connection in progress');
  if(renderer && renderer!==e.sender)throw new Error('Another renderer owns co-op');
  if(!options || !['host','join'].includes(options.mode))throw new Error('Invalid mode');
  if(typeof options.token!=='string'||options.token.length<4||options.token.length>128)throw new Error('Use a session password of 4–128 characters');
  if(typeof options.host!=='string'||!options.host.length||options.host.length>253||!/^[a-zA-Z0-9.:_-]+$/.test(options.host))throw new Error('Invalid host address');
  if(!Number.isInteger(options.port)||options.port<1024||options.port>65535)throw new Error('Invalid port');
  renderer=e.sender;
  const endpoint={host:options.host,port:options.port};
  connecting=true;
  try{
    await transport.close();
    networkLog(options.mode+'-start',{...endpoint,build:BUILD});
    const result=await transport[options.mode]({...endpoint,token:options.token,build:BUILD});
    mode=options.mode;
    if(mode==='host')networkLog('listening',result);
    return {mode,result};
  }catch(error){
    networkLog(options.mode+'-failed',{...endpoint,code:error.code,message:error.message});
    await transport.close();
    mode='offline';
    const detail=networkErrors.get(error.code)||error.message;
    return {error:endpoint.host+' / TCP '+endpoint.port+' — '+detail};
  }finally{connecting=false;}
});
ipcMain.on('coop:send',(e,message,peerId)=>{if(!trusted(e)||e.sender!==renderer)return;try{transport.send(message,peerId);}catch(err){event('error',String(err.message));}});
ipcMain.handle('coop:close',async(e)=>{if(!trusted(e)||(renderer&&e.sender!==renderer))return;if(connecting)throw new Error('Connection in progress');await transport.close();mode='offline';});
app.on('before-quit',()=>transport.close());
app.on('web-contents-created',(_e,wc)=>{
  wc.on('destroyed',()=>{if(renderer===wc){renderer=null;mode='offline';void transport.close();}});
  wc.on('console-message',(_event,_level,message)=>{if(String(message).includes('[coop]'))fs.appendFileSync(path.join(profile,'coop.log'),String(message)+'\n');});
  wc.on('did-finish-load',()=>{if(isGamePage(wc.getURL())){
    if(localTest){
      const win=BrowserWindow.fromWebContents(wc);
      if(win){
        const area=screen.getPrimaryDisplay().workArea,half=Math.floor(area.width/2);
        win.setFullScreen(false);win.unmaximize();win.setMinimumSize(640,480);
        win.setBounds({x:area.x+(localTest.mode==='join'?half:0),y:area.y,width:half,height:area.height});
        win.show();
      }
    }
    const scripts=['renderer.js','local-test.js'].map(name=>fs.readFileSync(path.join(__dirname,name),'utf8')).join('\n;\n');
    wc.executeJavaScript(scripts).catch(e=>fs.appendFileSync(path.join(profile,'coop.log'),e.stack+'\n'));
  }});
});
