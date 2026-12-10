'use strict';
document.getElementById('export-v1').addEventListener('click',()=>{
  const status=document.getElementById('v1-status');
  const open=indexedDB.open('btc10-prospective-v1');
  let absent=false;
  open.onupgradeneeded=()=>{absent=true;open.transaction.abort();};
  open.onerror=()=>{status.textContent=absent?'ยังไม่มีประวัติรุ่น 1.0 บนเครื่องนี้':'เปิดประวัติรุ่น 1.0 ไม่สำเร็จ';};
  open.onsuccess=()=>{
    const db=open.result,tx=db.transaction(['signals','minutes','state'],'readonly');
    const signals=tx.objectStore('signals').getAll(),minutes=tx.objectStore('minutes').getAll(),summary=tx.objectStore('state').get('summary');
    tx.onabort=()=>{db.close();status.textContent='อ่านประวัติไม่สำเร็จ';};
    tx.oncomplete=()=>{
      db.close();
      const blob=new Blob([JSON.stringify({version:'BTC10-1.0',summary:summary.result,signals:signals.result,minutes:minutes.result},null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='btc10-1.0-history.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      status.textContent='ส่งออก '+signals.result.length+' สัญญาณแล้ว';
    };
  };
});
