'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const {prepare}=require('./prepare.cjs');
const {parseLocalTest}=require('../src/local-test-config.cjs');
const packageRoot=path.resolve(__dirname,'..');
function options(args){
  const c={game:'D:/Games/Steam/steamapps/common/MMOS MMO Simulator/MMOS-win32-x64',runtime:path.join(packageRoot,'runtime'),password:'1234',seed:77331,port:0,'host-cdp':0,'client-cdp':0};
  for(let i=0;i<args.length;i+=2){
    const key=args[i].replace(/^--/,'');
    if(!args[i].startsWith('--')||!Object.hasOwn(c,key)||args[i+1]===undefined)throw Error('Unknown or incomplete option: '+args[i]);
    c[key]=typeof c[key]==='number'?Number(args[i+1]):args[i+1];
  }
  for(const key of ['port','host-cdp','client-cdp'])if(!Number.isInteger(c[key])||(c[key]!==0&&(c[key]<1024||c[key]>65535)))throw Error('Invalid '+key);
  parseLocalTest(JSON.stringify({mode:'host',port:c.port||47000,token:c.password,seed:c.seed}));
  if(c['host-cdp']&&c['host-cdp']===c['client-cdp'])throw Error('Debug ports must differ');
  c.game=path.resolve(c.game);c.runtime=path.resolve(c.runtime);return c;
}
async function availablePort(port){
  const server=net.createServer();
  return new Promise((resolve,reject)=>{
    server.once('error',reject);server.listen(port,'127.0.0.1',()=>{const chosen=server.address().port;server.close(error=>error?reject(error):resolve(chosen));});
  });
}
function assertRuntimeStopped(runtime){
  // Query process identity, never terminate an existing user's session.
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "@(Get-CimInstance Win32_Process -Filter \"Name = 'MMOS.exe'\" | Select-Object -ExpandProperty ExecutablePath) | ConvertTo-Json -Compress"],{encoding:'utf8',windowsHide:true}).trim();
  const paths=raw?JSON.parse(raw):[];
  if([paths].flat().some(p=>typeof p==='string'&&path.resolve(p).toLowerCase()===path.join(runtime,'MMOS.exe').toLowerCase()))
    throw Error('This test copy is already running. Close both MMOS test windows before launching again.');
}
async function launch(c){
  const lock=path.join(packageRoot,'.local-test-launch.lock');
  let handle;
  try{handle=fs.openSync(lock,'wx');}catch(error){if(error.code==='EEXIST')throw Error('Another launcher is preparing the game. If it crashed, remove .local-test-launch.lock and retry.');throw error;}
  try{
    assertRuntimeStopped(c.runtime);
    const port=await availablePort(c.port);
    console.log('Preparing isolated game copy...');prepare(c.game,c.runtime);
    const runName=new Date().toISOString().replace(/[:.]/g,'-')+'-'+require('node:crypto').randomBytes(3).toString('hex');
    const runRoot=path.join(packageRoot,'profiles','local-tests',runName);
    fs.mkdirSync(runRoot,{recursive:true});
    // Saves are shared between both windows and survive test restarts. Settings,
    // localStorage and the generated world stay isolated per profile.
    const sharedSaves=path.join(packageRoot,'profiles','local-test-saves');
    fs.mkdirSync(sharedSaves,{recursive:true});
    const report={startedAt:new Date().toISOString(),runtime:c.runtime,runRoot,sharedSaves,port,seed:c.seed,processes:[]};
    const children=[];
    try{
      for(const [index,mode] of ['host','join'].entries()){
        const profile=path.join(runRoot,mode);
        fs.mkdirSync(profile,{recursive:true});
        const savesLink=path.join(profile,'saves');
        try{ if(!fs.existsSync(savesLink))fs.symlinkSync(sharedSaves,savesLink,'junction'); }
        catch(error){ console.warn('Shared saves unavailable for '+mode+': '+error.message); }
        const config=parseLocalTest(JSON.stringify({mode,port,token:c.password,seed:c.seed}));
        const args=['--disable-background-timer-throttling','--disable-renderer-backgrounding'];
        const debugPort=c[index===0?'host-cdp':'client-cdp'];
        if(debugPort)args.push('--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debugPort);
        const child=spawn(path.join(c.runtime,'MMOS.exe'),args,{cwd:c.runtime,detached:true,stdio:'ignore',windowsHide:false,
          env:{...process.env,SteamAppId:'4873130',SteamGameId:'4873130',MMOS_COOP_PROFILE:profile,MMOS_COOP_LOCAL_TEST:JSON.stringify(config)}});
        await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
        children.push(child);report.processes.push({mode,pid:child.pid,profile});child.unref();
      }
    }catch(error){for(const child of children)child.kill();throw error;}
    fs.writeFileSync(path.join(packageRoot,'local-test-last.json'),JSON.stringify(report,null,2));
    console.log('Two test windows started. HOST is on the left; PARTNER is on the right.');
    console.log('Wait for Connected / Podklyuchen in both badges. Worlds start paused.');
    console.log('Press Space in either game to run. Close BOTH windows before restarting.');
    console.log('Local password: '+c.password+'; port: '+port);
    return report;
  }finally{fs.closeSync(handle);fs.unlinkSync(lock);}
}
if(require.main===module)launch(options(process.argv.slice(2))).catch(error=>{console.error('Local test failed: '+error.message);process.exitCode=1;});
module.exports={options,availablePort,assertRuntimeStopped,launch};
