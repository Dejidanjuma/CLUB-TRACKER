'use strict';
const {NativeStore}=require('./native-store');
const {WALLET,hash,quantity,classify,formatUnits}=require('./native-classify');
function createNativeMonitor({provider,db,send,enabled=false,minimumWei=0n,warn=()=>{}}){
 const key='52014:'+WALLET;
 let running=false,store=null,minimum=null,batch=16;
 const tag=n=>'0x'+n.toString(16);
 async function rpc(method,params){
  for(let attempt=0;;attempt++){
   try{return await provider.send(method,params);}
   catch(e){
    const status=String(e?.info?.responseStatus||e?.status||e?.statusCode||'');
    if(attempt>=4||!(/429|\b5\d\d\b/.test(status)))throw e;
    const h=e?.info?.retryAfter??e?.response?.headers?.get?.('retry-after')??e?.info?.headers?.['retry-after'];
    const s=Number(h),delay=h==null?0:Number.isFinite(s)?Math.max(0,s*1000):Math.max(0,Date.parse(h)-Date.now())||0;
    await new Promise(r=>setTimeout(r,Math.max(delay,Math.min(30000,500*2**attempt)*(0.5+Math.random()))));
   }
  }
 }
 async function tick(head){
  if(!enabled||running)return;
  running=true;
  try{
   if(!Number.isSafeInteger(head)||head<4)return;
   if(minimum===null){
    const parsed=BigInt(minimumWei);
    if(parsed<0n||quantity(await rpc('eth_chainId',[]))!==52014n)throw Error('Invalid configuration or chain');
    minimum=parsed;
   }
   if(!store)store=new NativeStore(db);
   const safe=head-3;
   const cursor=store.cursor(key);
   if(!cursor){
    const b=await rpc('eth_getBlockByNumber',[tag(safe),false]);
    if(!hash(b?.hash))throw Error('Invalid baseline');
    store.checkpoint(key,safe,hash(b.hash));return;
   }
   const next=Number(cursor.next_block);
   if(!Number.isSafeInteger(next)||next<2)throw Error('Invalid cursor');
   const previous=await rpc('eth_getBlockByNumber',[tag(next-1),false]);
   if(hash(previous?.hash)!==cursor.previous_hash){
    let recovered=false;
    for(let n=next-2;n>=Math.max(1,next-129);n--){
     const saved=store.history(key,n);if(!saved)break;
     const canonical=await rpc('eth_getBlockByNumber',[tag(n),false]);
     if(hash(canonical?.hash)===saved){
      store.rewind(key,n,saved);recovered=true;warn('Native cursor rewound; review orphaned alerts');break;
     }
    }
    if(!recovered)throw Error('Native reorg exceeds retained history');
    return;
   }
   let parent=cursor.previous_hash;
   for(let n=next;n<=Math.min(safe,next+batch-1);n++){
    const b=await rpc('eth_getBlockByNumber',[tag(n),true]);
    if(!hash(b?.hash)||hash(b.parentHash)!==parent||!Array.isArray(b.transactions))throw Error('Invalid block');
    let balance;
    for(const tx of b.transactions){
     if(tx.from?.toLowerCase()!==WALLET&&tx.to?.toLowerCase()!==WALLET)continue;
     const r=await rpc('eth_getTransactionReceipt',[tx.hash]);
     if(!r||hash(r.blockHash)!==hash(b.hash))throw Error('Invalid receipt');
     for(const event of classify(tx,r)){
      if(BigInt(event.amount)<minimum)continue;
      const canonical=await rpc('eth_getBlockByNumber',[tag(n),false]);
      if(hash(canonical?.hash)!==hash(b.hash))throw Error('Block changed');
      if(balance===undefined)balance=quantity(await rpc('eth_getBalance',[WALLET,'latest']));
      const id='52014:'+hash(tx.hash)+':top';
      if(!store.claim(id,n,hash(b.hash),event))continue;
      const title=event.kind==='deposit'?'🚨 ETN DEPOSIT DETECTED':'📤 ETN OUTGOING TRANSFER';
      const message=['*'+title+'*','','*Asset:* ETN','*Amount:* '+formatUnits(event.amount)+' ETN',
       '*Network:* Electroneum Smart Chain','*From:* `'+event.from+'`','*To:* `'+event.to+'`',
       '*Wallet Balance:* '+formatUnits(balance)+' ETN','*Block:* '+n,
       '*Transaction:* [View on Electroneum Explorer](https://blockexplorer.electroneum.com/tx/'+hash(tx.hash)+')',
       '','_Detected by Wallet Intelligence Monitor_'].join('\n');
      let status='uncertain';
      try{if(await send(message)==='sent')status='sent';}catch{}
      store.status(id,status);
     }
    }
    parent=hash(b.hash);store.checkpoint(key,n,parent);
   }
   batch=Math.min(16,batch+1);
  }catch(e){batch=Math.max(1,Math.floor(batch/2));throw e;}
  finally{running=false;}
 }
 return {tick};
}
module.exports={createNativeMonitor};
