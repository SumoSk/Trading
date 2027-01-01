"""Fit regularized Futures-only logits from the frozen, time-ordered 16-minute-spaced bank."""
import json, subprocess
from pathlib import Path
import numpy as np
raw = json.loads(subprocess.check_output(['node','-e',"require('./engine/model');console.log(JSON.stringify(BehaviorModel))"]))
cols = [i for i,k in enumerate(raw['ids']) if not raw['features'][k].startswith(('spot','basis'))]
bank = np.array(raw['bank'],dtype=float)
assert np.all(np.diff(bank[:,0])>=16)
x = np.column_stack([np.ones(len(bank)),bank[:,np.array(cols)+1]/30])
split = 3276
out = dict(ids=[raw['ids'][i] for i in cols],rows=split,models=[])
for i,h in enumerate([1,3,5,10,15]):
    y=bank[:,1+len(raw['ids'])+i]
    ix=(np.arange(len(y))<split)&(y!=0)
    a=x[ix]
    w=np.zeros(a.shape[1])
    reg=np.diag([0]+[128]*len(cols))
    for _ in range(12):
        p=1/(1+np.exp(-a@w))
        step=np.linalg.solve((a.T*(p*(1-p)))@a+reg,a.T@((y[ix]>0)-p)-reg@w)
        w+=step
        if np.linalg.norm(step)<1e-10: break
    score=1/(1+np.exp(-x@w))
    test=(np.arange(len(y))>=split)&(y!=0)
    chosen=test&(np.abs(score-.5)>=.06)
    wins=((score-.5)*y>0)
    print(h,'holdout',int(wins[test].sum()),int(test.sum()),'threshold',int(wins[chosen].sum()),int(chosen.sum()))
    out['models'].append(dict(h=h,w=w.round(12).tolist()))
Path('engine/futures-model.js').write_text('globalThis.FuturesFit='+json.dumps(out,separators=(',',':'))+';\n')
