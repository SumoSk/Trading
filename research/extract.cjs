// Read paired candles in monthly batches. Carry history across month boundaries.
const fs=require('node:fs'), F=require('../engine/features.js');
let f=[],s=[],prev=-1;
let batch=Buffer.alloc(1024*1024),offset=0;
function write(v){
 if(offset===batch.length){fs.writeSync(1,batch);offset=0;}
 batch.writeDoubleLE(v,offset);offset+=8;
}
for(const path of process.argv.slice(2)){
 const bytes=fs.readFileSync(path);
 const data=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
 const bar=(j,t)=>({t,o:data[j],h:data[j+1],l:data[j+2],c:data[j+3],v:data[j+4],n:data[j+5],buy:data[j+6]});
 for(let j=0;j<data.length;j+=15){
   const t=data[j];
   if(t!==prev+60000){f=[];s=[];}
   prev=t;
   f.push(bar(j+1,t));s.push(bar(j+8,t));
   const i=f.length-17;
   if(i<F.window-1)continue;
   const a=F.extract(f,s,i);
   if(!a)continue;
   write(f[i+1].t);
   for(const v of a.x)write(v);
   for(const h of F.horizons)write(Math.sign(f[i+1+h].o-f[i+1].o));
 }
 f=f.slice(-256);s=s.slice(-256);
}
fs.writeSync(1,batch,0,offset);
