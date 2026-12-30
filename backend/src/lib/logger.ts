import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.LOG_LEVEL,
  redact: ['password', 'token', 'accessToken', 'refreshToken', '*.password', 'req.headers.authorization', 'req.headers.cookie'],
});
