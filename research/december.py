"""Run in repository root. First argument has daily archives fYYYY-MM-DD.zip, sYYYY-MM-DD.zip."""
import sys, tempfile, subprocess
from pathlib import Path
from prepare import read
folder=Path(sys.argv[1])
with tempfile.TemporaryDirectory() as tmp:
    files=[]
    for d in range(1,31):
        day=f'2026-12-{d:02}'
        a=read(folder,'f',day).join(read(folder,'s',day),how='inner',rsuffix='_s')
        file=Path(tmp)/day
        a.reset_index().to_numpy(dtype='<f8').tofile(file)
        files.append(file)
    with open(sys.argv[2],'wb') as stream:
        subprocess.run(['node','research/extract.cjs',*files],stdout=stream,check=True)
