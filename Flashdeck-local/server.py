"""Local Flashdeck server. Run with python3 server.py."""
import json
import os
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get("FLASHDECK_DB", str(ROOT / ".flashdeck.sqlite3")))


def connect():
    db = sqlite3.connect(DB, timeout=30)
    db.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS files (kind TEXT, name TEXT, data BLOB, type TEXT, PRIMARY KEY(kind,name))")
    db.execute("CREATE TABLE IF NOT EXISTS parts (name TEXT, upload TEXT, idx INTEGER, data BLOB, PRIMARY KEY(name,upload,idx))")
    return db


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def reply(self, code, data=b"", content_type="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith("/api/"):
            self.api()
            return
        # Serve only the public application files.
        target = (ROOT / unquote(path).lstrip("/")).resolve()
        allowed = target == ROOT or target == ROOT / "index.html" or any(
            target.is_relative_to(ROOT / folder) for folder in ("css", "js", "fonts", "samples", "vendor")
        )
        if not allowed or (target.is_dir() and target != ROOT):
            self.send_error(404)
            return
        super().do_GET()

    def do_PUT(self):
        self.api()

    def do_DELETE(self):
        self.api()

    def api(self):
        url = urlsplit(self.path)
        parts = url.path.split("/")
        query = parse_qs(url.query)
        method = self.command
        try:
            with connect() as db:
                if method == "GET" and parts == ["", "api", "state"]:
                    state = {k: json.loads(v) for k, v in db.execute("SELECT key,value FROM state")}
                    state["presentations"] = [
                        {"name": n, "size": size} for n, size in
                        db.execute("SELECT name,length(data) FROM files WHERE kind='pdfs'")
                    ]
                    self.reply(200, json.dumps(state).encode())
                    return
                if method == "PUT" and len(parts) == 3 and parts[2] in ("cards", "progress", "meta"):
                    body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                    key = parts[2]
                    db.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, json.dumps(body[key])))
                elif len(parts) in (4, 5) and parts[1] == "api" and parts[2] in ("pdfs", "images"):
                    kind, name = parts[2], unquote(parts[3])
                    if not name:
                        raise ValueError("Missing name")
                    if method == "GET" and len(parts) == 4:
                        row = db.execute("SELECT data,type FROM files WHERE kind=? AND name=?", (kind, name)).fetchone()
                        if not row:
                            self.reply(404)
                            return
                        data, mime = row
                        if "offset" in query:
                            offset = int(query["offset"][0])
                            length = int(query.get("length", [len(data)])[0])
                            data = data[offset:offset + length]
                        self.reply(200, data, mime)
                        return
                    if method == "DELETE" and len(parts) == 4:
                        db.execute("DELETE FROM files WHERE kind=? AND name=?", (kind, name))
                    elif method == "PUT":
                        data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                        mime = self.headers.get("Content-Type", "application/octet-stream")
                        if len(parts) == 5:
                            if kind != "pdfs" or parts[4] != "part":
                                raise ValueError("Invalid upload")
                            upload = query["upload"][0]
                            idx, total = int(query["index"][0]), int(query["total"][0])
                            if not 0 <= idx < total:
                                raise ValueError("Invalid part")
                            db.execute("INSERT OR REPLACE INTO parts VALUES (?,?,?,?)", (name, upload, idx, data))
                            rows = db.execute("SELECT idx,data FROM parts WHERE name=? AND upload=? ORDER BY idx", (name, upload)).fetchall()
                            if len(rows) == total and all(i == row[0] for i, row in enumerate(rows)):
                                data = b"".join(row[1] for row in rows)
                                db.execute("INSERT OR REPLACE INTO files VALUES (?,?,?,?)", (kind, name, data, "application/pdf"))
                                db.execute("DELETE FROM parts WHERE name=? AND upload=?", (name, upload))
                        else:
                            db.execute("INSERT OR REPLACE INTO files VALUES (?,?,?,?)", (kind, name, data, mime))
                    else:
                        self.reply(405)
                        return
                else:
                    self.reply(404)
                    return
            self.reply(200, b"{}")
        except (ValueError, KeyError, TypeError, sqlite3.Error) as exc:
            self.reply(400, json.dumps({"error": str(exc)}).encode())


if __name__ == "__main__":
    connect().close()
    server = ThreadingHTTPServer(("127.0.0.1", 8000), Handler)
    print("Flashdeck is running at http://127.0.0.1:8000")
    print("Press Control-C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
