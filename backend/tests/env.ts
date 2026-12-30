import { workerEnv } from './test-env.js';

Object.assign(process.env, workerEnv(Number(process.env.VITEST_POOL_ID ?? 1)));
