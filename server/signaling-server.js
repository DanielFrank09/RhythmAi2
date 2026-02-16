#!/usr/bin/env node
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 8888;
const wss = new WebSocketServer({ port: PORT });

// rooms: roomCode -> Set of clients
const rooms = new Map();

function makeId() {
  return Math.random().toString(36).slice(2, 9);
}

wss.on('connection', (ws) => {
  ws.id = makeId();
  ws.room = null;

  ws.on('message', (msg) => {
    let data;
    try { data = JSON.parse(msg); } catch (e) { return; }

    const { type, room, to, payload } = data;

    if (type === 'create') {
      const code = (Math.random().toString(36).slice(2, 8)).toUpperCase();
      ws.room = code;
      rooms.set(code, new Set([ws]));
      ws.send(JSON.stringify({ type: 'created', room: code, id: ws.id }));
      return;
    }

    if (type === 'join') {
      if (!rooms.has(room)) {
        ws.send(JSON.stringify({ type: 'error', message: 'Room not found' }));
        return;
      }
      ws.room = room;
      rooms.get(room).add(ws);
      // inform others
      for (const c of rooms.get(room)) {
        if (c !== ws) c.send(JSON.stringify({ type: 'peer-joined', id: ws.id }));
      }
      ws.send(JSON.stringify({ type: 'joined', room, id: ws.id }));
      return;
    }

    if (type === 'signal') {
      // forward to target
      if (!ws.room || !rooms.has(ws.room)) return;
      for (const c of rooms.get(ws.room)) {
        if (c.id === to) {
          c.send(JSON.stringify({ type: 'signal', from: ws.id, payload }));
          break;
        }
      }
      return;
    }

    if (type === 'list') {
      ws.send(JSON.stringify({ type: 'rooms', rooms: Array.from(rooms.keys()) }));
      return;
    }
  });

  ws.on('close', () => {
    if (ws.room && rooms.has(ws.room)) {
      const s = rooms.get(ws.room);
      s.delete(ws);
      for (const c of s) c.send(JSON.stringify({ type: 'peer-left', id: ws.id }));
      if (s.size === 0) rooms.delete(ws.room);
    }
  });
});

console.log('Signaling server listening on', PORT);
