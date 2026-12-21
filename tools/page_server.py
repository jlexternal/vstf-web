"""This site and the Python version of vstf from one address, so that a browser can
compare them: open /tests/browser/pages.html. The Python page is at /python/.

    uv run python page_server.py [port]"""

from __future__ import annotations

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from stages import MODEL, ROOT, reference_vstf


def main(port: int) -> None:
    reference_vstf()
    from vstf import server

    python = server.make_handler(MODEL)
    server.load(MODEL)

    class Handler(SimpleHTTPRequestHandler):
        do_POST = python.do_POST
        _send = python._send

        def do_GET(self) -> None:
            if self.path == "/python/":
                self._send(200, "text/html; charset=utf-8", server.reading_page())
            elif self.path in ("/python/book.js", "/python/epub.js", "/python/notes.js"):
                self.path = self.path.removeprefix("/python")
                python.do_GET(self)
            else:
                super().do_GET()

        def end_headers(self) -> None:
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *args) -> None:
            pass

    print(f"http://127.0.0.1:{port}/tests/browser/pages.html", flush=True)
    at = ("127.0.0.1", port)
    ThreadingHTTPServer(at, partial(Handler, directory=str(ROOT))).serve_forever()


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8771)
