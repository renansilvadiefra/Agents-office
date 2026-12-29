import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number.parseInt(process.env.PORT ?? '4800', 10) || 4800;
const OFFICE_TOKEN = process.env.OFFICE_TOKEN ?? '';
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
const STATE_FILE = path.join(DATA_DIR, 'office-state.json');

const MAX_MESSAGES = 40;
const HEARTBEAT_INTERVAL_MS = 30_000;
const VALID_ROLES = new Set(['gerente', 'infra', 'suporte', 'estagiario']);
const VALID_ZONES = new Set(['desk', 'warroom', 'rack', 'lounge']);

/** @type {Map<string, any>} */
const members = new Map();
/** @type {Array<any>} */
let messages = [];
/** @type {Map<WebSocket, { memberId: string | null, isAlive: boolean }>} */
const sessions = new Map();

function sanitizeText(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeRole(role, fallback = 'infra') {
  return typeof role === 'string' && VALID_ROLES.has(role) ? role : fallback;
}

function sanitizeZone(zone, fallback = 'desk') {
  return typeof zone === 'string' && VALID_ZONES.has(zone) ? zone : fallback;
}

function loadState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed.members)) {
      for (const m of parsed.members) {
        if (m && typeof m.id === 'string' && m.id.trim()) {
          members.set(m.id, {
            ...m,
            role: sanitizeRole(m.role),
            zone: sanitizeZone(m.zone),
            online: false,
            lastSeen: typeof m.lastSeen === 'number' ? m.lastSeen : Date.now(),
          });
        }
      }
    }

    if (Array.isArray(parsed.messages)) {
      messages = parsed.messages
        .filter((msg) => msg && typeof msg.text === 'string')
        .slice(-MAX_MESSAGES);
    }

    console.log(
      `[agy-office-hub] Estado carregado: ${members.size} membro(s), ${messages.length} mensagem(ns).`,
    );
  } catch (err) {
    console.error('[agy-office-hub] Falha ao carregar estado persistido:', err?.message || err);
  }
}

function persistState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload = JSON.stringify(
      {
        updatedAt: Date.now(),
        members: Array.from(members.values()),
        messages: messages.slice(-MAX_MESSAGES),
      },
      null,
      2,
    );
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, payload, 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.error('[agy-office-hub] Falha ao persistir estado:', err?.message || err);
  }
}

function getMembersList() {
  return Array.from(members.values()).sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return (b.lastSeen || 0) - (a.lastSeen || 0);
  });
}

