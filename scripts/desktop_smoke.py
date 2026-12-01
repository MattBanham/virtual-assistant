"""CI: real backend subprocess start, local API checks, and lifecycle shutdown."""
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]

def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1",0))
        return s.getsockname()[1]

def get(port,endpoint,timeout=5):
    # Explicit socket connection: never consult Windows registry or environment proxies.
    conn=http.client.HTTPConnection("127.0.0.1",port,timeout=timeout)
    try:
        conn.request("GET",endpoint,headers={"Connection":"close"})
        response=conn.getresponse()
        body=response.read()
        if response.status!=200:
            raise RuntimeError(f"GET {endpoint}: HTTP {response.status}: {body[:200]!r}")
        return body
    finally:
        conn.close()

def main():
    p=port()
    q=port()
    while q==p:q=port()
    print(f"Testing loopback HTTP on {sys.platform}: {p}, LLM port {q}",flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        flag=Path(tmp)/"stop"
        env={**os.environ,"VA_SHUTDOWN_FILE":str(flag),"VA_PARENT_PID":str(os.getpid()),"VA_STARTUP_DIAGNOSTICS":"1","VA_PORT":str(p),"VA_LLM_PORT":str(q),"VA_SKIP_WARMUP":"1","VA_DATA_DIR":tmp,"PYTHONUNBUFFERED":"1"}
        proc=subprocess.Popen([sys.executable,"-u","-m","server.desktop"],cwd=ROOT,env=env,stdin=subprocess.DEVNULL)
        try:
            deadline=time.monotonic()+60
            last=None
            attempts=0
            while time.monotonic()<deadline:
                if proc.poll() is not None:raise RuntimeError(f"Backend exited with code {proc.returncode}")
                try:
                    payload=json.loads(get(p,"/healthz",2))
                    assert payload["status"]=="ok",payload
                    print("Health response:",payload,flush=True)
                    break
                except (OSError,http.client.HTTPException,RuntimeError) as exc:
                    last=f"{type(exc).__name__}: {exc}"
                    attempts+=1
                    if attempts==1 or attempts%5==0:print(f"Readiness attempt {attempts}: {last}",flush=True)
                    time.sleep(.25)
            else:
                raise RuntimeError(f"Backend readiness timeout; last error: {last}")
            for endpoint in ("/","/v1/catalog","/v1/models","/v1/voices","/v1/appearance","/main.js"):
                get(p,endpoint,15)
                print(f"GET {endpoint}: OK",flush=True)
            print("Backend and API smoke tests passed",flush=True)
        finally:
            flag.touch()
            try:proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
            with socket.socket() as s:
                s.settimeout(2)
                assert s.connect_ex(("127.0.0.1",p))!=0,"Port still listening"
            print("Lifecycle shutdown and port closure passed",flush=True)
        assert proc.returncode==0,f"Backend exit code {proc.returncode}"

if __name__=="__main__":main()
