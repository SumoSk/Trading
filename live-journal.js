'use strict';
window.openLiveJournal = async function() {
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('btc10-prospective-g34rt',1);
    open.onupgradeneeded=()=>{
      open.result.createObjectStore('observations',{keyPath:'slot'});
      open.result.createObjectStore('signals',{keyPath:'boundary'});
      open.result.createObjectStore('minutes',{keyPath:'slot'});
      open.result.createObjectStore('state');
    };
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const blank=()=>({last:null,win:0,loss:0,tie:0,missing:0,alwaysHigh:0,alwaysLow:0});
  function normalize(state){
    state=state||blank();
    if(!Array.isArray(state.pending))state.pending=state.last?.result==='pending'?[state.last]:[];
    state.versions??={};
    state.versions[BTC10.VERSION]??={win:0,loss:0,tie:0,missing:0,alwaysHigh:0,alwaysLow:0,
      groups:{first:{win:0,loss:0,tie:0,missing:0},overlap:{win:0,loss:0,tie:0,missing:0}}};
    if(!state.groups)state.groups={first:{win:0,loss:0,tie:0,missing:0},overlap:{win:0,loss:0,tie:0,missing:0}};
    return state;
  }
  function write(change){
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['signals','state','minutes'],'readwrite');
      const states=tx.objectStore('state'), get=states.get('summary');
      let wrote=false;
      get.onsuccess=()=>{
        const state=normalize(get.result);
        wrote=change(tx,state);
        if(wrote)states.put(state,'summary');
      };
      tx.oncomplete=()=>resolve(wrote);tx.onabort=()=>reject(tx.error||Error('Journal aborted'));
    });
  }
  function minuteRow(boundary,view,action,reason){
    return {slot:Math.floor(boundary/60000)%1440,boundary,action,reason,direction:view.direction,regime:view.regime};
  }
  const memory=new Map(),spans=[1,3,5,10,15];
  memory.training=new Map();
  function remember(row){
    if(row.evidence?.version!==BTC10.VERSION)return;
    const sample=Adaptive.sample(row);
    if(sample)memory.training.set(sample.t,sample);
    const v=row.evidence?.context?.vector;
    if(!v||!spans.every(h=>Number.isFinite(row.labels[h])))return;
    memory.set(row.boundary,{t:row.sampledAt??row.boundary,end:row.completedAt,v,labels:spans.map(h=>row.labels[h])});
  }
  // Read compact vectors only into memory. Cursor bounds peak memory on iOS.
  const ready=new Promise((resolve,reject)=>{
    const tx=db.transaction('observations'),cursor=tx.objectStore('observations').openCursor();
    cursor.onsuccess=()=>{const c=cursor.result;if(c){remember(c.value);c.continue();}};
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });
  await ready;
  return {
    memory,
    // Rolling seven-day diagnostic sample. Labels use aligned live samples, separate
    // from executable signal results, which are always settled using trades.
    observe(boundary,view,close,sampledAt=boundary){
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('observations','readwrite'),store=tx.objectStore('observations');
        const slot=t=>t/60000%10080;
        const complete=[];
        for(const t of memory.training.keys())if(t<boundary-7*86400000)memory.training.delete(t);
        for(const t of memory.keys())if(t<boundary-7*86400000)memory.delete(t);
        const get=store.get(slot(boundary));
        get.onsuccess=()=>{
          if(!get.result||get.result.boundary<boundary)
            store.put({slot:slot(boundary),boundary,close,sampledAt,proposed:view.action,
              reason:view.reason,evidence:view.evidence,labels:{}});
        };
        for(const h of spans){
          const t=boundary-h*60000,q=store.get(slot(t));
          q.onsuccess=()=>{
            const row=q.result;
            if(row?.boundary===t&&row.evidence?.version===BTC10.VERSION&&Math.abs(sampledAt-row.sampledAt-h*60000)<=2000&&row.labels[h]===undefined){row.labels[h]=Math.sign(close-row.close);
              if(h===10)row.labeledAt=sampledAt;
              if(h===15)row.completedAt=sampledAt;
              store.put(row);if(h===10||h===15)complete.push(row);}
          };
        }
        tx.oncomplete=()=>{complete.forEach(remember);resolve(false);};tx.onabort=()=>reject(tx.error||Error('Cannot save observations'));
      });
    },
    async snapshot(){
      const tx=db.transaction(['signals','state','minutes']);
      const recent=new Promise((resolve,reject)=>{
        const rows=[],cursor=tx.objectStore('signals').openCursor(null,'prev');
        cursor.onerror=()=>reject(cursor.error);
        cursor.onsuccess=()=>{const c=cursor.result;if(c && rows.length<50){rows.push(c.value);c.continue();}else resolve(rows);};
      });
      const [state,signals,minutes]=await Promise.all([request(tx.objectStore('state').get('summary')),recent,request(tx.objectStore('minutes').getAll())]);
      memory.feedback=state?.feedback||[];
      return {state:normalize(state),signals,minutes:minutes.sort((a,b)=>b.boundary-a.boundary).slice(0,40)};
    },
    record(boundary,view,tick){
      return write((tx,state)=>{
        const last=state.last, mins=tx.objectStore('minutes');
        const same=last?.boundary===boundary;
        if(same)return false;
        const enter=tick && view.action!=='WAIT';
        const item=minuteRow(boundary,view,enter?view.action:'WAIT',view.reason);
        // Ignore a late tab's WAIT if an accepted entry exists for this boundary.
        if(last && boundary<last.boundary)return false;
        mins.put(item);
        if(enter){
          const row={version:BTC10.VERSION,symbol:'BTCUSDT',boundary,time:tick.t,price:tick.p,expires:tick.t+BTC10.HORIZON,
            group:state.pending.some(r=>r.expires>tick.t)?'overlap':'first',direction:view.action,setup:view.setup,regime:view.regime,reason:view.reason,evidence:view.evidence,result:'pending'};
          tx.objectStore('signals').add(row);state.pending.push(row);state.last=row;
        }
        return true;
      });
    },
    resolve(row,result){
      return write((tx,state)=>{
        const index=state.pending.findIndex(p=>p.boundary===row.boundary);
        if(index<0)return false;
        const [entry]=state.pending.splice(index,1);
        Object.assign(entry,result);tx.objectStore('signals').put(entry);
        if(state.last?.boundary===entry.boundary)state.last=entry;
        if(entry.group)state.groups[entry.group][result.result]++;
        state[result.result]++;
        const version=state.versions[entry.version];
        if(version){
          version[result.result]++;
          if(entry.group)version.groups[entry.group][result.result]++;
          if(result.result==='win'||result.result==='loss')
            version[result.exit>entry.price?'alwaysHigh':'alwaysLow']++;
        }
        Adaptive.settlement(state,entry);
        if(result.result==='win'||result.result==='loss'){
          if(result.exit>row.price)state.alwaysHigh++;else state.alwaysLow++;
        }
        return true;
      });
    },
    close(){db.close();}
  };
};
