import pandas as pd
import numpy as np
from pathlib import Path
import sys
with open(sys.argv[2],'wb') as stream:
    for m in pd.period_range('2026-03','2026-11',freq='M'):
        df=pd.read_csv(Path(sys.argv[1])/f'f{m}.zip',usecols=[0,1,4]).to_numpy(dtype='<f8')
        df[:,0]+=60000
        df.tofile(stream)
