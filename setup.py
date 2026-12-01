#!/usr/bin/env python3
"""One-command source installer and launcher for Python 3.12+."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import webbrowser
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parent
VENV=Path(os.getenv("VA_VENV_DIR",str(ROOT/".venv")))
PIN="b12887"
API="https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/"+PIN
PYTHON=VENV/("Scripts/python.exe" if os.name=="nt" else "bin/python")
def run(args,**kwargs):
    subprocess.run([str(a) for a in args],check=True,**kwargs)
def venv():
    if not PYTHON.is_file():
        uv=os.getenv("VA_UV") or shutil.which("uv")
        if uv:
            run([uv,"venv","--python",sys.executable,VENV])
        else:
            run([sys.executable,"-m","venv",VENV])
    req="requirements-mlx.txt" if platform.system()=="Darwin" and platform.machine().lower()=="arm64" and os.getenv("VA_SPEECH_BACKEND")!="portable" else "requirements-portable.txt"
    uv=os.getenv("VA_UV") or shutil.which("uv")
    if uv:run([uv,"pip","install","--python",PYTHON,"-r",ROOT/req])
    else:run([PYTHON,"-m","pip","install","-r",ROOT/req])
def runtime_dir():
    home=Path.home()
    if os.getenv("VA_DATA_DIR"):return Path(os.environ["VA_DATA_DIR"]).expanduser()/"runtime"
    if platform.system()=="Windows":return Path(os.getenv("LOCALAPPDATA",str(home/"AppData/Local")))/"VirtualAssistant/runtime"
    if platform.system()=="Darwin":return home/"Library/Application Support/VirtualAssistant/runtime"
    return Path(os.getenv("XDG_DATA_HOME",str(home/".local/share")))/"virtual-assistant/runtime"
def select_runtime(path):
    p=Path(path).expanduser().resolve()
    if not p.is_file():raise SystemExit("llama-server does not exist: "+str(p))
    os.environ["VA_LLAMA_SERVER"]=str(p)
    root=runtime_dir();root.mkdir(parents=True,exist_ok=True)
    (root/"selected.txt").write_text(str(p))

def ensure_llama(acceleration):
    name="llama-server.exe" if os.name=="nt" else "llama-server"
    existing=os.getenv("VA_LLAMA_SERVER") or shutil.which(name)
    if not existing and platform.system()=="Darwin" and Path("/opt/homebrew/bin/llama-server").is_file():existing="/opt/homebrew/bin/llama-server"
    if existing:
        print("Using installed llama.cpp:",existing)
        select_runtime(existing)
        return
    system=platform.system()
    machine=platform.machine().lower()
    arch="arm64" if machine in ("arm64","aarch64") else "x64" if machine in ("x86_64","amd64") else None
    if not arch:raise SystemExit("Unsupported architecture. Install llama.cpp manually and set VA_LLAMA_SERVER.")
    if system=="Darwin":suffix=f"macos-{arch}.tar.gz"
    elif system=="Windows":suffix=f"win-{acceleration}-{arch}.zip"
    elif system=="Linux":suffix=f"ubuntu-{arch}.tar.gz" if acceleration=="cpu" else f"ubuntu-vulkan-{arch}.tar.gz"
    else:raise SystemExit("Unsupported OS. Install llama.cpp manually.")
    dest=runtime_dir()/PIN/acceleration
    if existing_files:=list(dest.rglob(name)):
        select_runtime(existing_files[0]);return
    asset_name=f"llama-{PIN}-bin-{suffix}"
    print("Downloading official llama.cpp runtime:",asset_name,flush=True)
    with urllib.request.urlopen(API,timeout=30) as response:release=json.load(response)
    asset=next((a for a in release["assets"] if a["name"]==asset_name),None)
    if not asset:raise SystemExit("No matching llama.cpp build. Install manually from https://github.com/ggml-org/llama.cpp/releases")
    expected=asset.get("digest","")
    if not expected or not expected.startswith("sha256:"):raise SystemExit("No SHA256 digest available; install llama.cpp manually.")
    dest.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        temp=Path(temp);archive=temp/asset_name;digest=hashlib.sha256()
        with urllib.request.urlopen(asset["browser_download_url"],timeout=60) as src,archive.open("wb") as out:
            while chunk:=src.read(1024*1024):
                digest.update(chunk);out.write(chunk)
        if "sha256:"+digest.hexdigest()!=expected:raise SystemExit("llama.cpp checksum mismatch")
        extract=temp/"extract";extract.mkdir()
        if asset_name.endswith(".zip"):
            with zipfile.ZipFile(archive) as z:
                for member in z.infolist():
                    if not (extract/member.filename).resolve().is_relative_to(extract.resolve()):raise ValueError("Unsafe archive entry")
                z.extractall(extract)
        else:
            with tarfile.open(archive,"r:gz") as t:t.extractall(extract,filter="data")
        if not list(extract.rglob(name)):raise SystemExit("Runtime archive missing llama-server")
        if dest.exists():raise SystemExit(f"Partial runtime exists at {dest}; remove it manually")
        extract.rename(dest)
    select_runtime(next(dest.rglob(name)))
def free_port(preferred):
    for port in range(preferred,preferred+50):
        with socket.socket() as s:
            try:s.bind(("127.0.0.1",port));return port
            except OSError:pass
    raise RuntimeError("No local port available")
def launch():
    env=os.environ.copy()
    port=int(env.get("VA_PORT") or free_port(5173));env["VA_PORT"]=str(port)
    env.setdefault("VA_LLM_PORT",str(free_port(8091)))
    url=f"http://127.0.0.1:{port}"
    print("Starting Virtual Assistant:",url,flush=True)
    proc=subprocess.Popen([str(PYTHON),"-m","uvicorn","server.app:app","--host","127.0.0.1","--port",str(port)],cwd=ROOT,env=env)
    try:
        for _ in range(80):
            if proc.poll() is not None:raise SystemExit("Server exited during startup")
            try:
                with urllib.request.urlopen(url+"/healthz",timeout=.5) as r:
                    if r.status==200:break
            except OSError:time.sleep(.25)
        webbrowser.open(url)
        proc.wait()
    except KeyboardInterrupt:
        pass
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:proc.wait(timeout=15)
            except subprocess.TimeoutExpired:proc.kill()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-launch",action="store_true",help="Install only")
    parser.add_argument("--launch-only",action="store_true",help="Start without reinstalling")
    parser.add_argument("--acceleration",choices=["cpu","vulkan"],default="cpu",help="Runtime download profile on Windows/Linux")
    args=parser.parse_args()
    if sys.version_info<(3,12):raise SystemExit("Install Python 3.12 first: https://www.python.org/downloads/")
    if not args.launch_only:
        venv();ensure_llama(args.acceleration)
    if not args.no_launch:launch()
if __name__=="__main__":main()
