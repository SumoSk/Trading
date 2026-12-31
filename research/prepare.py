"""python research/prepare.py /tmp/btc /tmp/rows.bin"""
from pathlib import Path
import sys,subprocess,tempfile,hashlib
import pandas as pd
import numpy as np


def read(folder,k,month,with_quote=False):
    path=folder/f'{k}{month}.zip'
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
    checksum=Path(str(path)+'.CHECKSUM')
    if not checksum.exists() or checksum.read_text().split()[0]!=digest:
        raise ValueError(path)
    a=pd.read_csv(path,header=None,usecols=[0,1,2,3,4,5,7,8,9],skiprows=int(k=='f'),dtype=np.float64)
    a[0]=a[0].astype('int64')//(1000 if a[0].iloc[0]>1e14 else 1)
    assert a[0].is_monotonic_increasing and a[0].is_unique and (a[0]%60000==0).all()
    assert (a[3]>0).all() and (a[9]<=a[5]).all() and (a[9]>=0).all()
    return a.set_index(0) if with_quote else a.drop(columns=[7]).set_index(0)
if __name__=='__main__':
    folder=Path(sys.argv[1])
    with tempfile.TemporaryDirectory() as tmp:
        files=[]
        for m in pd.period_range('2023-01','2026-11',freq='M'):
            a=read(folder,'f',m).join(read(folder,'s',m),how='inner',rsuffix='_s')
            file=Path(tmp)/str(m)
            a.reset_index().to_numpy(dtype='<f8').tofile(file)
            files.append(file)
            print(m,len(a),flush=True)
        with open(sys.argv[2],'wb') as stream:
            subprocess.run(['node','research/extract.cjs',*files],stdout=stream,check=True)
