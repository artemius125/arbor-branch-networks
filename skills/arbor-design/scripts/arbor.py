#!/usr/bin/env python3
"""Run Arbor from a checkout or an installed skill symlink."""
import os
from pathlib import Path
import runpy
import sys

entrypoint = Path(__file__).resolve()
root = Path(os.environ.get('ARBOR_HOME', entrypoint.parents[3])).resolve()
builder = root / 'scripts' / 'build_design.py'
if not builder.is_file():
    raise SystemExit('Arbor checkout not found. Set ARBOR_HOME to the repository root.')

venv = root / '.venv'
python = venv / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
if python.is_file() and Path(sys.prefix).resolve() != venv.resolve():
    os.execv(str(python), [str(python), str(entrypoint), *sys.argv[1:]])

# Keep supporting checkouts provisioned with pip --target.
if Path(sys.prefix).resolve() != venv.resolve():
    sys.path.insert(0, str(root / '.runtime' / 'python'))
sys.argv[0] = str(builder)
runpy.run_path(str(builder), run_name='__main__')
