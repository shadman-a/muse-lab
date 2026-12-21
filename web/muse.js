// Muse 2 classic BLE profile. Protocol references: muse-lsl and muse-js.
// Packet layouts are implemented independently, without third-party runtime code.
export const SERVICE = '0000fe8d-0000-1000-8000-00805f9b34fb';

// iOS Web Bluetooth bridges may reject numeric UUIDs and mixed filter shapes.
export function pickerOptions(scanAll=false) {
  return scanAll ? {acceptAllDevices:true,optionalServices:[SERVICE]}
    : {acceptAllDevices:false,filters:[{services:[SERVICE]}],optionalServices:[SERVICE]};
}
export const CHANNELS = ['TP9','AF7','AF8','TP10'];
export const HZ = 256;
export const uuid = n => '273e' + n.toString(16).padStart(4,'0') + '-4c4d-454d-96be-f03bac821358';

export function decodeEEG(value) {
  if (!(value instanceof DataView) || value.byteLength !== 20)
    throw new Error('Unexpected EEG packet length');
  const index = value.getUint16(0, false);
  const samples=[];
  for(let i=2;i<20;i+=3) {
    const a=value.getUint8(i), b=value.getUint8(i+1), c=value.getUint8(i+2);
    samples.push(((a<<4 | b>>4)-2048)*0.48828125, (((b&15)<<8 | c)-2048)*0.48828125);
  }
  return {index,samples};
}

export function encodeCommand(command) {
  const bytes=new TextEncoder().encode(command);
  return Uint8Array.from([bytes.length+1,...bytes,10]);
}

export class MuseConnection {
  constructor({packet, state}) {
    this.packet=packet; this.state=state; this.device=null; this.control=null;
    this.channels=[]; this.closed=false;
    this.onDisconnect=()=>{if(!this.closed){this.closed=true;this.state('disconnected','Muse disconnected. Reconnect when ready.');}};
  }
  async connect(scanAll=false) {
    if(!navigator.bluetooth) throw new Error('Web Bluetooth is unavailable. Open this site in desktop Chrome.');
    this.state('selecting','Pick your Muse headset in the Bluetooth chooser.');
    this.stage='Selecting device';
    this.device=await navigator.bluetooth.requestDevice(pickerOptions(scanAll));
    if(this.closed) return;
    this.device.addEventListener('gattserverdisconnected',this.onDisconnect);
    this.state('connecting','Connecting to '+(this.device.name||'Muse')+'…');
    this.stage='Connecting to GATT';
    if(scanAll && this.device.name && !/^muse/i.test(this.device.name)) throw new Error('Select your Muse headset, not another Bluetooth device.');
    const server=await this.device.gatt.connect();
    if(this.closed){server.disconnect();return;}
    this.stage='Finding Muse service';
    const service=await server.getPrimaryService(SERVICE);
    this.stage='Opening control characteristic';
    this.control=await service.getCharacteristic(uuid(1));
    if(this.control.properties?.notify || this.control.properties?.indicate)
      await this.control.startNotifications();
    for(let i=0;i<4;i++){
      this.stage='Subscribing to '+CHANNELS[i];
      const characteristic=await service.getCharacteristic(uuid(i+3));
      if(this.closed) return;
      const listener=e=>{
        try {
          if(!this.closed) this.packet(i,decodeEEG(e.target.value));
        } catch(err){ this.state('error',err.message); }
      };
      characteristic.addEventListener('characteristicvaluechanged',listener);
      this.channels.push({characteristic,listener});
      await characteristic.startNotifications();
    }
    for(const command of ['h','s','p21','d']){
      if(this.closed) return;
      this.stage='Starting stream ('+command+')';
      await this.command(command);
    }
  }
  async command(command) {
    if(!this.control) return;
    const bytes=encodeCommand(command), c=this.control;
    if(c.properties?.write && c.writeValueWithResponse) await c.writeValueWithResponse(bytes);
    else if(c.properties?.writeWithoutResponse && c.writeValueWithoutResponse) await c.writeValueWithoutResponse(bytes);
    else await c.writeValue(bytes);
  }
  async disconnect(){
    this.closed=true;
    try {if(this.device?.gatt?.connected) await this.command('h');} catch{}
    for(const {characteristic,listener} of this.channels){
      characteristic.removeEventListener('characteristicvaluechanged',listener);
    }
    this.device?.removeEventListener('gattserverdisconnected',this.onDisconnect);
    if(this.device?.gatt?.connected) this.device.gatt.disconnect();
    this.channels=[];
  }
}

export function packetGap(previous,next) {
  if(previous===null) return {lost:0, duplicate:false};
  const delta=(next-previous+65536)%65536;
  if(delta===0 || delta>32768) return {lost:0,duplicate:true};
  return {lost:Math.max(0,delta-1),duplicate:false};
}
