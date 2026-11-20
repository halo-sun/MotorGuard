import type { Server as SocketIOServer } from 'socket.io';

let io: SocketIOServer | null = null;

export function setIo(server: SocketIOServer | null): void {
  io = server;
}

/**
 * Broadcast to authenticated dashboard clients only.
 */
export function broadcast(event: string, payload: unknown): void {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data && socket.data.authenticated) {
      socket.emit(event, payload);
    }
  }
}

export function connectedClients(): number {
  if (!io) return 0;
  let n = 0;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data && socket.data.authenticated) n += 1;
  }
  return n;
}
