"""Run a local backend owned by the desktop process. EOF triggers graceful shutdown."""
import asyncio
import sys
import threading
import uvicorn
from .runtime import PORT

def main():
    # A single-process loopback server does not need Windows IOCP/proactor semantics.
    # Explicitly use the selector loop on Windows, independent of uvicorn defaults.
    config = uvicorn.Config("server.app:app", host="127.0.0.1", port=PORT,
                            timeout_graceful_shutdown=5, loop="asyncio")
    server = uvicorn.Server(config)
    def parent_watch():
        try:
            sys.stdin.buffer.read()
        finally:
            server.should_exit = True
    threading.Thread(target=parent_watch,daemon=True).start()
    if sys.platform=="win32":
        with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
            runner.run(server.serve())
    else:
        server.run()

if __name__ == "__main__":
    main()
