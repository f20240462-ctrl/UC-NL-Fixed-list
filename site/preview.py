"""Preview the site on your laptop before deploying:  python site/preview.py  ->  http://localhost:8000

Serves site/public with the same clean URLs as Vercel (/evidence -> evidence.html).
"Tag it" and "Ask" need the Vercel functions, so here they answer with a short note instead.
"""
import http.server, json, os
from pathlib import Path

PUBLIC = Path(__file__).parent / "public"


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(PUBLIC), **kw)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path != "/" and "." not in path.rsplit("/", 1)[-1] and (PUBLIC / (path.lstrip("/") + ".html")).exists():
            self.path = path + ".html"
        return super().do_GET()

    def do_POST(self):
        body = json.dumps({"error": "Tag it and Ask work on the deployed site (they need the Vercel functions and your key)."}).encode()
        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"Preview on http://localhost:{port}  (Ctrl+C to stop)")
    http.server.ThreadingHTTPServer(("", port), Handler).serve_forever()
