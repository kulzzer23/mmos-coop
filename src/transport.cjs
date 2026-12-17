'use strict';
/** TCP transport (not encryption). Use only trusted LAN/VPN networks.
 * await t.host/join({host,port,token,build}); host returns listening address.
 * send(message, optionalPeerId) returns number of recipients; close() tears down.
 * Events: peer(id), message(message,id), disconnect(id), error(Error).
 * Client messages: command {id: positive sequential integer,...}, cursor, requestSnapshot, hash.
 * Host messages: state, snapshot, cursor, result, status, step. Host validates game commands.
 * step/hash are transport envelopes for a determinism experiment, not a synchronization guarantee.
 * Command IDs start at 1 for each connection; reconnect must request a fresh snapshot.
 */
const net = require('node:net');
const crypto = require('node:crypto');
const {EventEmitter} = require('node:events');
const MAX_FRAME = 64 * 1024 * 1024;
const MAX_PENDING = MAX_FRAME + 4;
const MAX_HANDSHAKE_FRAME = 4096;
const MAX_PENDING_PEERS = 4;
const REJECTION = new Map([
  ['protocol', 'Несовместимый сетевой протокол. Установите одинаковую версию мода.'],
  ['build', 'Версии мода или игры различаются. Установите одинаковую сборку на обоих ПК.'],
  ['password', 'Хост отклонил пароль. Проверьте пароль сессии.'],
  ['busy', 'У хоста уже подключён партнёр. Освободите место и повторите Join.']
]);
const CLIENT_TYPES = new Set(['command','cursor','requestSnapshot','hash']);
const HOST_TYPES = new Set(['state','snapshot','cursor','result','status','step']);
class Transport extends EventEmitter {
  constructor() { super(); this.peers = new Map(); this.nextPeer = 1; this.on('error',()=>{}); }
  configure(options, mode) {
    if (this.mode || this.closing) throw new Error('Transport already started or closing');
    if (typeof options.token !== 'string' || options.token.length < 4) throw new Error('Token needs at least 4 characters');
    if (typeof options.build !== 'string' || !options.build.length) throw new Error('Build is required');
    this.options = options; this.mode = mode;
  }
  async host(options) {
    this.configure(options,'host');
    this.server = net.createServer(socket => {
      if (this.peers.size >= MAX_PENDING_PEERS + 1) { socket.destroy(); return; }
      this.attach(socket);
    });
    this.server.on('error',e=>this.emit('error',e));
    await new Promise((resolve,reject)=> {
      this.server.once('error',reject);
      this.server.listen(options.port ?? 0, options.host ?? '127.0.0.1',()=>{this.server.removeListener('error',reject);resolve();});
    });
    return this.server.address();
  }
  async join(options) {
    this.configure(options,'client');
    await new Promise((resolve,reject)=> {
      const socket=net.createConnection({host:options.host,port:options.port});
      const p=this.attach(socket);
      p.resolve=resolve; p.reject=reject;
      socket.once('connect',()=>this.write(p,{type:'hello',protocol:1,build:options.build,token:options.token}));
    });
  }
  attach(socket) {
    const p={id:String(this.nextPeer++),socket,ready:false,header:Buffer.alloc(4),headerUsed:0,body:null,used:0,lastCommand:0,nextCommand:1};
    this.peers.set(p.id,p);
    socket.setNoDelay(true);
    p.timer=setTimeout(()=>this.fail(p,this.mode==='client'&&socket.connecting
      ? 'Истекло время подключения TCP. Проверьте IP, порт, Radmin VPN и брандмауэр хоста.'
      : 'TCP подключился, но хост не завершил handshake. Проверьте мод и порт хоста.'),10000);
    p.timer.unref();
    socket.on('error',e=>{
      if(p.ready) this.emit('error',e);
      else if(p.reject) this.rejectPending(p,e);
      else this.emit('handshake-failed',{address:socket.remoteAddress,reason:e.code||e.message});
    });
    socket.on('close',()=>{
      clearTimeout(p.timer);
      this.peers.delete(p.id);
      if(p.reject) this.rejectPending(p,new Error('TCP подключился, но соединение закрылось до handshake. Проверьте порт и версию мода у хоста.'));
      if(p.ready) this.emit('disconnect',p.id);
    });
    socket.on('data',data=> {
      try {
        let pos=0;
        while(pos<data.length && !socket.destroyed && !p.refused) {
          if(!p.body) {
            const n=Math.min(4-p.headerUsed,data.length-pos);data.copy(p.header,p.headerUsed,pos,pos+n);pos+=n;p.headerUsed+=n;
            if(p.headerUsed<4) continue;
            const size=p.header.readUInt32BE(0);
            if(size===0 || size>(p.ready?MAX_FRAME:MAX_HANDSHAKE_FRAME)) throw new Error('Invalid frame size');
            p.body=Buffer.allocUnsafe(size);p.used=0;
          }
          const n=Math.min(p.body.length-p.used,data.length-pos);data.copy(p.body,p.used,pos,pos+n);pos+=n;p.used+=n;
          if(p.used===p.body.length) {
            const message=JSON.parse(p.body.toString('utf8'));p.body=null;p.headerUsed=0;this.receive(p,message);
          }
        }
      } catch(e) {this.fail(p,e.message);}
    });
    return p;
  }
  rejectPending(p,error) {
    p.reject(error);
    p.reject=null;
  }
  fail(p,reason) {
    const error=new Error(reason);
    if(p.ready) this.emit('error',error);
    else if(p.reject) this.rejectPending(p,error);
    else this.emit('handshake-failed',{address:p.socket.remoteAddress,reason});
    p.socket.destroy();
  }
  refuse(p,code) {
    this.emit('handshake-failed',{address:p.socket.remoteAddress,reason:code});
    this.write(p,{type:'reject',code});
    p.refused=true;
    p.socket.destroySoon();
  }
  receive(p,m) {
    if(!m || typeof m!=='object' || Array.isArray(m)) throw new Error('Invalid message');
    if(!p.ready) {
      if(this.mode==='host') {
        if(m.type!=='hello'||m.protocol!==1) return this.refuse(p,'protocol');
        if(m.build!==this.options.build) return this.refuse(p,'build');
        const token=typeof m.token==='string'?m.token:'';
        const equal=crypto.timingSafeEqual(crypto.createHash('sha256').update(token).digest(),crypto.createHash('sha256').update(this.options.token).digest());
        if(!equal) return this.refuse(p,'password');
        if([...this.peers.values()].some(peer=>peer.ready&&!peer.socket.destroyed)) return this.refuse(p,'busy');
        this.write(p,{type:'welcome',protocol:1,build:this.options.build});
      } else {
        if(m.type==='reject' && REJECTION.has(m.code)) throw new Error(REJECTION.get(m.code));
        if(m.type!=='welcome'||m.protocol!==1||m.build!==this.options.build) throw new Error(REJECTION.get('protocol'));
      }
      p.ready=true;clearTimeout(p.timer);if(p.resolve)p.resolve();p.reject=null;this.emit('peer',p.id);return;
    }
    const allowed=this.mode==='host'?CLIENT_TYPES:HOST_TYPES;
    if(!allowed.has(m.type)) throw new Error('Forbidden message type');
    if(m.type==='command') {
      if(!Number.isSafeInteger(m.id)||m.id<1) throw new Error('Invalid command ID');
      if(m.id<=p.lastCommand) return;
      if(m.id!==p.lastCommand+1) throw new Error('Command sequence gap');
      p.lastCommand=m.id;
    }
    this.emit('message',m,p.id);
  }
  write(p,m) {
    const body=Buffer.from(JSON.stringify(m));
    if(body.length>MAX_FRAME) throw new Error('Frame too large');
    if(p.socket.destroyed) return false;
    if(p.socket.writableLength+body.length+4>MAX_PENDING) {this.fail(p,'Backpressure limit exceeded');return false;}
    const packet=Buffer.allocUnsafe(body.length+4);packet.writeUInt32BE(body.length);body.copy(packet,4);p.socket.write(packet);return true;
  }
  send(message,peerId) {
    const allowed=this.mode==='host'?HOST_TYPES:CLIENT_TYPES;
    if(!message||!allowed.has(message.type)) throw new Error('Forbidden message type');
    let count=0;
    for(const p of this.peers.values()) if(p.ready && (peerId===undefined||p.id===peerId)) {
      let m=message;
      if(this.mode==='client' && m.type==='command') {
        m={...m,id:m.id??p.nextCommand};
        if(!Number.isSafeInteger(m.id)||m.id<1||m.id>p.nextCommand) throw new Error('Invalid outgoing command ID');
        if(m.id===p.nextCommand)p.nextCommand++;
      }
      if(this.write(p,m))count++;
    }
    return count;
  }
  close() {
    if(this.closing)return this.closing;
    const sockets=[...this.peers.values()];
    const waits=sockets.map(p=>new Promise(resolve=>{if(p.socket.closed)return resolve();p.socket.once('close',resolve);p.socket.destroy();}));
    const server=this.server;
    if(server)waits.push(new Promise(resolve=>server.close(()=>resolve())));
    this.closing=Promise.all(waits).then(()=>{this.peers.clear();this.server=null;this.mode=null;this.options=null;this.closing=null;});
    return this.closing;
  }
}
module.exports={Transport,MAX_FRAME};
