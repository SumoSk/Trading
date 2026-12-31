"""Train five independent CatBoost models, calibrate with past neighbours, freeze holdout."""
import json,sys,subprocess,tempfile
from pathlib import Path
import numpy as np
from catboost import CatBoostClassifier
from scipy.spatial import cKDTree
from scipy.special import expit
from scipy.optimize import minimize

names=json.loads(subprocess.check_output(['node','-p',"JSON.stringify(require('./engine/features').names)"]))
a=np.memmap(sys.argv[1],dtype='<f8',mode='r').reshape(-1,len(names)+6)
t=a[:,0].astype('int64')
assert (np.diff(t)>0).all()
def utc(day):return int(np.datetime64(day,'ms').astype('int64'))
end=utc('2026-01-01')
split=utc('2026-04-01')
train=np.where(t+900000<end)[0]
cal=np.where((t>=end)&(t+900000<split))[0]
test=np.where(t>=split)[0]
X=a[:,1:-5].astype('float32')
Y=a[:,-5:].astype('int8')
print('rows',len(train),len(cal),len(test),flush=True)
# Non-overlapping historical exemplars, quantized before fitting calibrator.
ids=[0,2,3,5,7,9,12,14,15,22,23,25,27,28]
pool=train[(t[train]//60000)%16==0]
idx=np.sort(np.random.default_rng(31).choice(pool,4096,replace=False))
ref=X[idx][:,ids].astype(float)
mu=ref.mean(axis=0)
sd=ref.std(axis=0).clip(min=.01)
def standard(x):return np.clip((x-mu)/sd,-4,4)
ref=np.rint(standard(ref)*30).astype(int)
bank=np.column_stack([t[idx]//60000,ref,Y[idx]])
model=dict(version='BTC10-3.1',features=names,ids=ids,mean=mu.tolist(),std=sd.tolist(),bank=bank.tolist(),k=64,models=[])
tree=cKDTree(ref/30)
def neighbours(rows):
    out=[]
    for r in np.array_split(rows,1+len(rows)//8000):
        d,j=tree.query(standard(X[r][:,ids]),k=64,workers=4)
        w=1/(1+d*d)
        y=Y[idx[j]]
        out.append((w[:,:,None]*y).sum(axis=1)/np.maximum((w[:,:,None]*abs(y)).sum(axis=1),1e-12))
    return np.vstack(out)
cal_nn=neighbours(cal)
print('calibration ready',flush=True)
test_nn=neighbours(test)
report=dict(train=len(train),calibration=len(cal),holdout=len(test),metrics={})
expected=[]
for j,h in enumerate([1,3,5,10,15]):
    use=train[Y[train,j]!=0]
    m=CatBoostClassifier(iterations=70,depth=4,learning_rate=.085,random_seed=31,thread_count=4,
        verbose=False,allow_writing_files=False,border_count=64)
    m.fit(X[use],Y[use,j]>0)
    with tempfile.TemporaryDirectory() as tmp:
        file=Path(tmp)/'tree.json'
        m.save_model(str(file),format='json')
        obj=json.loads(file.read_text())
    assert obj['scale_and_bias']==[1,[0]]
    trees=[[[[s['float_feature_index'],s['border']] for s in b['splits']],b['leaf_values']] for b in obj['oblivious_trees']]
    def design(r,nn):
        raw=m.predict(X[r],prediction_type='RawFormulaVal',thread_count=4)
        return np.column_stack([np.ones(len(r)),raw,nn[:,j]])
    z=design(cal,cal_nn)
    keep=Y[cal,j]!=0
    z=z[keep]
    y=(Y[cal,j][keep]>0).astype(float)
    def loss(b):
        u=z@b
        return np.sum(np.logaddexp(0,u)-y*u)+np.sum(b*b), z.T@(expit(u)-y)+2*b
    fit=minimize(loss,[0,1,0],jac=True,method='L-BFGS-B',bounds=[(None,None),(0,None),(0,None)])
    assert fit.success
    model['models'].append(dict(h=h,trees=trees,coef=fit.x.tolist()))
    prob=expit(design(test,test_nn)@fit.x)
    expected.append(prob[:5].tolist())
    y=Y[test,j]
    keep=y!=0
    def stats(mask):
        known=mask&keep
        wins=int(((prob>.5)==(y>0))[known].sum())
        n=int(known.sum())
        return dict(n=n,wins=wins,ties=int((mask&~keep).sum()),accuracy=wins/n if n else None,
            brier=float(np.mean((prob[known]-(y[known]>0))**2)) if n else None)
    metrics=dict(all=stats(np.ones(len(y),dtype=bool)),alwaysUp=float((y[keep]>0).mean()),selected=stats(abs(prob-.5)>=.06))
    report['metrics'][h]=metrics
    print(h,fit.x,metrics,flush=True)
def dump(a):return json.dumps(a,separators=(',',':'),allow_nan=False)
Path('engine/model.js').write_text('globalThis.BehaviorModel='+dump(model)+';\n')
Path('research/holdout.json').write_text(json.dumps(report,indent=2)+'\n')
Path('tests/parity.json').write_text(dump(dict(x=X[test[:5]].tolist(),expected=np.array(expected).T.tolist()))+'\n')
