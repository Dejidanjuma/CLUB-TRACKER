'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync,backup}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createNativeMonitor}=require('./native-monitor');
const {WALLET}=require('./native-classify');
const hash=n=>'0x'+BigInt(n).toString(16).padStart(64,'0');
const A='0x'+'1'.repeat(40),TX=hash(999);
function fixture(){
 let fork=false,calls=[],sent=[],warnings=[];
 const blockHash=n=>hash(n+(fork&&n>=11?100:0));
 const provider={send:async(method,params)=>{
   calls.push(method);
   if(method==='eth_chainId')return '0xcb2e';
   if(method==='eth_getBlockByNumber'){
     let n=Number(BigInt(params[0]));
     return {hash:blockHash(n),parentHash:blockHash(n-1),transactions:params[1]&&n===11?
       [{hash:TX,from:A,to:WALLET,value:'0xde0b6b3a7640000'}]:[]};
   }
   if(method==='eth_getTransactionReceipt')return {status:'0x1',transactionHash:TX,blockHash:blockHash(11),logs:[]};
   if(method==='eth_getBalance')return '0x1';
   if(method==='debug_traceTransaction')throw Object.assign(Error('denied'),{code:-32053});
   throw Error(method);
 }};
 return {provider,calls,sent,warnings,setFork:()=>{fork=true;},
   send:async m=>{sent.push(m);return 'sent';},warn:m=>warnings.push(m)};
}
test('disabled monitor performs no IO or schema changes',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture();
 await createNativeMonitor({...f,db}).tick(14);
 assert.equal(f.calls.length,0);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,0);db.close();
});
test('SQLite restart resumes cursor and prevents duplicate delivery',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'club-native-')),file=path.join(dir,'state.sqlite');
 let db=new DatabaseSync(file);const f=fixture();
 let m=createNativeMonitor({...f,db,enabled:true});
 await m.tick(13);assert.equal(f.sent.length,0);
 await m.tick(14);assert.equal(f.sent.length,1);assert.match(f.sent[0],/ETN DEPOSIT DETECTED/);
 db.close();db=new DatabaseSync(file);
 m=createNativeMonitor({...f,db,enabled:true});await m.tick(14);assert.equal(f.sent.length,1);
 db.close();fs.rmSync(dir,{recursive:true});
});
test('reorg rewinds and suppresses duplicate re-mined event',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),m=createNativeMonitor({...f,db,enabled:true});
 await m.tick(13);await m.tick(14);f.setFork();await m.tick(14);await m.tick(14);
 assert.equal(f.sent.length,1);
 assert.equal(db.prepare('SELECT orphaned FROM club_native_alerts').get().orphaned,1);db.close();
});
test('failed durable claim never sends or advances',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),m=createNativeMonitor({...f,db,enabled:true});
 await m.tick(13);
 db.exec("CREATE TRIGGER reject_claim BEFORE INSERT ON club_native_alerts BEGIN SELECT RAISE(ABORT,'fail'); END");
 await assert.rejects(m.tick(14));
 assert.equal(f.sent.length,0);assert.equal(db.prepare('SELECT next_block FROM club_native_cursor').get().next_block,11);db.close();
});
test('ambiguous send is not retried',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture();let attempts=0;
 const m=createNativeMonitor({...f,db,enabled:true,send:async()=>{attempts++;throw Error('timeout');}});
 await m.tick(13);await m.tick(14);await m.tick(14);
 assert.equal(attempts,1);assert.equal(db.prepare('SELECT status FROM club_native_alerts').get().status,'uncertain');db.close();
});
test('wrong chain fails before creating tables',async()=>{
 const db=new DatabaseSync(':memory:');
 await assert.rejects(createNativeMonitor({db,enabled:true,provider:{send:async()=> '0x1'}}).tick(14),/chain/);
 assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n,0);db.close();
});
test('online SQLite backup restores a consistent cursor and claim',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'club-backup-'));
 const db=new DatabaseSync(path.join(dir,'live.sqlite')),f=fixture(),m=createNativeMonitor({...f,db,enabled:true});
 db.exec('PRAGMA journal_mode=WAL');await m.tick(13);await m.tick(14);
 const dest=path.join(dir,'backup.sqlite');await backup(db,dest);
 const restored=new DatabaseSync(dest,{readOnly:true});
 assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.equal(restored.prepare('SELECT next_block FROM club_native_cursor').get().next_block,12);
 assert.equal(restored.prepare('SELECT count(*) n FROM club_native_alerts').get().n,1);
 restored.close();db.close();fs.rmSync(dir,{recursive:true});
});
test('direct outgoing transfers have a distinct heading',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),send=f.provider.send;
 f.provider.send=async (method,args)=>{
  const result=await send(method,args);
  if(method==='eth_getBlockByNumber'&&args[1]&&result.transactions.length)
    result.transactions[0]={hash:TX,from:WALLET,to:A,value:'0x1'};
  return result;
 };
 const m=createNativeMonitor({...f,db,enabled:true});await m.tick(13);await m.tick(14);
 assert.match(f.sent[0],/ETN OUTGOING TRANSFER/);db.close();
});
test('threshold suppresses amounts below configured minimum',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),m=createNativeMonitor({...f,db,enabled:true,minimumWei:10n**19n});
 await m.tick(13);await m.tick(14);assert.equal(f.sent.length,0);
 assert.equal(db.prepare('SELECT next_block FROM club_native_cursor').get().next_block,12);db.close();
});
test('checkpoint write failure cannot duplicate a sent alert',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),m=createNativeMonitor({...f,db,enabled:true});
 await m.tick(13);
 db.exec("CREATE TRIGGER fail_cursor BEFORE UPDATE ON club_native_cursor BEGIN SELECT RAISE(ABORT,'fail'); END");
 await assert.rejects(m.tick(14));assert.equal(f.sent.length,1);
 db.exec('DROP TRIGGER fail_cursor');await m.tick(14);assert.equal(f.sent.length,1);db.close();
});
test('RPC 429 retries without advancing cursor prematurely',async()=>{
 const db=new DatabaseSync(':memory:'),f=fixture(),send=f.provider.send;let attempts=0;
 f.provider.send=async (method,args)=>{
  if(method==='eth_chainId'&&attempts++===0)throw Object.assign(Error('rate limit'),{status:429,info:{retryAfter:0}});
  return send(method,args);
 };
 await createNativeMonitor({...f,db,enabled:true}).tick(13);assert.equal(attempts,2);db.close();
});
