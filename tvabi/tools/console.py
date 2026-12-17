#!/usr/bin/env python3
"""Runs a shell command as root on the VM's serial console and prints its output.

  console.py [--port 4444] [--timeout 600] '<command>'

Waits for the VM to boot and logs in if needed. Exits with the command's status.
"""
import argparse, base64, re, socket, sys, time

p = argparse.ArgumentParser()
p.add_argument('--port', type=int, default=4444)
p.add_argument('--timeout', type=float, default=600)
p.add_argument('cmd')
a = p.parse_args()
end = time.time() + a.timeout
s = socket.create_connection(('127.0.0.1', a.port))
s.settimeout(0.5)


def read(quiet):
    """Everything the console prints until it has been silent for `quiet` seconds."""
    out, last = b'', time.time()
    while time.time() - last < quiet and time.time() < end:
        try:
            d = s.recv(65536)
        except socket.timeout:
            continue
        if not d:
            sys.exit('the console closed')
        out, last = out + d, time.time()
    return out.rstrip(b' ')


while True:
    if time.time() > end:
        sys.exit('no shell prompt before the timeout')
    s.sendall(b'\r')
    tail = read(3)[-200:]
    if tail.endswith(b'#'):
        break
    if tail.endswith(b'=>'):        # our newline stopped U-Boot's countdown
        s.sendall(b'boot\r'); read(10)
    elif tail.endswith(b'login:'):
        s.sendall(b'root\r'); read(3)
        s.sendall(b'root\r'); read(5)

# Base64 keeps quoting intact; the marker is split so its echo doesn't match.
b64 = base64.b64encode(a.cmd.encode()).decode()
s.sendall(b"cat > /tmp/.c <<'E'\r")
for i in range(0, len(b64), 200):
    s.sendall(b64[i:i + 200].encode() + b'\r'); time.sleep(0.1)
s.sendall(b'E\r'); read(1)
s.sendall(b'echo @@"BEGIN"; b64decode -r /tmp/.c > /tmp/.s; sh /tmp/.s; echo @@"END" $?\r')
buf = b''
while time.time() < end:
    try:
        d = s.recv(65536)
    except socket.timeout:
        continue
    if not d:
        sys.exit('the console closed')
    buf += d
    m = re.search(rb'@@BEGIN\r*\n(.*?)@@END (\d+)', buf, re.S)
    if m:
        sys.stdout.write(m.group(1).decode('utf-8', 'replace').replace('\r', ''))
        sys.exit(int(m.group(2)))
sys.stdout.write(buf.decode('utf-8', 'replace'))
sys.exit('timed out; the command may still be running')
