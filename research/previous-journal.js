'use strict';
for(const button of document.querySelectorAll('[data-db]'))button.onclick=()=>{
 const version=button.dataset.db,status=document.querySelector('#status');
 const open=indexedDB.open('btc10-prospective-'+version);
 let absent=false;
 open.onupgradeneeded=()=>{absent=true;open.transaction.abort();};
 open.onerror=()=>{status.textContent=absent?'ยังไม่มีประวัติรุ่นนี้บนเครื่อง':'เปิดประวัติไม่สำเร็จ';};
 open.onsuccess=()=>{
   const db=open.result,names=Array.from(db.objectStoreNames);
   const tx=db.transaction(names,'readonly'),data={version};
   for(const name of names){
     const req=tx.objectStore(name).getAll();
     req.onsuccess=()=>{data[name]=req.result;};
   }
   tx.onabort=()=>{db.close();status.textContent='อ่านประวัติไม่สำเร็จ';};
   tx.oncomplete=()=>{
     db.close();
     const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
     const link=document.createElement('a');link.href=url;link.download='BTC10-'+version+'.json';link.click();
     setTimeout(()=>URL.revokeObjectURL(url),30000);
     status.textContent='ส่งออก '+(data.signals?.length||0)+' สัญญาณแล้ว';
   };
 };
};
