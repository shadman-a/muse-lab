import assert from 'node:assert/strict';
import {decodeEEG, encodeCommand, packetGap, MuseConnection, uuid, SERVICE} from './web/muse.js';
const raw=[0,4095,2048,2049,2047,1,2,3,4094,4093,0,2048];
const bytes=new Uint8Array(20);bytes[0]=0x12;bytes[1]=0x34;
for(let j=0,k=2;j<raw.length;j+=2,k+=3){bytes[k]=raw[j]>>4;bytes[k+1]=(raw[j]&15)<<4|raw[j+1]>>8;bytes[k+2]=raw[j+1]&255;}
const packet=decodeEEG(new DataView(bytes.buffer));
assert.equal(packet.index,0x1234);assert.deepEqual(packet.samples,raw.map(n=>(n-2048)*0.48828125));
assert.deepEqual([...encodeCommand('p21')],[4,112,50,49,10]);
assert.deepEqual(packetGap(65535,0),{lost:0,duplicate:false});
assert.equal(packetGap(5,7).lost,1);assert.equal(packetGap(5,5).duplicate,true);
assert.throws(()=>decodeEEG(new DataView(new ArrayBuffer(19))));
const writes=[],listeners={},states=[],seen=[];
const chars=new Map();
const service={getCharacteristic:async id=>{
 let c={properties:{write:true,notify:true},startNotifications:async()=>{},writeValueWithResponse:async v=>writes.push(new TextDecoder().decode(v.slice(1,-1))),addEventListener:(_,fn)=>listeners[id]=fn,removeEventListener:()=>{}};
 chars.set(id,c);return c;
}};
const gatt={connected:true,connect:async()=>gatt,getPrimaryService:async id=>{assert.equal(id,SERVICE);return service;},disconnect:()=>gatt.connected=false};
Object.defineProperty(globalThis,'navigator',{value:{bluetooth:{requestDevice:async()=>({name:'Muse-test',gatt,addEventListener(){},removeEventListener(){}})}},configurable:true});
const muse=new MuseConnection({packet:(i,p)=>seen.push([i,p]),state:s=>states.push(s)});
await muse.connect();
assert.deepEqual(writes,['h','s','p21','d']);
listeners[uuid(3)]({target:{value:new DataView(bytes.buffer)}});
assert.deepEqual(seen,[[0,packet]]);
await muse.disconnect();assert.equal(writes.at(-1),'h');assert.equal(gatt.connected,false);
console.log('EEG packet decoding, sequence rollover, command framing, and fake GATT connection passed.');
