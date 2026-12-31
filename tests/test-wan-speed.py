#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the actual worker against local HTTP fixtures. No Internet traffic."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from threading import Thread, Lock
import json
import os
import subprocess
import sys
import tempfile
import time

SOURCE = Path(__file__).resolve().parents[1] / 'addons/g7615v2-openclash/src/wan-speed.c'
DEV = 'lo0' if sys.platform == 'darwin' else 'lo'
lock = Lock()


class Node(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def reply(self, data, mime='text/plain', code=200):
        self.send_response(code)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Content-Type', mime)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlsplit(self.path)
        assert not self.headers.get('Cookie') and not self.headers.get('Authorization')
        if url.path == '/hello':
            if self.server.mode == 'portal':
                self.reply(b'<html>login</html>', 'text/html')
            elif self.server.mode == 'redirect':
                self.reply(b'', 'text/html', 302)
            else:
                self.reply(b'hello 2.9 (test)\n')
        elif url.path == '/download':
            size = int(parse_qs(url.query)['size'][0])
            with lock:
                self.server.down += size
            time.sleep(.35 if self.server.mode == 'slow' else .04)
            if self.server.mode == 'bad-down':
                self.reply(b'x' * size, 'text/html')
            else:
                self.reply(b'x' * size, 'application/octet-stream')
        else:
            self.reply(b'bad path', code=404)

    def do_POST(self):
        assert self.path == '/upload'
        size = int(self.headers['Content-Length'])
        data = self.rfile.read(size)
        assert size == len(data)
        assert self.headers['Content-Type'] == 'application/octet-stream'
        with lock:
            self.server.up += size
        time.sleep(.04)
        if self.server.mode == 'bad-up':
            self.reply(b'size=1\n')
        else:
            self.reply(('size=%d\n' % size).encode())


def test_paths(tmp):
    """Call the production socket filter without sending a packet or resolving DNS."""
    source = tmp / 'paths.c'
    source.write_text(r'''
#define main worker_main
#include "wan-speed.c"
#undef main
#include <assert.h>

static bool allowed(const char *ip, bool via_system)
{
    job.system_route = via_system;
    job.blocked = job.saw_fake = false;
    struct curl_sockaddr a = { .family=AF_INET, .socktype=SOCK_STREAM,
        .protocol=IPPROTO_TCP, .addrlen=sizeof(struct sockaddr_in) };
    struct sockaddr_in addr = { .sin_family=AF_INET };
    assert(inet_pton(AF_INET, ip, &addr.sin_addr) == 1);
    memcpy(&a.addr, &addr, sizeof(addr));
    curl_socket_t fd = open_socket(NULL, CURLSOCKTYPE_IPCXN, &a);
    if (fd == CURL_SOCKET_BAD) return false;
    close(fd);
    return true;
}
int main(void)
{
    const char *reject[] = { "0.0.0.0", "10.0.0.1", "100.64.1.2", "100.127.255.255",
        "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.254", "192.168.1.1",
        "192.0.2.1", "198.19.1.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255" };
    for (size_t i=0; i<COUNT(reject); i++) {
        assert(!allowed(reject[i], false) && job.blocked && !job.saw_fake);
        assert(!allowed(reject[i], true) && job.blocked && !job.saw_fake);
    }
    assert(!allowed("198.18.1.2", false) && job.saw_fake);
    assert(allowed("198.18.1.2", true) && job.saw_fake);
    assert(allowed("114.114.114.114", false) && !job.saw_fake);
    assert(!allowed("114.114.114.114", true) && job.blocked);
    puts("PASS production WAN and fake-IP paths cannot mix, local targets rejected");
}
''')
    exe = tmp / 'paths'
    subprocess.run(['cc', '-I', str(SOURCE.parent), '-std=gnu11', '-Wall', '-Wextra', '-Werror',
                    '-O1', '-g', '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
                    str(source), '-lcurl', '-o', str(exe)], check=True)
    subprocess.run([exe], check=True)


def test(node, tmp):
    test_paths(tmp)
    header = tmp / 'wan-speed-fixture.h'
    header.write_text('''
static const struct endpoint nodes[] = {
    {"fixture", "http://127.0.0.1:%d"}
};
static const long limits[] = { 4*MIB, MIB };
static const int windows[] = { 1450, 1250 };
#define MIN_INTERVAL 15000
#define STATE_DIR getenv("SPEED_TEST_DIR")
''' % node.server_port)
    worker = tmp / 'wan-speed'
    subprocess.run(['cc', '-DWAN_SPEED_TEST', '-I', str(tmp), '-std=gnu11', '-Wall', '-Wextra',
                    '-Werror', '-O1', '-g', '-fsanitize=address,undefined', '-fno-sanitize-recover=all',
                    str(SOURCE), '-lcurl', '-o', str(worker)], check=True)
    env = dict(os.environ, http_proxy='http://127.0.0.1:1', no_proxy='')
    for mode, phase, error in [('good', 'done', ''), ('portal', 'error', 'node'),
                               ('redirect', 'error', 'node'), ('bad-down', 'partial', 'down'),
                               ('bad-up', 'partial', 'up'), ('slow', 'cancelled', '')]:
        path = tmp / mode
        node.mode, node.down, node.up = mode, 0, 0
        env['SPEED_TEST_DIR'] = str(path)

        def start():
            return subprocess.check_output([worker, DEV], env=env, timeout=3, text=True).strip()

        def read():
            return json.loads((path / 'state').read_text())

        assert start() == 'started'
        ident = read()['id']
        end = time.monotonic() + 5
        if mode == 'slow':
            while read()['phase'] == 'connecting' and time.monotonic() < end:
                time.sleep(.01)
            assert start() == 'busy'
            (path / 'stop').write_text('1\n')
            time.sleep(.12)
            assert read()['phase'] == 'download'
            (path / 'stop').write_text(ident + '\n')
        states = []
        while time.monotonic() < end:
            data = read()
            assert data['id'] == ident
            if data['phase'] not in ('connecting', 'download', 'upload'):
                break
            states.append(data['progress'])
            time.sleep(.02)
        assert data['phase'] == phase and data['error'] == error, data
        assert sorted(states) == states
        assert 0 <= node.down <= 4 * 1024**2 and 0 <= node.up <= 1024**2
        if phase == 'done':
            assert data['up'] > 0 and data['down'] > 0 and data['ping'] > 0 and data['progress'] == 100
            assert node.down == 4194304 and node.up == 1048576
        if phase == 'partial':
            assert data[error] == 0 and data['up' if error == 'down' else 'down'] > 0
        if phase == 'error':
            assert node.down == node.up == 0
        time.sleep(.05)
        assert start() == 'cooldown'
        assert read()['id'] == ident
        print('PASS', mode, data['phase'], data['error'])
    assert subprocess.run([worker, 'lo;bad'], env=env).returncode == 2


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Node) as server, tempfile.TemporaryDirectory() as tmp:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            test(server, Path(tmp))
        finally:
            server.shutdown()
