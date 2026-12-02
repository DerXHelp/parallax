import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { describe, expect, it } from 'vitest';
import { GuardedHubSocket } from './hubSocket';

class FakeWs extends EventEmitter {
  readonly calls: string[] = [];
  readyState = 1;
  bufferedAmount = 0;
  send(data: string): void {
    this.calls.push(`send:${data}`);
  }
  close(code?: number, reason?: string): void {
    this.calls.push(`close:${String(code)}:${reason ?? ''}`);
  }
  terminate(): void {
    this.calls.push('terminate');
  }
  ping(): void {
    this.calls.push('ping');
  }
}

function setup() {
  const ws = new FakeWs();
  const control = { current: true };
  const socket = new GuardedHubSocket(ws as unknown as WebSocket, () => control.current);
  const messages: unknown[] = [];
  socket.on('message', (data) => messages.push(data));
  return { ws, control, socket, messages };
}

describe('GuardedHubSocket', () => {
  it('a stale socket neither sends nor receives: it is terminated (§B.8)', () => {
    const { ws, control, socket, messages } = setup();
    control.current = false;
    ws.emit('message', Buffer.from('x'), false);
    socket.send('y');
    socket.ping();
    expect(messages).toEqual([]);
    expect(ws.calls).toEqual(['terminate', 'terminate', 'terminate']);
  });

  it('once closed by the hub it keeps its way out for the close frame, nothing else (§B.15.7)', () => {
    const { ws, control, socket, messages } = setup();
    control.current = false;
    socket.close(4403, 'misuse');
    ws.emit('message', Buffer.from('x'), false);
    socket.send('y');
    socket.ping();
    expect(messages).toEqual([]);
    expect(ws.calls).toEqual(['close:4403:misuse']);
  });
});
