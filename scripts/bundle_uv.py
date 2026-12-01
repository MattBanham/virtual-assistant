"""Fetch the pinned, checksum-verified standalone uv executable for the build host."""
import hashlib
import io
import platform
import tarfile
import urllib.request
import zipfile
from pathlib import Path
VERSION="0.13.10"
ASSETS={
 ("Darwin","arm64"):("uv-aarch64-apple-darwin.tar.gz","e419bf07533bdbf48795fc793601c834dd79db57a8c49ce8e25cfe3a8639958d"),
 ("Darwin","x86_64"):("uv-x86_64-apple-darwin.tar.gz","153e03197588204c04fc4c81cc4bafbfa4280222a385e4ee36a87aeec0ae63b4"),
 ("Windows","x86_64"):("uv-x86_64-pc-windows-msvc.zip","297b3881fe1adfb922becc2c1613202abb41dc83ea5ff43d472aa087ca1f8683"),
 ("Linux","x86_64"):("uv-x86_64-unknown-linux-gnu.tar.gz","bf65ac1a0af10f92c522d91ac096c7c0a39657647b155577e7836c2cbbb4526c"),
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
