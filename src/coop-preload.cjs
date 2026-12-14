// Appended to the original isolated preload; no general filesystem or network API.
require('electron').contextBridge.exposeInMainWorld('mmosCoop',{
  launchConfig: ()=>require('electron').ipcRenderer.invoke('coop:launch-config'),
  steamProbe: ()=>require('electron').ipcRenderer.invoke('coop:steam-probe'),
  steamHost: options=>require('electron').ipcRenderer.invoke('coop:steam-host',options),
  steamLeave: ()=>require('electron').ipcRenderer.invoke('coop:steam-leave'),
  diagnostic: data=>require('electron').ipcRenderer.send('coop:diagnostic',data),
  connect: options=>require('electron').ipcRenderer.invoke('coop:connect',options),
  close: ()=>require('electron').ipcRenderer.invoke('coop:close'),
  listGames: ()=>require('electron').ipcRenderer.invoke('coop:list-games'),
  listSaves: gameId=>require('electron').ipcRenderer.invoke('coop:list-saves',gameId),
  setWorldChoice: choice=>require('electron').ipcRenderer.invoke('coop:set-world-choice',choice),
  getWorldChoice: ()=>require('electron').ipcRenderer.invoke('coop:get-world-choice'),
  setWorldSize: size=>require('electron').ipcRenderer.invoke('coop:set-world-choice',{size}),
  getWorldSize: ()=>require('electron').ipcRenderer.invoke('coop:get-world-choice').then(choice=>choice?.size??null),
  importSave: ()=>require('electron').ipcRenderer.invoke('coop:import-save'),
  exportSave: options=>require('electron').ipcRenderer.invoke('coop:export-save',options),
  openSaves: ()=>require('electron').ipcRenderer.invoke('coop:open-saves'),
  singlePlayerPath: ()=>require('electron').ipcRenderer.invoke('coop:single-player-path'),
  importSinglePlayer: ()=>require('electron').ipcRenderer.invoke('coop:import-single-player'),
  send: (message,peerId)=>require('electron').ipcRenderer.send('coop:send',message,peerId),
  onEvent: callback=>{require('electron').ipcRenderer.on('coop:event',(_e,event)=>callback(event));}
});
