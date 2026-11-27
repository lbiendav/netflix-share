'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { WebSocketServer } = require('ws');

const PLAYER_DIR = path.join(__dirname, '..', 'player');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function tailscaleIp() {
  try {
    const out = execFileSync('tailscale', ['ip', '-4'], { timeout: 4000, encoding: 'utf8' });
    return out.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

function lanIp() {
  const nets = require('os').networkInterfaces();
  const candidates = [];
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) candidates.push(n.address);
    }
  }
  return candidates.find((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) || candidates.find((ip) => !ip.startsWith('169.254.')) || '127.0.0.1';
}

function makeToken() {
  return crypto.randomBytes(9).toString('base64url');
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
}

function createServer(options = {}) {
  const port = Number(options.port || process.env.PORT || 8090);
  const rooms = new Map();

  function room(token) {
    let r = rooms.get(token);
    if (!r) {
      r = { host: null, guest: null };
      rooms.set(token, r);
    }
    return r;
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    if (url.pathname.startsWith('/watch/')) {
      serveFile(res, path.join(PLAYER_DIR, 'index.html'));
      return;
    }
    if (url.pathname.startsWith('/player/')) {
      const rel = url.pathname.slice('/player/'.length).replace(/\.\.+/g, '');
      serveFile(res, path.join(PLAYER_DIR, rel));
      return;
    }
    res.writeHead(302, { location: '/' });
    res.end();
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://local');
    const token = url.searchParams.get('room') || '';
    const role = url.searchParams.get('role');
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token) || (role !== 'host' && role !== 'guest')) {
      ws.close(1008, 'bad room or role');
      return;
    }

    const r = room(token);
    const peerRole = role === 'host' ? 'guest' : 'host';
    const previous = r[role];
    if (previous && previous.readyState === 1) {
      try { previous.send(JSON.stringify({ type: 'replaced' })); } catch {}
      previous.close(1000, 'replaced');
    }
    r[role] = ws;

    const send = (sock, msg) => {
      if (sock && sock.readyState === 1) {
        try { sock.send(JSON.stringify(msg)); } catch {}
      }
    };

    send(ws, { type: 'hello', role, peerPresent: Boolean(r[peerRole]) });
    send(r[peerRole], { type: `${role}-joined` });

    ws.on('message', (data, isBinary) => {
      const peer = r[peerRole];
      if (peer && peer.readyState === 1) peer.send(data, { binary: isBinary });
    });

    ws.on('close', () => {
      if (r[role] !== ws) return;
      r[role] = null;
      send(r[peerRole], { type: `${role}-left` });
      if (!r.host && !r.guest) rooms.delete(token);
    });

    ws.on('error', () => {});
  });

  return {
    server,
    port,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '0.0.0.0', () => resolve(port));
      });
    },
    createRoom() {
      const token = makeToken();
      room(token);
      return token;
    },
    watchUrl(token) {
      return `http://${tailscaleIp() || lanIp()}:${port}/watch/${token}`;
    },
    close() {
      return new Promise((resolve) => {
        wss.close(() => server.close(() => resolve()));
      });
    },
  };
}

module.exports = { createServer };

if (require.main === module) {
  const app = createServer();
  app.listen().then(() => {
    const token = app.createRoom();
    console.log(`watchparty relay: http://127.0.0.1:${app.port}`);
    console.log(`guest page:       ${app.watchUrl(token)}`);
  });
}
