#!/usr/bin/env python3
"""Draft - the little server that serves the app on this computer.

Python 3 standard library only. No install, no account, no internet.
It sets the two headers that let the speech model use more than one CPU thread,
and if the first port is busy it quietly tries the next one.
"""
import http.server, socketserver, sys, os, webbrowser, threading

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app")
_asked = [int(a) for a in sys.argv[1:] if a.isdigit()]
_DEFAULT = [8080, 8081, 8082, 8083, 8084, 8090]
PORTS = _asked + [p for p in _DEFAULT if p not in _asked]


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    httpd = None
    port = None
    for p in PORTS:
        try:
            httpd = Server(("127.0.0.1", p), Handler)
            port = p
            break
        except OSError:
            continue
    if httpd is None:
        print("\n  Draft could not find a free port to run on.")
        print("  Close anything else using ports 8080 to 8090 and start it again.\n")
        input("  Press Enter to close this window. ")
        return

    url = "http://localhost:%d/" % port
    print("\n  Draft is running at  " + url, flush=True)
    print("  Leave this window open while you use the app.", flush=True)
    print("  Close it, or press Ctrl+C, to stop.\n", flush=True)
    if "--no-open" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Stopped.\n")


if __name__ == "__main__":
    main()
