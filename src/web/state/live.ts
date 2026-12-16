// Live channel client: one WebSocket per staff tab to /api/staff/live. The server sends {"type":"changed"}
// after any committed change. The message carries no data; listeners refetch through the normal API.
// Reconnects with backoff, pings every 30 s so proxies keep the idle socket open, and on reconnect tells
// listeners to refetch once (changes may have happened while it was down). Polling stays as the fallback
// while the socket is not connected.

type Listener = () => void;

const PING_MS = 30_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
const SESSION_ENDED = 4401;

const changeListeners = new Set<Listener>();
let socket: WebSocket | null = null;
let connected = false;
let attempt = 0;
let everConnected = false;
let stopped = true;
let pingTimer: number | undefined;
let retryTimer: number | undefined;

function emitChange(): void {
  for (const fn of [...changeListeners]) fn();
}

function liveUrl(): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/api/staff/live`;
}

function clearTimers(): void {
  window.clearInterval(pingTimer);
  window.clearTimeout(retryTimer);
}

function connect(): void {
  if (stopped) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(liveUrl());
  } catch {
    scheduleRetry();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    connected = true;
    attempt = 0;
    pingTimer = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send('ping');
    }, PING_MS);
    if (everConnected) emitChange(); // catch up on anything missed while disconnected
    everConnected = true;
  };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string' || e.data === 'pong') return;
    try {
      if ((JSON.parse(e.data) as { type?: string }).type === 'changed') emitChange();
    } catch {
      // Ignore anything that is not ours.
    }
  };
  ws.onclose = (e) => {
    connected = false;
    window.clearInterval(pingTimer);
    if (socket === ws) socket = null;
    if (e.code === SESSION_ENDED) return; // the session is gone; the next API call sends the user to login
    scheduleRetry();
  };
}

function scheduleRetry(): void {
  if (stopped) return;
  const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] as number;
  attempt += 1;
  retryTimer = window.setTimeout(connect, delay);
}

/** Opens the channel for a signed-in staff session. Returns the function that closes it. */
export function startLive(): () => void {
  if (!stopped) return stopLive;
  stopped = false;
  attempt = 0;
  everConnected = false;
  connect();
  return stopLive;
}

export function stopLive(): void {
  stopped = true;
  clearTimers();
  connected = false;
  const ws = socket;
  socket = null;
  if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, 'bye');
}

/** True while the socket is open: polling can pause. */
export function isLiveConnected(): boolean {
  return connected;
}

/** Called after every change the server reports. Returns the unsubscribe function. */
export function onLiveChange(fn: Listener): () => void {
  changeListeners.add(fn);
  return () => {
    changeListeners.delete(fn);
  };
}
