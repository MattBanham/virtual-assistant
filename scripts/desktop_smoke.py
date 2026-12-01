"""CI: real backend subprocess start, local API checks, and EOF shutdown."""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def port():
    with socket.socket() as s:s.bind(("127.0.0.1",0));return s.getsockname()[1]
p=port();q=port()
env={**os.environ,"VA_PORT":str(p),"VA_LLM_PORT":str(q),"VA_SKIP_WARMUP":"1"}
proc=subprocess.Popen([sys.executable,"-m","server.desktop"],cwd=ROOT,env=env,stdin=subprocess.PIPE)
try:
    base=f"http://127.0.0.1:{p}"
    for _ in range(100):
        if proc.poll() is not None:raise RuntimeError("Backend exited")
        try:
            with urllib.request.urlopen(base+"/healthz",timeout=1) as r:
                assert json.load(r)["status"]=="ok";break
        except OSError:time.sleep(.2)
    else:raise RuntimeError("Backend readiness timeout")
    for endpoint in ("/","/v1/catalog","/v1/models","/v1/voices","/main.js"):
        with urllib.request.urlopen(base+endpoint,timeout=15) as r:assert r.status==200
    print("Backend and API smoke tests passed")
finally:
    if proc.stdin:proc.stdin.close()
    try:proc.wait(timeout=15)
    except subprocess.TimeoutExpired:proc.kill();raise
    with socket.socket() as s:
        assert s.connect_ex(("127.0.0.1",p))!=0,"Port still listening"
    print("EOF shutdown and port closure passed")
