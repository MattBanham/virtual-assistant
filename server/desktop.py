"""Run a local backend owned by the desktop process; no blocking stdin reader."""
import asyncio
import os
import sys
from pathlib import Path
import uvicorn
from .runtime import PORT

class ParentMonitor:
    """On Windows, watch the actual process handle rather than probing PID with os.kill."""
    def __init__(self,pid):
        self.pid=pid
        self.handle=None
        if sys.platform=="win32":
            import ctypes
            from ctypes import wintypes
            self.kernel=ctypes.WinDLL("kernel32",use_last_error=True)
            self.kernel.OpenProcess.argtypes=[wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
            self.kernel.OpenProcess.restype=wintypes.HANDLE
            self.kernel.WaitForSingleObject.argtypes=[wintypes.HANDLE,wintypes.DWORD]
            self.kernel.WaitForSingleObject.restype=wintypes.DWORD
            self.kernel.CloseHandle.argtypes=[wintypes.HANDLE]
            self.kernel.CloseHandle.restype=wintypes.BOOL
            self.handle=self.kernel.OpenProcess(0x00100000,False,pid)
            if not self.handle:
                raise OSError(ctypes.get_last_error(),"Cannot watch desktop parent")
    def exited(self):
        if sys.platform=="win32":
            return self.kernel.WaitForSingleObject(self.handle,0)==0
        return os.getppid()!=self.pid
    def close(self):
        if self.handle:self.kernel.CloseHandle(self.handle)

async def serve():
    flag=Path(os.environ["VA_SHUTDOWN_FILE"])
    parent=ParentMonitor(int(os.environ["VA_PARENT_PID"]))
    server=uvicorn.Server(uvicorn.Config("server.app:app",host="127.0.0.1",port=PORT,
        timeout_graceful_shutdown=5,loop="asyncio"))
    async def watch():
        while not server.should_exit:
            if flag.exists() or parent.exited():
                server.should_exit=True
                return
            await asyncio.sleep(.2)
    task=asyncio.create_task(watch())
    try:
        await server.serve()
    finally:
        task.cancel()
        await asyncio.gather(task,return_exceptions=True)
        parent.close()

def main():
    if os.getenv("VA_STARTUP_DIAGNOSTICS")=="1":
        import faulthandler
        faulthandler.dump_traceback_later(20,repeat=True)
    with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
        runner.run(serve())

if __name__=="__main__":
    main()
