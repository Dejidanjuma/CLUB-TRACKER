'use strict';
const WALLET='0x210d9a9b9173e0691ac89d32b4eb9600464fedeb';
const addr=x=>typeof x==='string'&&/^0x[0-9a-f]{40}$/i.test(x)?x.toLowerCase():null;
const hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x)?x.toLowerCase():null;
function quantity(x){if(typeof x!=='string'||!/^0x[0-9a-f]+$/i.test(x))throw Error('Invalid RPC quantity');return BigInt(x);}
function classify(tx,r){
 if(!r || quantity(r.status)!==1n || !hash(tx.hash) || hash(r.transactionHash)!==hash(tx.hash))return [];
 const from=addr(tx.from),to=addr(tx.to);
 if(!from||!to||from===to||from!==WALLET&&to!==WALLET)return [];
 const amount=quantity(tx.value);
 return amount>0n?[{kind:to===WALLET?'deposit':'outgoing',from,to,amount:amount.toString(),id:'top'}]:[];
}
function formatUnits(n){
 n=BigInt(n);if(n<0n)throw Error('Invalid amount');
 const s=n.toString().padStart(19,'0');
 return s.slice(0,-18)+'.'+(s.slice(-18).replace(/0+$/,'')||'0');
}
module.exports={WALLET,hash,quantity,classify,formatUnits};
