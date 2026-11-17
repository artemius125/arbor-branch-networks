#!/usr/bin/env python3
"""Portable entrypoint for the Arbor repository workflow."""
import os
from pathlib import Path
import runpy
import sys
root=Path(os.environ.get('ARBOR_HOME', Path(__file__).resolve().parents[3])).resolve()
if not (root/'scripts/build_design.py').is_file():
    raise SystemExit('Arbor checkout not found. Set ARBOR_HOME to the repository root.')
sys.path.insert(0,str(root/'.runtime/python'))
sys.argv[0]=str(root/'scripts/build_design.py')
runpy.run_path(sys.argv[0],run_name='__main__')
