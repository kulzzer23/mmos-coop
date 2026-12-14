'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseLocalTest}=require('../src/local-test-config.cjs');
const {options,availablePort}=require('../tools/launch-local.cjs');
test('local launcher uses loopback, accepts short password and rejects invalid settings',()=>{
 assert.equal(parseLocalTest(undefined),null);
 assert.equal(options([]).password,'1234');
 const c=parseLocalTest(JSON.stringify({mode:'join',port:47000,token:'abcd',seed:42,host:'0.0.0.0',worldSize:1000}));
 assert.equal(c.host,'127.0.0.1');assert.equal(c.worldSize,100);
 for(const args of [['--password','123'],['--port','NaN'],['--seed','-1'],['--host-cdp','19372','--client-cdp','19372'],['--unknown','x']])assert.throws(()=>options(args));
});
test('launcher chooses an available loopback port and detects an occupied one',async()=>{
 const net=require('node:net'),server=net.createServer();
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await assert.rejects(availablePort(server.address().port),{code:'EADDRINUSE'});assert((await availablePort(0))>0);}
 finally{await new Promise(resolve=>server.close(resolve));}
});
