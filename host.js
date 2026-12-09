// host.js - the room server from server.js, run in the browser of whoever hosts the room.
// The room's PeerJS id is gilla-<code>. Everyone else in the room connects to that browser,
// and this code does what the Websim server used to do: joins, relay, modes, presence.
// It is server.js with the module exports removed; the functions are otherwise unchanged.

let HOST_ROOM = 'PUBLIC';
const connections = new Map();   // conn.id -> conn
const players = new Map();       // conn.id -> player
const playersById = new Map();   // player id -> player
let nextPlayerId = 1;
const RELAY_TYPES = new Set([
  'glass', 'door', 'splash', 'piece', 'cut', 'gore', 'grab', 'drop',
  'rip', 'tear', 'hit', 'challenge', 'morph', 'powers', 'mako', 'makoCaught',
  'cave', 'm32', 'stain', 'toolDrop', 'toolTake', 'knifeTake', 'doorBlow', 'mon'
]);
const clampText = (value, max, room) => room.censor(String(value ?? '')).trim().slice(0, max);
const colorValue = value => /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value).toLowerCase() : '#aaf0ff';
function playerName(conn, raw, room) {
  const proposed = clampText(raw || conn?.username || 'Gilla', 24, room) || 'Gilla';
  const official = String(conn?.username || '').trim();
  return /^APE[\s_-]*\d{3}$/i.test(proposed) && official && !/^(anonymous|guest)$/i.test(official)
    ? official.slice(0, 24) || proposed : proposed;
}
function roomCode(value) {
  const clean = String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28);
  return clean || 'PUBLIC';
}
const topicFor = code => 'gilla:' + code.toLowerCase();
function playerTitle(conn) {
  if (String(conn?.username || '').toLowerCase() === 'sasukevr') return 'ADMIN';
  if (conn?.isOwner && conn.showTitle) return 'OWNER';   // the owner's title only shows when they turn it on (Owner Title)
  if (conn?.booster && conn.showBoosterTitle) return 'BOOSTER';
  return String(conn?.username || '').toLowerCase() === 'dankyyt' ? 'OWNERS FRIEND' : '';
}
const PID = /^[0-9a-f]{32}$/;
function pidFor(raw, self) {   // a player's id: the one they sent, unless someone else here already has it
  const wanted = typeof raw === 'string' && PID.test(raw) ? raw : '';
  if (wanted && ![...players.values()].some(q => q !== self && q.pid === wanted)) return wanted;
  if (self && self.pid) return self.pid;
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
function publicPlayer(p) {
  return { id: p.id, pid: p.pid, name: p.name, color: p.color, lv: p.lv, cos: p.cos, muted: p.muted, morph: p.morph, inv: p.inv, giant: p.giant, mon: p.mon, title: playerTitle(p.conn) };
}
function roomPlayers(code, exceptConnId) {
  return [...players.values()].filter(p => p.room === code && p.connId !== exceptConnId);
}
const modeRooms = new Map();
function getModeRoom(code) {
  if (!modeRooms.has(code)) modeRooms.set(code, {
    monster: { phase: 0, map: -1, round: 0, votesBy: {}, members: {}, enough: false, monster: 0, players: {}, winner: 0, turns: [], voteEndsAt: 0, phaseEndsAt: 0, huntEndsAt: 0, overEndsAt: 0, voteLastBroadcast: 0 },
    splash: { phase: 0, map: -1, round: 0, starts: 0, votesBy: {}, members: {}, states: {}, spots: [], layouts: 0, sink: {}, voteEndsAt: 0, phaseEndsAt: 0, huntEndsAt: 0, overEndsAt: 0, voteLastBroadcast: 0 },
  });
  return modeRooms.get(code);
}
function modeParticipants(code, kind) {
  const state = getModeRoom(code)[kind], here = roomPlayers(code), active = new Set(here.map(p => p.id));
  for (const id of Object.keys(state.members)) if (!active.has(+id)) delete state.members[id];
  for (const id of Object.keys(state.votesBy)) if (!active.has(+id)) delete state.votesBy[id];
  return here.filter(p => state.members[p.id]).map(p => p.id);
}
function modeMessage(code, kind) {
  const roomPlayersHere = roomPlayers(code), participants = modeParticipants(code, kind), active = new Set(roomPlayersHere.map(p => p.id)), state = getModeRoom(code)[kind], now = Date.now();
  for (const id of Object.keys(state.votesBy)) if (!active.has(+id)) delete state.votesBy[id];
  const votes = [0, 0, 0];
  for (const selected of Object.values(state.votesBy)) if (Number.isInteger(selected) && selected >= 0 && selected < votes.length) votes[selected]++;
  return { t: 'mode', m: kind, ...state, sink: kind === 'splash' ? Object.fromEntries(Object.entries(state.sink || {}).map(([i, at]) => [i, Math.max(0, now - at)])) : undefined, votes, votesBy: { ...state.votesBy }, enough: kind === 'monster' ? participants.length >= 2 : participants.length >= 1, who: roomPlayersHere.map(p => p.id),
    voteLeft: state.phase === 0 && state.voteEndsAt ? Math.max(1, state.voteEndsAt - now) : 0,
    huntLeft: state.huntEndsAt ? Math.max(1, state.huntEndsAt - now) : 0,
    overLeft: state.overEndsAt ? Math.max(1, state.overEndsAt - now) : 0,
    phaseLeft: state.phaseEndsAt ? Math.max(1, state.phaseEndsAt - now) : 0 };
}
function bestMap(state) {
  const votes = [0, 0, 0];
  for (const selected of Object.values(state.votesBy)) if (Number.isInteger(selected) && selected >= 0 && selected < 3) votes[selected]++;
  const high = Math.max(...votes), tied = votes.map((v, i) => v === high ? i : -1).filter(i => i >= 0);
  return tied[Math.floor(Math.random() * tied.length)] ?? 0;
}
function resetMode(state, keepRound = false) {
  Object.assign(state, { phase: 0, map: -1, round: keepRound ? state.round : 0, winner: 0, monster: 0, players: {}, states: {}, members: {}, votesBy: {}, voteEndsAt: 0, phaseEndsAt: 0, huntEndsAt: 0, overEndsAt: 0, voteLastBroadcast: 0 });
}
function startMode(code, kind, now) {
  const state = getModeRoom(code)[kind], roster = modeParticipants(code, kind).sort((a, b) => a - b);
  if (kind === 'monster' && roster.length < 2) { state.voteEndsAt = 0; state.voteLastBroadcast = 0; return false; }
  state.map = bestMap(state); state.votesBy = {}; state.winner = 0;
  if (kind === 'splash') { state.layouts = (state.layouts || 0) + 1; state.spots = []; state.sink = {}; }
  if (kind === 'monster') {
    state.phase = 1; state.round = (state.round || 0) + 1; state.monster = roster[Math.floor(Math.random() * roster.length)];
    state.players = Object.fromEntries(roster.map(id => [id, id === state.monster ? 3 : 1]));
    state.huntEndsAt = now + 120000; state.overEndsAt = 0; state.phaseEndsAt = 0; state.voteEndsAt = 0;
  } else {
    state.phase = 1; state.round = 1; state.starts = (state.starts || 0) + 1;
    state.states = Object.fromEntries(roster.map(id => [id, 1]));
    state.phaseEndsAt = now + 5000; state.huntEndsAt = state.overEndsAt = state.voteEndsAt = 0;
  }
  return true;
}
function advanceSplashRound(state, now) {
  const survivors = Object.keys(state.states).filter(id => state.states[id] === 2);
  if (survivors.length && state.round < 7) {
    state.round++; state.starts = (state.starts || 0) + 1; state.sink = {};
    state.states = Object.fromEntries(survivors.map(id => [id, 1])); state.phase = 1; state.phaseEndsAt = now + 5000;
  } else { state.phase = 4; state.phaseEndsAt = now + 10000; }
}
function finishMonster(code, winner, now) {
  const state = getModeRoom(code).monster;
  if (state.phase !== 1) return;
  state.phase = 2; state.winner = winner; state.huntEndsAt = 0; state.overEndsAt = now + 10000;
}
function publishModes(code, realtimeRoom) {
  const count = roomPlayers(code).length;
  if (!count) { modeRooms.delete(code); return; }
  const now = Date.now(), modes = getModeRoom(code);
  for (const kind of ['monster', 'splash']) {
    const state = modes[kind];
    const eligible = modeParticipants(code, kind).length, enough = kind === 'monster' ? eligible >= 2 : eligible >= 1;
    if (state.phase === 0 && enough && !state.voteEndsAt) { state.voteEndsAt = now + 20000; state.voteLastBroadcast = 0; }
    else if (state.phase === 0 && !enough) { state.voteEndsAt = 0; state.voteLastBroadcast = 0; }
    realtimeRoom.publish(topicFor(code), modeMessage(code, kind));
  }
}
function tickModes(code, realtimeRoom, now) {
  const modes = getModeRoom(code), count = roomPlayers(code).length;
  if (!count) { modeRooms.delete(code); return; }
  for (const kind of ['monster', 'splash']) {
    const s = modes[kind]; let changed = false;
    if (s.phase === 0) {
      const eligible = modeParticipants(code, kind).length, enough = kind === 'monster' ? eligible >= 2 : eligible >= 1;
      if (!enough && s.voteEndsAt) { s.voteEndsAt = 0; s.voteLastBroadcast = 0; changed = true; }
      else if (enough && !s.voteEndsAt) { s.voteEndsAt = now + 20000; s.voteLastBroadcast = 0; changed = true; }
      if (enough && s.voteEndsAt && now >= s.voteEndsAt) { startMode(code, kind, now); changed = true; }
    } else if (kind === 'monster' && s.phase === 1 && s.huntEndsAt && now >= s.huntEndsAt) { finishMonster(code, 2, now); changed = true; }
    else if (kind === 'monster' && s.phase === 2 && s.overEndsAt && now >= s.overEndsAt) { resetMode(s, true); changed = true; }
    else if (kind === 'splash' && s.phase === 1 && s.phaseEndsAt && now >= s.phaseEndsAt) {
      s.phase = 2; s.phaseEndsAt = now + Math.max(40, 90 - 10 * Math.max(s.round - 1, 0)) * 1000; changed = true;
    } else if (kind === 'splash' && s.phase === 2 && s.phaseEndsAt && now >= s.phaseEndsAt) {
      for (const id of Object.keys(s.states)) if (s.states[id] === 1) s.states[id] = 3;
      s.phase = 3; s.phaseEndsAt = now + 5000; changed = true;
    } else if (kind === 'splash' && s.phase === 3 && s.phaseEndsAt && now >= s.phaseEndsAt) {
      advanceSplashRound(s, now);
      changed = true;
    } else if (kind === 'splash' && s.phase === 4 && s.phaseEndsAt && now >= s.phaseEndsAt) { resetMode(s); changed = true; }
    if (changed || (s.phase === 0 && s.voteEndsAt && now - s.voteLastBroadcast >= 1000)) {
      s.voteLastBroadcast = now;
      realtimeRoom.publish(topicFor(code), modeMessage(code, kind));
    }
  }
}
function presence(room) {
  const counts = new Map();
  for (const p of players.values()) if (p.room === 'PUBLIC') counts.set(p.room, (counts.get(p.room) || 0) + 1);
  const rooms = [...counts].map(([name, count]) => [name, count]).sort((a, b) => b[1] - a[1]);
  return { t: 'pong', online: players.size, rooms, max: 10 };
}
function validState(s) {
  if (!s || typeof s !== 'object') return false;
  for (const key of ['h', 'l', 'r']) {
    const v = s[key];
    if (!Array.isArray(v) || v.length !== 7 || !v.every(n => Number.isFinite(n) && Math.abs(n) <= 10000)) return false;
  }
  return true;
}
function sendWelcome(conn, p) {
  const peers = roomPlayers(p.room, conn.id).map(peer => ({ ...publicPlayer(peer), s: peer.lastState || null, dead: !!peer.lastDeath, lastDeath: peer.lastDeath || null }));
  conn.send({ t: 'welcome', id: p.id, room: p.room, name: p.name, isPublic: p.room === 'PUBLIC', title: playerTitle(conn), peers });
  conn.send(presence());
}
function joinPlayer(conn, input, room) {
  const old = players.get(conn.id);
  const code = roomCode(input.room ?? old?.room);
  if ((!old || old.room !== code) && roomPlayers(code, conn.id).length >= 10) {
    conn.send({ t: 'error', msg: 'ROOM FULL' });
    conn.close(4001, 'Room full');
    return;
  }
  const oldTopic = old?.topic, oldRoom = old?.room;
  const topic = topicFor(code);
  if (old && old.room !== code) {
    room.publish(old.topic, { t: 'leave', id: old.id }, { except: [conn.id] });
    conn.unsubscribe(old.topic);
  }
  const isNew = !old;
  const p = old || { id: nextPlayerId++, connId: conn.id, conn, joinedAt: Date.now(), room: code, topic, stateAt: 0, msgAt: 0, msgCount: 0 };
  if (isNew && nextPlayerId > 2147480000) nextPlayerId = 1;
  p.conn = conn;
  p.pid = pidFor(input.pid, p);
  conn.isOwner = OWNER_PIDS.has(p.pid);
  if (conn.isOwner) conn.send({ t: 'owner', on: true, role: 'owner' });
  if (NO_MODS.has(p.pid)) conn.send({ t: 'noMods', on: true });
  if (oldRoom && oldRoom !== code) { p.lastState = null; p.lastDeath = null; }
  p.room = code;
  p.topic = topic;
  p.name = playerName(conn, input.name || conn.username || 'Gilla', room);
  p.color = colorValue(input.color);
  p.lv = Math.max(1, Math.min(9999, Math.floor(Number(input.lv) || 1)));
  p.cos = Array.isArray(input.cos) ? input.cos.slice(0, 9).map(n => Number.isFinite(Number(n)) ? Math.max(0, Math.min(999999, Math.floor(Number(n)))) : 0) : [];
  p.muted = !!p.muted;
  p.morph = '';
  p.inv = false;
  p.giant = false;
  p.mon = 'Grinner';
  players.set(conn.id, p);
  playersById.set(p.id, p);
  if (!old || oldTopic !== topic) conn.subscribe(topic);
  sendWelcome(conn, p);
  if (isNew || oldTopic !== topic) room.publish(topic, { t: 'join', ...publicPlayer(p) }, { except: [conn.id] });
  else room.publish(topic, { t: 'profile', id: p.id, name: p.name, color: p.color, lv: p.lv, cos: p.cos, mon: p.mon, title: playerTitle(p.conn) }, { except: [conn.id] });
  if (oldRoom && oldRoom !== code) publishModes(oldRoom, room);
  publishModes(code, room);
}
function leavePlayer(conn, room) {
  const p = players.get(conn.id);
  if (!p) return;
  room.publish(p.topic, { t: 'leave', id: p.id }, { except: [conn.id] });
  players.delete(conn.id);
  playersById.delete(p.id);
  const modes = getModeRoom(p.room), now = Date.now();
  for (const kind of ['monster', 'splash']) { delete modes[kind].members[p.id]; delete modes[kind].votesBy[p.id]; }
  const monster = modes.monster, role = monster.players[p.id];
  if (monster.phase === 1 && role !== undefined) {
    delete monster.players[p.id];
    if (role === 3) finishMonster(p.room, 1, now);
    else if (role === 1 && !Object.values(monster.players).some(v => v === 1)) finishMonster(p.room, 1, now);
  }
  const splash = modes.splash; delete splash.states[p.id];
  if (splash.phase === 2) { const outcomes = Object.values(splash.states); if (outcomes.length && outcomes.every(v => v === 2 || v === 3 || v === 4)) advanceSplashRound(splash, now); }
  publishModes(p.room, room);
}


const room = {
  tickMs: 1000,
  async onTick(realtimeRoom) {
    const now = Date.now(), counts = new Map();
    for (const p of players.values()) counts.set(p.room, (counts.get(p.room) || 0) + 1);
    for (const [code] of modeRooms) if (counts.get(code)) tickModes(code, realtimeRoom, now);
  },
  onWarning() {
    const roomCounts = Object.create(null);
    for (const p of players.values()) roomCounts[p.room] = (roomCounts[p.room] || 0) + 1;
    return { connectedSockets: connections.size, activePlayers: players.size, roomCounts };
  },
  async onConnect(conn) {
    connections.set(conn.id, conn);
  },
  async onMessage(conn, message, realtimeRoom) {
    // Keep oversized client payloads out of the realtime isolate before parsing; normal game/RTC packets are far smaller.
    if (typeof message === 'string' && message.length > 50000) return;
    let input;
    try { input = typeof message === 'string' ? JSON.parse(message) : message; } catch { return; }
    if (!input || typeof input !== 'object' || typeof input.t !== 'string') return;
    if (input.t === 'hello') {
      joinPlayer(conn, input, realtimeRoom);
      return;
    }
    const p = players.get(conn.id);
    if (!p) return;
    if (input.t === 'room') {
      joinPlayer(conn, { ...input, ...publicPlayer(p), room: input.room }, realtimeRoom);
      return;
    }
    if (input.t === 'ping') {
      conn.send(presence());
      return;
    }
    const now = Date.now();
    if (now - p.msgAt >= 1000) { p.msgAt = now; p.msgCount = 0; }
    if (++p.msgCount > 70) return;
    if (input.t === 'modeJoin' || input.t === 'modeLeave') {
      const kind = input.m; if (kind !== 'monster' && kind !== 'splash') return;
      const state = getModeRoom(p.room)[kind]; if (state.phase !== 0) return;
      if (input.t === 'modeJoin') state.members[p.id] = true;
      else { delete state.members[p.id]; delete state.votesBy[p.id]; }
      publishModes(p.room, realtimeRoom);
      return;
    }
    if (input.t === 'stood') {
      const s = getModeRoom(p.room).splash, i = Number(input.i);
      if (s.phase !== 2 || s.round < 2 || s.states[p.id] !== 1 || !Number.isInteger(i) || i < 0 || i > 500) return;
      if (s.sink[i] === undefined) { s.sink[i] = Date.now(); realtimeRoom.publish(p.topic, { t: 'sink', i, age: 0 }); }
      return;
    }
    if (input.t === 'vote') {
      const kind = input.m, map = Number(input.map);
      if ((kind !== 'monster' && kind !== 'splash') || !Number.isInteger(map) || map < 0 || map > 2) return;
      const state = getModeRoom(p.room)[kind];
      if (state.phase !== 0) return;
      state.members[p.id] = true; state.votesBy[p.id] = map;
      publishModes(p.room, realtimeRoom);
      return;
    }
    if (input.t === 'rtc') {
      const target = playersById.get(Number(input.to)), data = input.data;
      if (!target || target.room !== p.room || !data || typeof data !== 'object' || Array.isArray(data)) return;
      // RTC only relays these small, known signaling shapes; avoid serializing arbitrary nested client objects here.
      const d = data.description, c = data.candidate;
      const validDescription = d && typeof d === 'object' && typeof d.sdp === 'string' && d.sdp.length <= 42000 && ['offer', 'answer', 'pranswer', 'rollback'].includes(d.type);
      const validCandidate = c && typeof c === 'object' && typeof c.candidate === 'string' && c.candidate.length <= 2000;
      if (!validDescription && !validCandidate) return;
      target.conn.send({ t: 'rtc', from: p.id, data });
      return;
    }
    if (input.t === 'state') {
      if (!validState(input.s) || now - p.stateAt < 95) return;
      p.stateAt = now; p.lastState = input.s;
      realtimeRoom.publish(p.topic, { t: 'state', id: p.id, s: input.s }, { except: [conn.id] });
      return;
    }
    if (input.t === 'through' || input.t === 'died') {
      const s = getModeRoom(p.room).splash;
      if (s.phase !== 2 || s.states[p.id] !== 1) return;
      s.states[p.id] = input.t === 'through' ? 2 : 4;
      const outcomes = Object.values(s.states);
      if (outcomes.length && outcomes.every(v => v === 2 || v === 3 || v === 4)) advanceSplashRound(s, now);
      realtimeRoom.publish(p.topic, modeMessage(p.room, 'splash'));
      return;
    }
    if (input.t === 'dead') {
      const s = getModeRoom(p.room).monster;
      if (s.phase !== 1) return;
      if (s.players[p.id] === 3) finishMonster(p.room, 2, now);
      else if (s.players[p.id] === 1) {
        s.players[p.id] = 2;
        if (!Object.values(s.players).some(role => role === 1)) finishMonster(p.room, 1, now);
      }
      realtimeRoom.publish(p.topic, modeMessage(p.room, 'monster'));
      return;
    }
    if (input.t === 'profile') {
      const requestedName = clampText(input.name || p.name, 24, realtimeRoom) || 'Gilla';
      p.name = playerName(conn, requestedName, realtimeRoom);
      if (p.name !== requestedName) conn.send({ t: 'name', name: p.name, msg: 'USE YOUR WEB SIM NAME' });
      p.color = colorValue(input.color || p.color);
      p.lv = Math.max(1, Math.min(9999, Math.floor(Number(input.lv) || p.lv)));
      if (Array.isArray(input.cos)) p.cos = input.cos.slice(0, 9).map(n => Number.isFinite(Number(n)) ? Math.max(0, Math.min(999999, Math.floor(Number(n)))) : 0);
      p.mon = typeof input.mon === 'string' ? input.mon.slice(0, 32) : p.mon;
      realtimeRoom.publish(p.topic, { t: 'profile', id: p.id, name: p.name, color: p.color, lv: p.lv, cos: p.cos, mon: p.mon, title: playerTitle(conn) }, { except: [conn.id] });
      return;
    }
    if (input.t === 'mute') {
      p.muted = !!input.muted;
      realtimeRoom.publish(p.topic, { t: 'mute', id: p.id, muted: p.muted }, { except: [conn.id] });
      return;
    }
    if (input.t === 'morph' || input.t === 'powers' || input.t === 'mako' || input.t === 'makoCaught') {
      if (input.t === 'morph') p.morph = typeof input.k === 'string' ? input.k : '';   // so players who join later see it
      const msg = { ...input, id: p.id, from: p.id };
      if (JSON.stringify(msg).length <= 45000) realtimeRoom.publish(p.topic, msg, { except: [conn.id] });
      return;
    }
    if (!RELAY_TYPES.has(input.t)) return;
    if (input.t === 'gore') {
      if (input.k === 'die') p.lastDeath = { k: 'die', how: String(input.how || ''), cut: input.cut || null, gap: Number(input.gap) || 0, v: input.v || null, key: String(input.key || ('d' + p.id)), seed: input.seed | 0, hd: input.hd || null, at: input.at || null };
      else if (input.k === 'alive') p.lastDeath = null;
      const relay = { ...input, id: p.id, from: p.id };
      if (JSON.stringify(relay).length <= 45000) realtimeRoom.publish(p.topic, relay, { except: [conn.id] });
      return;
    }
    const relay = { ...input, from: p.id };
    if (JSON.stringify(relay).length > 45000) return;
    realtimeRoom.publish(p.topic, relay, { except: [conn.id] });
  },
  async onClose(conn, realtimeRoom) {
    connections.delete(conn.id);
    leavePlayer(conn, realtimeRoom);
  },
};

// ---- the wiring that replaces the Websim room: a publish goes to every connection on that topic
const realtimeRoom = {
  censor: value => String(value ?? ''),
  publish(topic, message, options = {}) {
    const except = new Set(options.except || []);
    for (const conn of connections.values()) if (conn.topics.has(topic) && !except.has(conn.id)) conn.send(message);
  },
};

function makeConn(id, send, close) {
  return {
    id, username: '', isOwner: false, dead: false, topics: new Set(),
    grants: new Set(), givenTo: [], bannedByMe: new Set(), givenOwner: new Set(), cheesed: new Set(), frozen: new Set(), boosted: new Set(),
    send(message) { if (!this.dead) send(message); },
    subscribe(topic) { this.topics.add(topic); },
    unsubscribe(topic) { this.topics.delete(topic); },
    close(code, reason) { if (this.dead) return; this.dead = true; close(code, reason); },
  };
}

let nextConnId = 1;

// ---- the owner. These player ids (see the PLAYER ID page) get the owner menu; only their connections may send owner actions.
const OWNER_PIDS = new Set(['123b9763e8c33880bcfe63f24e15f2cf']);
const OWNER_ONLY = new Set(['eventStart', 'eventStop', 'massacreCut', 'mayhemHit', 'mods']);
const isOwnerType = t => t.startsWith('owner') || OWNER_ONLY.has(t);
const BANNED = new Set();     // player ids the owner banned from this room
const NO_MODS = new Set();    // player ids whose mod menu the owner took away

const GIVE_KINDS = ['kickHammer', 'banHammer', 'deathHammer', 'knife', 'pistol', 'shotgun'];
const HAMMER_OF = { ownerBan: 'banHammer', ownerKick: 'kickHammer', ownerDeath: 'deathHammer', ownerFreezeHammer: 'freezeHammer' };

// The owner's toggles on another player (ownerGrant): kick, ban, owner status, or a tool.
function ownerGrantAction(conn, input) {
  const me = players.get(conn.id);
  const target = playersById.get(Number(input.id));
  if (!me || !target || target === me) return;
  const on = !!input.on, what = input.what;
  if (what === 'kick') { target.conn.send({ t: 'kicked', by: me.name }); target.conn.close(4001, 'kicked'); return; }
  if (what === 'ban') {
    if (on) { BANNED.add(target.pid); conn.bannedByMe.add(target.pid); target.conn.send({ t: 'banned', why: 'BANNED BY THE OWNER' }); target.conn.close(4003, 'banned'); }
    else { BANNED.delete(target.pid); conn.bannedByMe.delete(target.pid); }
    return;
  }
  if (what === 'owner') {
    target.conn.isOwner = on;
    if (on) { conn.givenOwner.add(target.conn); target.conn.send({ t: 'owner', on: true, role: 'owner' }); }
    else { conn.givenOwner.delete(target.conn); target.conn.send({ t: 'owner', on: false }); }
    return;
  }
  if (what === 'booster') {   // the booster menu: the owner gives it, and it goes when the owner leaves
    target.conn.booster = on; if (!on) target.conn.showBoosterTitle = false;
    if (on) conn.boosted.add(target.conn); else conn.boosted.delete(target.conn);
    target.conn.send({ t: 'grant', kind: 'booster', on });
    realtimeRoom.publish(target.topic, { t: 'profile', id: target.id, name: target.name, color: target.color, lv: target.lv, cos: target.cos, mon: target.mon, title: playerTitle(target.conn) });
    return;
  }
  if (what === 'freeze') {   // held until the owner turns it off
    if (on) conn.frozen.add(target); else conn.frozen.delete(target);
    realtimeRoom.publish(me.topic, { t: 'freeze', id: target.id, hold: on, off: !on });
    return;
  }
  if (what === 'cheese') {
    target.conn.send({ t: 'grant', kind: 'cheese', on });
    if (on) conn.cheesed.add(target.conn); else conn.cheesed.delete(target.conn);
    target.morph = on ? 'Cheesepulled' : '';
    realtimeRoom.publish(me.topic, { t: 'morph', id: target.id, k: target.morph, from: target.id });   // everyone sees it, not just the target
    return;
  }
  if (!GIVE_KINDS.includes(what)) return;
  if (on) { target.conn.grants.add(what); conn.givenTo.push({ conn: target.conn, kind: what }); }
  else { target.conn.grants.delete(what); conn.givenTo = conn.givenTo.filter(g => !(g.conn === target.conn && g.kind === what)); }
  target.conn.send({ t: 'grant', kind: what, on });
}
// The owner left: everything they turned on goes away.
function revokeOwnerGrants(conn) {
  for (const pid of conn.bannedByMe) BANNED.delete(pid);
  for (const g of conn.givenTo) { g.conn.grants.delete(g.kind); if (!g.conn.dead) g.conn.send({ t: 'grant', kind: g.kind, on: false }); }
  for (const t of conn.givenOwner) { t.isOwner = false; if (!t.dead) t.send({ t: 'owner', on: false }); }
  for (const t of conn.cheesed) {
    if (!t.dead) t.send({ t: 'grant', kind: 'cheese', on: false });
    const pl = players.get(t.id);
    if (pl) { pl.morph = ''; realtimeRoom.publish(pl.topic, { t: 'morph', id: pl.id, k: '', from: pl.id }); }
  }
  for (const t of conn.frozen) realtimeRoom.publish(t.topic, { t: 'freeze', id: t.id, off: true });
  conn.frozen.clear();
  for (const t of conn.boosted) {
    t.booster = false; t.showBoosterTitle = false;
    if (!t.dead) t.send({ t: 'grant', kind: 'booster', on: false });
    const pl = players.get(t.id);
    if (pl) realtimeRoom.publish(pl.topic, { t: 'profile', id: pl.id, name: pl.name, color: pl.color, lv: pl.lv, cos: pl.cos, mon: pl.mon, title: playerTitle(t) });
  }
  conn.boosted.clear();
  conn.givenTo = []; conn.bannedByMe.clear(); conn.givenOwner.clear(); conn.cheesed.clear();
}

// ---- Freeze Tag: two teams. A freeze hit freezes someone on the other team; a teammate hits them again to unfreeze.
// When everyone on one team is frozen at the same time, that team loses: the round ends and everyone unfreezes.
// The round also ends when the time runs out (the team with more people free wins).
const FT_ROUND_MS = 180000, FT_BREAK_MS = 6000;
const FT = { players: new Map(), phase: 'wait', endsAt: 0, nextAt: 0 };   // players: player id -> { team, frozen }
const ftTopic = () => topicFor(HOST_ROOM);
function ftPublish() {
  realtimeRoom.publish(ftTopic(), { t: 'ftState', phase: FT.phase, endsAt: FT.endsAt, teams: [...FT.players].map(([id, e]) => ({ id, team: e.team, frozen: e.frozen })) });
}
function ftFreeze(target, on) {
  const e = FT.players.get(target.id); if (!e) return;
  e.frozen = on;
  realtimeRoom.publish(ftTopic(), on ? { t: 'freeze', id: target.id, hold: true, off: false } : { t: 'freeze', id: target.id, off: true });
}
function ftJoin(p) {
  if (FT.players.has(p.id)) return;
  const count = team => [...FT.players.values()].filter(e => e.team === team).length;
  FT.players.set(p.id, { team: count('A') <= count('B') ? 'A' : 'B', frozen: false });
  ftPublish();
}
function ftLeave(p) {
  if (!p || !FT.players.has(p.id)) return;
  FT.players.delete(p.id);
  ftPublish();
  if (FT.phase === 'play') ftCheckEnd();
}
function ftStart(now) {
  FT.phase = 'play'; FT.endsAt = now + FT_ROUND_MS;
  for (const [id, e] of FT.players) if (e.frozen) ftFreeze({ id }, false);
  for (const e of FT.players.values()) e.frozen = false;
  realtimeRoom.publish(ftTopic(), { t: 'ftRound', start: true });
  ftPublish();
}
function ftEnd(winner) {
  FT.phase = 'wait'; FT.nextAt = Date.now() + FT_BREAK_MS;
  for (const [id, e] of FT.players) if (e.frozen) ftFreeze({ id }, false);
  realtimeRoom.publish(ftTopic(), { t: 'ftEnd', winner });
  ftPublish();
}
function ftCheckEnd() {   // a whole team frozen at once, or one team has nobody left
  const teams = { A: [], B: [] };
  for (const e of FT.players.values()) teams[e.team].push(e);
  for (const team of ['A', 'B']) {
    if (teams[team].length && teams[team].every(e => e.frozen)) return ftEnd(team === 'A' ? 'B' : 'A');
  }
  if (!teams.A.length || !teams.B.length) ftEnd(teams.A.length ? 'A' : teams.B.length ? 'B' : null);
}
function ftHit(attacker, target) {   // from a freeze hammer
  if (FT.phase !== 'play' || !attacker || !target || attacker === target) return;
  const a = FT.players.get(attacker.id), t = FT.players.get(target.id);
  if (!a || !t || a.frozen) return;
  if (a.team === t.team) { if (t.frozen) ftFreeze(target, false); }   // a teammate unfreezes
  else if (!t.frozen) ftFreeze(target, true);
  ftCheckEnd();
}
function ftTick(now) {   // the round's clock, and the start of the next round
  if (FT.phase === 'play' && now >= FT.endsAt) {
    const free = { A: 0, B: 0 };
    for (const e of FT.players.values()) if (!e.frozen) free[e.team]++;
    return ftEnd(free.A > free.B ? 'A' : free.B > free.A ? 'B' : null);
  }
  if (FT.phase === 'wait' && now >= FT.nextAt) {
    const teams = new Set([...FT.players.values()].map(e => e.team));
    if (teams.size === 2) ftStart(now);
  }
}

// What an owner action does. Targets are found by their room id (input.id); the message goes to everyone unless it is for the target alone.
function ownerAction(conn, input) {
  const me = players.get(conn.id);
  if (!me) return;
  const target = playersById.get(Number(input.id));
  const to = message => { if (target) target.conn.send(message); };
  const all = message => realtimeRoom.publish(me.topic, message);
  switch (input.t) {
    case 'ownerKick':
      if (target) { all({ t: 'kickSfx' }); to({ t: 'kicked', by: me.name }); target.conn.close(4001, 'kicked'); }
      break;
    case 'ownerBan':
      if (target) { BANNED.add(target.pid); to({ t: 'banned', why: String(input.why || 'BANNED BY THE OWNER').slice(0, 60) }); target.conn.close(4003, 'banned'); }
      break;
    case 'ownerNoMods':
      if (target) {
        const on = !NO_MODS.has(target.pid);
        if (on) NO_MODS.add(target.pid); else NO_MODS.delete(target.pid);
        to({ t: 'noMods', on });
      }
      break;
    case 'ownerFreeze': all({ t: 'freeze', id: target && target.id, s: 6 }); break;
    case 'ownerTk': all({ t: 'tk', id: target && target.id, on: input.on, by: me.id, v: input.v }); break;
    case 'ownerTkPos': all({ t: 'tkPos', id: target && target.id, p: input.p }); break;
    case 'ownerHit': all({ t: 'hit', id: target && target.id, v: input.v, at: input.at, from: me.id }); break;
    case 'ownerDeath': all({ t: 'smite', id: target && target.id }); break;
    case 'ownerTitle': {   // the owner's own title: off until they turn it on
      me.conn.showTitle = !!input.on;
      realtimeRoom.publish(me.topic, { t: 'profile', id: me.id, name: me.name, color: me.color, lv: me.lv, cos: me.cos, mon: me.mon, title: playerTitle(me.conn) }, { except: [conn.id] });
      break;
    }
    case 'ownerFakeBan': if (target) all({ t: 'fakeBan', id: target.id, sec: 10 }); break;   // everyone sees them go invisible for 10 seconds
    case 'ownerFreezeHammer':   // a hit freezes them; the next hit lets them go
      if (!target) break;
      if (conn.frozen.has(target)) { conn.frozen.delete(target); all({ t: 'freeze', id: target.id, off: true }); }
      else { conn.frozen.add(target); all({ t: 'freeze', id: target.id, hold: true, off: false }); }
      break;
    case 'ownerCut': all({ t: 'cutYou', id: target && target.id, at: input.at, v: input.v, n: input.n }); break;
    case 'ownerTool': all({ t: 'ownerTool', id: me.id, tool: input.tool, left: input.left }); break;
    case 'eventStart': all({ t: 'event', kind: String(input.kind || ''), left: Math.max(0, Number(input.minutes) || 0) * 60000, by: me.name }); break;
    case 'eventStop': all({ t: 'event', kind: '', left: 0, by: '' }); break;
    default: all({ ...input, from: me.id });   // mods, massacreCut, mayhemHit: passed on to the room
  }
}

// Starts hosting `code`. deliverLocal(message) gets the messages for the host's own player.
// Returns { acceptRemote(dataConnection), fromLocal(message), close() }.
export function createRoomHost(code, deliverLocal) {
  connections.clear(); players.clear(); playersById.clear(); modeRooms.clear(); nextPlayerId = 1;
  FT.players.clear(); FT.phase = 'wait'; FT.nextAt = Date.now() + FT_BREAK_MS;
  HOST_ROOM = code;
  const ticker = setInterval(() => {
    try { room.onTick(realtimeRoom); ftTick(Date.now()); } catch (error) { console.error('room tick', error); }
  }, room.tickMs);

  const local = makeConn(0, message => deliverLocal(message), () => { });
  room.onConnect(local);

  function receive(conn, raw) {
    let input = raw;
    if (typeof raw === 'string') {
      if (raw.length > 50000) return;
      try { input = JSON.parse(raw); } catch { return; }
    }
    if (!input || typeof input !== 'object' || typeof input.t !== 'string') return;
    if (input.t === 'room') return;                       // room switches are handled by the guest by reconnecting
    if (input.t === 'ftJoin' || input.t === 'ftLeave' || input.t === 'ftHit') {
      const me = players.get(conn.id);
      if (input.t === 'ftJoin' && me) ftJoin(me);
      else if (input.t === 'ftLeave' && me) ftLeave(me);
      else if (input.t === 'ftHit' && me) ftHit(me, playersById.get(Number(input.id)));
      return;
    }
    if (input.t === 'hello' && BANNED.has(String(input.pid || ''))) { conn.send({ t: 'banned', why: 'BANNED BY THE OWNER' }); conn.close(4003, 'banned'); return; }
    if (input.t === 'boosterTitle') {   // the booster's title: shown only while they have it on
      if (conn.booster || conn.isOwner) {
        const me = players.get(conn.id);
        if (me) { conn.showBoosterTitle = !!input.on; realtimeRoom.publish(me.topic, { t: 'profile', id: me.id, name: me.name, color: me.color, lv: me.lv, cos: me.cos, mon: me.mon, title: playerTitle(conn) }); }
      }
      return;
    }
    if (input.t === 'ownerGrant') { if (conn.isOwner) ownerGrantAction(conn, input); return; }
    if (isOwnerType(input.t)) {
      const allowed = conn.isOwner || (HAMMER_OF[input.t] && conn.grants.has(HAMMER_OF[input.t]))
        || (input.t === 'ownerCut' && conn.grants.has('knife')) || (input.t === 'ownerTool' && conn.grants.size > 0) || (input.t === 'ownerFakeBan' && conn.booster);
      if (allowed) ownerAction(conn, input);
      return;
    }
    if (input.t === 'hello') input = { ...input, room: HOST_ROOM };   // this host only serves its own room
    if (input.t === 'hello' && HOST_ROOM.endsWith('-FREEZE')) Promise.resolve().then(() => { const me = players.get(conn.id); if (me) ftJoin(me); });   // a -FREEZE room is the mode: arriving is joining
    try { Promise.resolve(room.onMessage(conn, input, realtimeRoom)).catch(error => console.error('room message', error)); }
    catch (error) { console.error('room message', error); }
  }

  function acceptRemote(dataConnection) {
    let closed = false;
    const conn = makeConn(nextConnId++, message => { if (dataConnection.open) dataConnection.send(JSON.stringify(message)); },
      () => { try { dataConnection.close(); } catch { } });
    room.onConnect(conn);
    dataConnection.on('data', data => receive(conn, data));
    const gone = () => {
      if (closed) return; closed = true;
      revokeOwnerGrants(conn);
      ftLeave(players.get(conn.id));
      try { room.onClose(conn, realtimeRoom); } catch (error) { console.error('room close', error); }
      connections.delete(conn.id);
    };
    dataConnection.on('close', gone);
    dataConnection.on('error', gone);
  }

  function close() {
    clearInterval(ticker);
    for (const conn of [...connections.values()]) if (conn !== local) conn.close();
    try { room.onClose(local, realtimeRoom); } catch { }
    connections.clear(); players.clear(); playersById.clear(); modeRooms.clear();
  }

  return { acceptRemote, fromLocal: message => receive(local, message), close, ftTick };
}
