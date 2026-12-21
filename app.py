"""Local-only Muse Lab browser app. Run: python app.py"""
import asyncio
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import time
import webbrowser
import numpy as np
from lab import Muse, CHANNELS

ROOT = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", 8765
lock = threading.Lock()
state = {"status":"disconnected", "message":"Ready to connect", "mode":None, "fs":256}
buffer = np.empty((4, 0))
stop_event = threading.Event()
worker = None

def update(**kwargs):
    with lock:
        state.update(kwargs)

def append(x):
    global buffer
    if x.shape[1]:
        with lock:
            buffer = np.concatenate((buffer, x), axis=1)[:, -state["fs"]*5:]

def run_stream(device, demo):
    try:
        if demo:
            update(status="streaming", message="Synthetic demo (not your EEG)", mode="demo", fs=256)
            rng = np.random.default_rng()
            i = 0
            while not stop_event.wait(.1):
                t = np.arange(i, i+26)/256
                append(np.stack([20*np.sin(2*np.pi*(7+j)*t+j)+rng.normal(0,4,len(t)) for j in range(4)]))
                i += 26
        else:
            with Muse(device or None) as m:
                update(message="Bluetooth connected; waiting for EEG packets", fs=m.fs)
                deadline = time.monotonic()+12
                last = time.monotonic()
                while not stop_event.wait(.1):
                    d = m.board.get_board_data()[m.eeg, :]
                    if d.shape[1]:
                        append(d)
                        last = time.monotonic()
                        update(status="streaming", message="Receiving live EEG", mode="muse")
                    elif time.monotonic() - last > 12 or (state["status"] == "connecting" and time.monotonic() > deadline):
                        raise TimeoutError("Bluetooth connected but EEG packets stopped. Check device fit and power.")
        update(status="disconnected", message="Disconnected", mode=None)
    except Exception as e:
        update(status="error", message=str(e)[:350], mode=None)

def connect(device, demo):
    global worker, buffer
    with lock:
        if worker and worker.is_alive():
            return False
        buffer = np.empty((4,0))
        stop_event.clear()
        state.update(status="connecting", message="Searching for Muse over Bluetooth..." if not demo else "Starting demo...", mode="demo" if demo else "muse")
        worker = threading.Thread(target=run_stream, args=(device,demo), daemon=True)
        worker.start()
    return True

async def discover():
    from bleak import BleakScanner
    entries = await BleakScanner.discover(timeout=5, return_adv=True)
    return sorted(set((a.local_name or d.name or "") for d,a in entries.values()
                      if "muse" in (a.local_name or d.name or "").lower()))

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def reply(self, obj, status=200):
        data = json.dumps(obj, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(data)
    def allowed(self):
        host = self.headers.get("Host","")
        origin = self.headers.get("Origin")
        return host == f"{HOST}:{PORT}" and (not origin or origin == f"http://{HOST}:{PORT}")
    def do_GET(self):
        if not self.allowed():
            return self.reply({"error":"Local host only"},403)
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type","text/html; charset=utf-8")
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            self.wfile.write((ROOT/"index.html").read_bytes())
        elif self.path == "/api/state":
            with lock:
                data = dict(state)
                # Send 128 Hz plot samples, retaining the most recent five seconds.
                data["samples"] = np.nan_to_num(buffer[:,::2]).tolist() if data["status"] == "streaming" else [[],[],[],[]]
                data["channels"] = CHANNELS
            self.reply(data)
        else:
            self.reply({"error":"Not found"},404)
    def do_POST(self):
        if not self.allowed() or self.headers.get("Content-Type","").split(";")[0] != "application/json":
            return self.reply({"error":"Local JSON requests only"},403)
        try:
            length = int(self.headers.get("Content-Length","0"))
            if length > 4096:
                return self.reply({"error":"Request too large"},400)
            body = json.loads(self.rfile.read(length) or b"{}")
            if self.path == "/api/scan":
                with lock:
                    if state["status"] in ("connecting","streaming","disconnecting","scanning"):
                        return self.reply({"error":"Disconnect before scanning"},409)
                    state.update(status="scanning", message="Scanning nearby Bluetooth devices...")
                try:
                    names = asyncio.run(discover())
                    update(status="disconnected", message="Select a Muse, or try automatic connection")
                    return self.reply({"devices":names})
                except Exception as e:
                    update(status="error", message=str(e)[:350])
                    return self.reply({"error":str(e)[:350]},503)
            if self.path == "/api/connect":
                with lock:
                    if state["status"] == "scanning":
                        return self.reply({"error":"Wait for discovery to finish"},409)
                ok = connect(str(body.get("device",""))[:128], body.get("demo") is True)
                return self.reply({"ok":ok},200 if ok else 409)
            if self.path == "/api/disconnect":
                with lock:
                    if worker and worker.is_alive():
                        state.update(status="disconnecting",message="Closing Bluetooth session...")
                        stop_event.set()
                return self.reply({"ok":True})
            return self.reply({"error":"Not found"},404)
        except Exception as e:
            return self.reply({"error":str(e)[:350]},400)

if __name__ == "__main__":
    srv = ThreadingHTTPServer((HOST,PORT),Handler)
    print(f"Muse Lab: http://{HOST}:{PORT} (Ctrl+C to quit)")
    webbrowser.open(f"http://{HOST}:{PORT}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        stop_event.set()
        if worker:
            worker.join(timeout=15)
    finally:
        srv.server_close()
