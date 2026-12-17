'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const net=require('node:net');
const {once}=require('node:events');
const {Transport,MAX_FRAME}=require('../src/transport.cjs');
const opts={token:'0123456789abcdef0123456789abcdef',build:'27321324'};
test('four-character password connects; shorter passwords and wrong password are refused',async t=>{
 const host=new Transport(),client=new Transport();t.after(()=>Promise.all([client.close(),host.close()]));
 await assert.rejects(host.host({...opts,token:'123',port:0}),/at least 4/);
 const addr=await host.host({...opts,token:'1234',port:0});
 await assert.rejects(client.join({...opts,token:'1235',host:'127.0.0.1',port:addr.port}),/отклонил пароль/);
 await client.close();
 await client.join({...opts,token:'1234',host:'127.0.0.1',port:addr.port});
 const result=once(client,'message');host.send({type:'status',ok:true});assert.equal((await result)[0].ok,true);
});
async function pair(t) {
 const host=new Transport(),client=new Transport();t.after(()=>{client.close();host.close();});
 const addr=await host.host({...opts,port:0});
 await client.join({...opts,host:'127.0.0.1',port:addr.port});return {host,client,addr};
}
test('real TCP handshake, commands deduplicated and state delivered',async t=> {
 const {host,client}=await pair(t);const got=[];host.on('message',m=>got.push(m));
 const result=once(client,'message');
 host.on('message',m=>{if(m.type==='requestSnapshot')host.send({type:'snapshot',world:{spawners:3,quest:'ready'}});});
 client.send({type:'command',action:'placeSpawner'});
 client.send({type:'command',id:1,action:'placeSpawner'});
 client.send({type:'requestSnapshot'});
 assert.deepEqual((await result)[0].world,{spawners:3,quest:'ready'});
 assert.equal(got.filter(m=>m.type==='command').length,1);
 assert.equal(got[0].id,1);
 assert.throws(()=>client.send({type:'state'}),/Forbidden/);
 assert.throws(()=>client.send({type:'command',id:99}),/Invalid/);
});
test('bad token and mismatched build cannot join',async t=> {
 const host=new Transport();t.after(()=>host.close());const addr=await host.host({...opts,port:0});
 for(const [change,reason] of [[{token:'wrong-token-0123456789'},/отклонил пароль/],[{build:'different'},/Версии мода/]]) {
  const client=new Transport();t.after(()=>client.close());
  await assert.rejects(client.join({...opts,...change,host:'127.0.0.1',port:addr.port}),reason);
 }
});
test('a TCP probe does not take the partner slot and a second partner gets a busy response',async t=>{
 const host=new Transport(),client=new Transport(),second=new Transport();
 t.after(()=>Promise.all([client.close(),second.close(),host.close()]));
 const addr=await host.host({...opts,host:'0.0.0.0',port:0});
 const target={...opts,host:'127.0.0.1',port:addr.port};
 const probe=net.createConnection(target.port,target.host);
 t.after(()=>probe.destroy());
 await once(probe,'connect');
 await client.join(target);
 await assert.rejects(second.join(target),/уже подключён партнёр/);
 const response=once(client,'message');
 host.send({type:'status',ok:true});
 assert.equal((await response)[0].ok,true);
});
test('a refused TCP connection keeps its system error code',async t=>{
 const host=new Transport(),client=new Transport();
 t.after(()=>client.close());
 const addr=await host.host({...opts,port:0});
 await host.close();
 await assert.rejects(client.join({...opts,host:'127.0.0.1',port:addr.port}),{code:'ECONNREFUSED'});
});
test('oversized frame and malformed JSON disconnect without dispatch',async t=> {
 const host=new Transport();t.after(()=>host.close());const addr=await host.host({...opts,port:0});let messages=0;host.on('message',()=>messages++);
 const oversized=Buffer.alloc(4);oversized.writeUInt32BE(MAX_FRAME+1);
 const invalid=Buffer.from([0,0,0,1,123]);
 for(const frame of [oversized,invalid]) {
  const socket=net.createConnection(addr.port,'127.0.0.1');socket.on('error',()=>{});t.after(()=>socket.destroy());
  await once(socket,'connect');const closed=once(socket,'close');socket.write(frame);await closed;
 }
 assert.equal(messages,0);
});
test('disconnect emits and reconnect resets command stream',async t=> {
 const {host,client,addr}=await pair(t);const closed=new Promise(resolve=>host.once('disconnect',resolve));client.close();await closed;
 const second=new Transport();t.after(()=>second.close());await second.join({...opts,host:'127.0.0.1',port:addr.port});
 const msg=once(host,'message');second.send({type:'command',action:'setSpeed',args:[1]});assert.equal((await msg)[0].id,1);
});
test('fragmented frames authenticate; client state injection is refused',async t=> {
 const host=new Transport();t.after(()=>host.close());const addr=await host.host({...opts,port:0});
 const socket=net.createConnection(addr.port,'127.0.0.1');t.after(()=>socket.destroy());socket.on('error',()=>{});socket.on('data',()=>{});await once(socket,'connect');
 const frame=m=>{const b=Buffer.from(JSON.stringify(m)),h=Buffer.alloc(4);h.writeUInt32BE(b.length);return Buffer.concat([h,b]);};
 const hello=frame({type:'hello',protocol:1,...opts});const ready=once(host,'peer');
 socket.write(hello.subarray(0,2));socket.write(hello.subarray(2,9));socket.write(hello.subarray(9));await ready;
 const closed=new Promise(resolve=>socket.once('close',resolve));socket.write(frame({type:'state',world:{}}));await closed;
});
test('backpressure fails closed instead of retaining unbounded writes',async t=> {
 const {host,client}=await pair(t);
 const p=[...host.peers.values()][0];
 // Deterministically emulate a socket already retaining the maximum queued bytes.
 Object.defineProperty(p.socket,'writableLength',{get:()=>MAX_FRAME+4,configurable:true});
 const disconnected=new Promise(resolve=>client.once('disconnect',resolve));
 let error;host.on('error',e=>error=e);
 assert.equal(host.send({type:'state',data:'pending'}),0);await disconnected;
 assert.match(error.message,/Backpressure/);
});
test('experiment sends steps from host and hashes from client',async t=> {
 const {host,client}=await pair(t);
 const step={type:'step',seq:1,commands:[{name:'setSpeed',args:[1]}],dt:0.1};
 const hash={type:'hash',seq:1,hash:'example'};
 const gotStep=once(client,'message');
 assert.equal(host.send(step),1);
 assert.deepEqual((await gotStep)[0],step);
 const gotHash=once(host,'message');
 assert.equal(client.send(hash),1);
 assert.deepEqual((await gotHash)[0],hash);
 assert.throws(()=>client.send(step),/Forbidden/);
 assert.throws(()=>host.send(hash),/Forbidden/);
});
test('close finishes socket teardown and permits another session on the same port',async t=> {
 const {host,client,addr}=await pair(t);
 await Promise.all([host.close(),client.close()]);
 await host.host({...opts,port:addr.port});
 await client.join({...opts,host:'127.0.0.1',port:addr.port});
 const request=once(host,'message');
 assert.equal(client.send({type:'requestSnapshot'}),1);
 assert.deepEqual((await request)[0],{type:'requestSnapshot'});
});
