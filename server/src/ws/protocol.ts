/** Runtime validation for the JSON messages sent over the WebSocket. */

import { isAction, type ClientMessage } from '@dinoz/protocol';

export type ParseClientMessageResult =
  | { readonly ok: true; readonly message: ClientMessage }
  | { readonly ok: false; readonly error: string };

/** Parse and validate a single client frame without coupling the core to ws. */
export function parseClientMessage(payload: unknown): ParseClientMessageResult {
  let value: unknown = payload;
  if (typeof payload === 'string') {
    try {
      value = JSON.parse(payload) as unknown;
    } catch {
      return { ok: false, error: 'Message must contain valid JSON.' };
    }
  }

  if (typeof value !== 'object' || value === null) {
    return { ok: false, error: 'Message must be a JSON object.' };
  }

  const message = value as {
    type?: unknown;
    action?: unknown;
    meta?: unknown;
    role?: unknown;
    sessionId?: unknown;
    spectator?: unknown;
  };

  if (message.type === 'action' && isAction(message.action)) {
    // `meta` is opaque, optional context relayed to peers; we never inspect it.
    return {
      ok: true,
      message: {
        type: 'action',
        action: message.action,
        ...(message.meta === undefined ? {} : { meta: message.meta }),
      },
    };
  }

  if (
    message.type === 'hello'
    && (message.role === undefined || message.role === 'human' || message.role === 'agent')
    && (message.sessionId === undefined || typeof message.sessionId === 'string')
    && (message.spectator === undefined || typeof message.spectator === 'boolean')
  ) {
    return {
      ok: true,
      message: {
        type: 'hello',
        ...(message.role === undefined ? {} : { role: message.role }),
        ...(message.sessionId === undefined ? {} : { sessionId: message.sessionId }),
        ...(message.spectator === undefined ? {} : { spectator: message.spectator }),
      },
    };
  }

  return { ok: false, error: 'Unknown or invalid client message.' };
}
