import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'socket.io';
import { createApp } from './app.js';
import { GameEngine } from './game/engine.js';
import { createSocketServer } from './realtime/socket.js';

/** Starts HTTP, sockets and the game engine. Used by index.ts and by the integration tests. */
export async function startServer(port: number) {
  let handler: ReturnType<typeof createApp> | undefined;
  const http = createServer((req, res) => handler!(req, res));
  const io: Server = createSocketServer(http);
  handler = createApp(io);
  const engine = new GameEngine(io);
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, resolve);
  });
  await engine.start();
  return {
    port: (http.address() as AddressInfo).port,
    io,
    engine,
    async stop() {
      await engine.stop();
      io.local.disconnectSockets(true);
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
    },
  };
}
