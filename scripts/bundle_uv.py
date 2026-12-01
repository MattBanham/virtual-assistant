"""Fetch the pinned, checksum-verified standalone uv executable for the build host."""
import hashlib
import io
import platform
import tarfile
import urllib.request
import zipfile
from pathlib import Path
VERSION="0.13.5"
ASSETS={
 ("Darwin","arm64"):("uv-aarch64-apple-darwin.tar.gz","743f85035a1996ecb350659e01cd9faea9709829be09b1b4b03c73eaf3c9cd73"),
 ("Darwin","x86_64"):("uv-x86_64-apple-darwin.tar.gz","b0f52b0e3945b4107d89024ea38e625683011fbfc05a0d98f9fa2d6dcee28c66"),
 ("Windows","x86_64"):("uv-x86_64-pc-windows-msvc.zip","a38b8d1902b7cfbc76b423ba1bb456f623f42064cdc72628b6075b89afd1019a"),
 ("Linux","x86_64"):("uv-x86_64-unknown-linux-gnu.tar.gz","f68d291c75783122dad58ab77def0e13f3233f358731db5d6d7e8715603b928f"),
}
def main():
    machine=platform.machine().lower()
    if machine in ("amd64","x64"):machine="x86_64"
    if machine=="aarch64":machine="arm64"
    asset,digest=ASSETS[(platform.system(),machine)]
    root=Path(__file__).resolve().parents[1]/"desktop-runtime"
    root.mkdir(exist_ok=True)
    with urllib.request.urlopen(f"https://github.com/astral-sh/uv/releases/download/{VERSION}/{asset}",timeout=60) as r:
        data=r.read()
    if hashlib.sha256(data).hexdigest()!=digest:raise SystemExit("uv checksum mismatch")
    name="uv.exe" if platform.system()=="Windows" else "uv"
    if asset.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            binary=z.read(next(n for n in z.namelist() if Path(n).name==name))
    else:
        with tarfile.open(fileobj=io.BytesIO(data),mode="r:gz") as t:
            member=next(m for m in t.getmembers() if Path(m.name).name==name and m.isfile())
            binary=t.extractfile(member).read()
    p=root/name;p.write_bytes(binary);p.chmod(0o755)
    for license_name in ("LICENSE-MIT","LICENSE-APACHE"):
        with urllib.request.urlopen(f"https://raw.githubusercontent.com/astral-sh/uv/{VERSION}/{license_name}",timeout=30) as r:
            (root/license_name).write_bytes(r.read())
    print("Verified and bundled",p.name)
if __name__=="__main__":main()
