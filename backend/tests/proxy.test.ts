import type { Server } from 'socket.io';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/lib/db.js';
import { startServer } from '../src/server.js';
import { client, player, resetData } from './helpers.js';

const io = {} as Server;
const PROXY_SECRET = 'a-proxy-secret-for-this-test-only-000';
const viaWorker = { 'X-Proxy-Secret': PROXY_SECRET, 'X-Client-IP': '203.0.113.7' };

beforeEach(async () => {
  await resetData();
  config.PROXY_SECRET = PROXY_SECRET;
});
afterEach(() => {
  config.PROXY_SECRET = undefined;
});

describe('PROXY_SECRET', () => {
  it('blocks the API without the right secret but leaves health checks open', async () => {
    const api = request(createApp(io));
    await api.get('/api/v1/users/me').expect(403);
    await api.get('/api/v1/users/me').set({ ...viaWorker, 'X-Proxy-Secret': 'wrong' }).expect(403);
    await api.get('/api/v1/users/me').set(viaWorker).expect(401);
    await api.get('/readyz').expect(200);
  });
  it('records the visitor address sent by the Worker', async () => {
    const api = request(createApp(io));
    const login = { ...viaWorker, 'X-Requested-With': 'fun-target' };
    await api.post('/api/v1/auth/register').set(login).send({ email: 'ip@test.local', username: 'ip_test', password: 'correct horse battery' }).expect(201);
    await api.post('/api/v1/auth/login').set(login).send({ email: 'ip_test', password: 'wrong password' }).expect(401);
    await expect.poll(async () => (await prisma.auditLog.findFirst({ where: { action: 'auth.login_failed' } }))?.ip).toBe('203.0.113.7');
  });
  it('blocks sockets that go around the Worker', async () => {
    const server = await startServer(0);
    try {
      const s = client(server.port, (await player()).token);
      const outcome = await new Promise((resolve) => {
        s.once('connect', () => resolve('connected'));
        s.once('connect_error', () => resolve('blocked'));
      });
      s.disconnect();
      expect(outcome).toBe('blocked');
    } finally {
      await server.stop();
    }
  });
});
