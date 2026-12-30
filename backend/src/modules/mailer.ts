import { createTransport } from 'nodemailer';
import { config, isProd } from '../config.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

const transport = config.SMTP_URL ? createTransport(config.SMTP_URL) : null;

export function assertMailAvailable() {
  if (!transport && isProd) {
    throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'Password reset email is not available yet. Please contact support.');
  }
}

export async function sendPasswordReset(to: string, token: string) {
  const link = `${config.APP_URL}/reset-password#token=${token}`;
  if (!transport) {
    if (config.NODE_ENV === 'development') logger.info(`Password reset link (development only): ${link}`);
    return;
  }
  await transport.sendMail({
    from: config.MAIL_FROM,
    to,
    subject: 'Reset your FUN TARGET password',
    text: `Open this link within 30 minutes to choose a new password:\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
  });
}