function getOnlineCount() {
  let count = 0;
  for (const member of members.values()) {
    if (member.online) count += 1;
  }
  return count;
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastState() {
  const frame = JSON.stringify({
    type: 'office:state',
    members: getMembersList(),
    messages: messages.slice(-MAX_MESSAGES),
  });

  for (const [ws, session] of sessions.entries()) {
    if (session.memberId && ws.readyState === WebSocket.OPEN) {
      ws.send(frame);
    }
  }
}

function hasOtherActiveSession(memberId, excludeWs) {
  for (const [ws, session] of sessions.entries()) {
    if (ws !== excludeWs && session.memberId === memberId && ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

loadState();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/health') {
    const body = JSON.stringify({
      ok: true,
      onlineCount: getOnlineCount(),
      totalMembers: members.size,
      uptimeSec: Math.floor(process.uptime()),
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  sessions.set(ws, { memberId: null, isAlive: true });

  ws.on('pong', () => {
    const session = sessions.get(ws);
    if (session) session.isAlive = true;
  });

  ws.on('message', (rawData) => {
    let msg;
    try {
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      msg = JSON.parse(text);
    } catch {
      sendJson(ws, { type: 'error', error: 'Mensagem JSON inválida.' });
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    const session = sessions.get(ws);
    if (!session) return;

    if (msg.type === 'hello') {
      if (OFFICE_TOKEN && msg.token !== OFFICE_TOKEN) {
        sendJson(ws, { type: 'error', error: 'Token da sala inválido.' });
        ws.close(4001, 'Invalid token');
        return;
      }

      const incoming = msg.member;
      const memberId = sanitizeText(incoming?.id, 80);
      if (!memberId) {
        sendJson(ws, { type: 'error', error: 'Identificador de membro ausente.' });
        ws.close(4002, 'Invalid member');
        return;
      }

      const now = Date.now();
      const existing = members.get(memberId);

      const updatedMember = {
        id: memberId,
        displayName: sanitizeText(incoming.displayName, 40, existing?.displayName || 'Membro'),
        role: sanitizeRole(incoming.role, existing?.role || 'infra'),
        mascot: incoming.mascot ?? existing?.mascot ?? null,
        mood: typeof incoming.mood === 'string' ? incoming.mood : existing?.mood || 'idle',
        zone: sanitizeZone(incoming.zone, existing?.zone || 'desk'),
        activityText: sanitizeText(
          incoming.activityText,
          120,
          existing?.activityText || 'Disponível',
        ),
        ...(existing?.bubbleText ? { bubbleText: existing.bubbleText } : {}),
        ...(existing?.bubbleAt ? { bubbleAt: existing.bubbleAt } : {}),
        online: true,
        lastSeen: now,
      };

      members.set(memberId, updatedMember);
      session.memberId = memberId;
      persistState();
      broadcastState();
      return;
    }

    if (!session.memberId) {
      sendJson(ws, { type: 'error', error: 'Sessão não autenticada. Envie hello primeiro.' });
      return;
    }

    const member = members.get(session.memberId);
    if (!member) return;

    if (msg.type === 'presence:update') {
      if (typeof msg.mood === 'string' && msg.mood.trim()) {
        member.mood = msg.mood.trim().slice(0, 40);
      }
      if (msg.zone !== undefined) {
        member.zone = sanitizeZone(msg.zone, member.zone);
      }
      if (msg.activityText !== undefined) {
        member.activityText = sanitizeText(msg.activityText, 120, 'Disponível');
      }
      if (msg.mascot && typeof msg.mascot === 'object') {
        member.mascot = msg.mascot;
      }
      if (msg.displayName !== undefined) {
        member.displayName = sanitizeText(msg.displayName, 40, member.displayName);
      }
      if (msg.role !== undefined) {
        member.role = sanitizeRole(msg.role, member.role);
      }
      member.online = true;
      member.lastSeen = Date.now();
      broadcastState();
      return;
    }

    if (msg.type === 'office:chat') {
      const text = sanitizeText(msg.text, 280);
      if (!text) return;

      const now = Date.now();
      const kind = msg.kind === 'ping' ? 'ping' : 'chat';

      const roomMessage = {
        id: randomUUID(),
        fromId: member.id,
        fromName: member.displayName,
        fromRole: member.role,
        text,
        timestamp: now,
        kind,
      };

      messages.push(roomMessage);
      if (messages.length > MAX_MESSAGES) {
        messages = messages.slice(-MAX_MESSAGES);
      }

      member.bubbleText = text;
      member.bubbleAt = now;
      member.online = true;
      member.lastSeen = now;

      persistState();
      broadcastState();
    }
  });

  ws.on('close', () => {
    const session = sessions.get(ws);
    sessions.delete(ws);

    if (session?.memberId && !hasOtherActiveSession(session.memberId, ws)) {
      const member = members.get(session.memberId);
      if (member) {
        member.online = false;
        member.lastSeen = Date.now();
        persistState();
        broadcastState();
      }
    }
  });

  ws.on('error', (err) => {
    console.error('[agy-office-hub] Erro no WebSocket:', err?.message || err);
  });
});

const heartbeatTimer = setInterval(() => {
  for (const [ws, session] of sessions.entries()) {
    if (!session.isAlive) {
      ws.terminate();
      continue;
    }
    session.isAlive = false;
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }
}, HEARTBEAT_INTERVAL_MS);

heartbeatTimer.unref();

function shutdown(signal) {
  console.log(`[agy-office-hub] Encerrando (${signal})...`);
  clearInterval(heartbeatTimer);
  for (const member of members.values()) {
    member.online = false;
  }
  persistState();
  wss.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[agy-office-hub] Hub WebSocket ativo na porta ${PORT} (auth: ${OFFICE_TOKEN ? 'ativa' : 'desativada'}, data: ${DATA_DIR})`,
  );
});
