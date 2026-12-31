"""Write chronologically joined closed candles for deterministic Node replay."""
from pathlib import Path
import sys
import pandas as pd
from prepare import read

with open(sys.argv[2], 'wb') as out:
    for month in pd.period_range('2023-01','2026-11',freq='M'):
        cols=[1,2,3,4,5,7,9]
        f,s=[read(Path(sys.argv[1]),k,month,with_quote=True)[cols] for k in 'fs']
        f.join(s,how='inner',rsuffix='_s').reset_index().to_numpy(dtype='<f8').tofile(out)
