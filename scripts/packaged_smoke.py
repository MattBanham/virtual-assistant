"""Launch the built desktop executable against installed CI Python and verify clean exit."""
import json
import os
import platform
import socket
import subprocess
import sys
import tempfile
import shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
dist=ROOT/"dist"
system=platform.system()
if system=="Darwin":
    exe=next(dist.glob("mac*/Virtual Assistant.app/Contents/MacOS/Virtual Assistant"))
    args=[str(exe)]
elif system=="Windows":
    exe=next(dist.glob("win*/Virtual Assistant.exe"))
    args=[str(exe)]
else:
    exe=next(dist.glob("linux*/virtual-assistant"))
    args=["xvfb-run","-a",str(exe),"--no-sandbox"]
with tempfile.TemporaryDirectory() as tmp:
    result=Path(tmp)/"smoke.json"
    (Path(tmp)/"profile").mkdir()
    env={**os.environ,"VA_DESKTOP_SMOKE":"1","VA_DESKTOP_TEST_PYTHON":sys.executable,"VA_DESKTOP_SMOKE_RESULT":str(result),"VA_DESKTOP_SMOKE_PROFILE":str(Path(tmp)/"profile"),"VA_STARTUP_DIAGNOSTICS":"1","VA_SKIP_WARMUP":"1","VA_DATA_DIR":tmp}
    avatar=os.getenv("VA_TEST_AVATAR_FILE")
    if avatar:
        shutil.copyfile(avatar,Path(tmp)/"AI_Assistant.glb")
        env["VA_DESKTOP_TEST_AVATAR"]="1"
    tongue=os.getenv("VA_TEST_TONGUE_FILE")
    if tongue:
        shutil.copyfile(tongue,Path(tmp)/"Tongue.glb")
        env["VA_DESKTOP_TEST_TONGUE"]="1"
    teeth=os.getenv("VA_TEST_TEETH_FILE")
    if teeth:
        shutil.copyfile(teeth,Path(tmp)/"Teeth.glb")
        env["VA_DESKTOP_TEST_TEETH"]="1"
    interior=os.getenv("VA_TEST_INTERIOR_FILE")
    if interior:
        shutil.copyfile(interior,Path(tmp)/"MouthInterior.glb")
        env["VA_DESKTOP_TEST_INTERIOR"]="1"
    proc=subprocess.run(args,env=env,timeout=100)
    if not result.is_file():raise RuntimeError(f"Desktop smoke did not report success; exit {proc.returncode}")
    record=json.loads(result.read_text())
    for p in (record["port"],record["llmPort"]):
        with socket.socket() as s:
            assert s.connect_ex(("127.0.0.1",p))!=0,f"Desktop port {p} is still listening"
    assert proc.returncode==0,proc.returncode
    print("Packaged desktop window, backend launch and shutdown passed.")
