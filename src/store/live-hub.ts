// Live channel (realtime staff updates) on the BookingStore, using the WebSocket Hibernation API: open sockets
// cost no CPU while idle, and 'ping' is answered with 'pong' by the runtime without waking the object.
// The message carries no data, only "something changed": every staff page then refetches through the normal
// authenticated API, so a socket never leaks booking or customer data. Each socket keeps the session it was
// opened with; before any send the session is checked again, and sockets whose session ended
// (logout, password change, deactivation, expiry) are closed with 4401.

export interface LiveAttachment {
  staffId: string;
  sessionVersion: number;
  /** Cookie expiry, epoch seconds. */
  exp: number;
}

export const LIVE_CHANGED = JSON.stringify({ type: 'changed' });
export const LIVE_SESSION_ENDED = 4401;
export const LIVE_PING = 'ping';
export const LIVE_PONG = 'pong';

const CLAIM_RE = /^(u-[a-z0-9-]{1,40})\.(\d{1,9})\.(\d{1,12})$/;

/** The Worker passes the verified session as `staffId.sessionVersion.exp` in X-Live-Claim. */
export function parseLiveClaim(value: string | null): LiveAttachment | null {
  const m = value ? CLAIM_RE.exec(value) : null;
  if (!m) return null;
  return { staffId: m[1] as string, sessionVersion: Number(m[2]), exp: Number(m[3]) };
}

export interface LiveHub {
  /** Accepts the server end of a new socket and returns the 101 response for the client end. */
  accept(a: LiveAttachment): Response;
  /** Tells every valid socket that data changed; closes sockets whose session ended. */
  notify(): void;
  /** Closes sockets whose session ended, without sending anything. */
  revalidate(): void;
  count(): number;
}

export function createLiveHub(ctx: DurableObjectState, isValid: (a: LiveAttachment, nowSeconds: number) => boolean): LiveHub {
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(LIVE_PING, LIVE_PONG));

  function sweep(send: boolean): void {
    const now = Math.floor(Date.now() / 1000);
    for (const ws of ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as LiveAttachment | null;
      try {
        if (!a || !isValid(a, now)) ws.close(LIVE_SESSION_ENDED, 'session ended');
        else if (send) ws.send(LIVE_CHANGED);
      } catch {
        // The socket is already closing; the runtime drops it.
      }
    }
  }

  return {
    accept(a) {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      ctx.acceptWebSocket(server, [a.staffId]);
      server.serializeAttachment(a);
      return new Response(null, { status: 101, webSocket: client });
    },
    notify: () => sweep(true),
    revalidate: () => sweep(false),
    count: () => ctx.getWebSockets().length,
  };
}
