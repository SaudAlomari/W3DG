# Serves this folder on :8000 and writes every /report?... line to report.log.
import http.server, urllib.parse, sys
class H(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/report?'):
            line = urllib.parse.unquote(self.path[len('/report?'):])
            with open('report.log', 'a') as f: f.write(line + '\n')
            self.send_response(204); self.end_headers(); return
        return super().do_GET()
http.server.ThreadingHTTPServer(('127.0.0.1', 8000), H).serve_forever()
