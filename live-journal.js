'use strict';
window.openLiveJournal = async function() {
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('btc10-prospective-v2',1);
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('signals',{keyPath:'boundary'});
      open.result.createObjectStore('minutes',{keyPath:'slot'});
      open.result.createObjectStore('state');
    };
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const blank=()=>({last:null,win:0,loss:0,tie:0,missing:0,alwaysHigh:0,alwaysLow:0});
  function write(change){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['signals','state','minutes'],'readwrite');
      const states=tx.objectStore('state'), get=states.get('summary');
      let wrote=false;
      get.onsuccess=()=>{
        const state=get.result||blank();
        wrote=change(tx,state);
        if(wrote)states.put(state,'summary');
      };
      tx.oncomplete=()=>resolve(wrote);tx.onabort=()=>reject(tx.error||Error('Journal aborted'));
    });
  }
  function minuteRow(boundary,view,action,reason){
    return {slot:Math.floor(boundary/60000)%1440,boundary,action,reason,direction:view.direction,regime:view.regime};
  }
  return {
    async snapshot(){
      const tx=db.transaction(['signals','state','minutes']);
      const recent=new Promise((resolve,reject)=>{
        const rows=[],cursor=tx.objectStore('signals').openCursor(null,'prev');
        cursor.onerror=()=>reject(cursor.error);
        cursor.onsuccess=()=>{const c=cursor.result;if(c && rows.length<50){rows.push(c.value);c.continue();}else resolve(rows);};
      });
      const [state,signals,minutes]=await Promise.all([request(tx.objectStore('state').get('summary')),recent,request(tx.objectStore('minutes').getAll())]);
      return {state:state||blank(),signals,minutes:minutes.sort((a,b)=>b.boundary-a.boundary).slice(0,40)};
    },
    record(boundary,view,tick){
      return write((tx,state)=>{
        const last=state.last, mins=tx.objectStore('minutes');
        const same=last?.boundary===boundary;
        if(same)return false;
        const blocked=last && (last.result==='pending'||boundary-last.boundary<11*60000);
        const enter=tick && !blocked && view.action!=='WAIT';
        const item=minuteRow(boundary,view,enter?view.action:'WAIT',blocked?'รอสัญญาณรอบก่อนครบกำหนด':view.reason);
        // Ignore a late tab's WAIT if an accepted entry exists for this boundary.
        if(last && boundary<last.boundary)return false;
        mins.put(item);
        if(enter){
          const row={version:BTC10.VERSION,symbol:'BTCUSDT',boundary,time:tick.t,price:tick.p,expires:tick.t+BTC10.HORIZON,
            direction:view.action,setup:view.setup,regime:view.regime,evidence:view.evidence,result:'pending'};
          tx.objectStore('signals').add(row);state.last=row;
        }
        return true;
      });
    },
    resolve(row,result){
      return write((tx,state)=>{
        if(!state.last||state.last.boundary!==row.boundary||state.last.result!=='pending')return false;
        Object.assign(state.last,result);tx.objectStore('signals').put(state.last);
        state[result.result]++;
        if(result.result==='win'||result.result==='loss'){
          if(result.exit>row.price)state.alwaysHigh++;else state.alwaysLow++;
        }
        return true;
      });
    },
    close(){db.close();}
  };
};
