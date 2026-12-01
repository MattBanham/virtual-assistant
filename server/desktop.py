"""Run a local backend owned by the desktop process. EOF triggers graceful shutdown."""
import os
import sys
import threading
import uvicorn
from .runtime import PORT

def main():
    server = uvicorn.Server(uvicorn.Config("server.app:app", host="127.0.0.1", port=PORT, timeout_graceful_shutdown=5))
    def parent_watch():
        try:
            sys.stdin.buffer.read()
        finally:
            server.should_exit = True
    threading.Thread(target=parent_watch,daemon=True).start()
    server.run()

if __name__ == "__main__":
    main()
