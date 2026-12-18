import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');
const envPath = path.join(serverRoot, '.env');

dotenv.config({ path: envPath });

function ensureLocalEnvSecrets() {
  if (process.env.NODE_ENV === 'test') {
    return {
      jwtSecret: process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
      inviteKey: process.env.INVITE_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
    };
  }

  let jwtSecret = process.env.JWT_SECRET;
  let inviteKey = process.env.INVITE_ENCRYPTION_KEY;

  const needsBootstrap =
    !jwtSecret ||
    jwtSecret.includes('replace-with') ||
    !inviteKey ||
    inviteKey.includes('replace-with');

  if (needsBootstrap) {
    jwtSecret = crypto.randomBytes(32).toString('hex');
    inviteKey = crypto.randomBytes(32).toString('hex');

    if (!fs.existsSync(envPath)) {
      const generatedEnv = [
        'PORT=4000',
        'CLIENT_ORIGINS=http://localhost:5173,http://127.0.0.1:5173',
        `JWT_SECRET=${jwtSecret}`,
        `INVITE_ENCRYPTION_KEY=${inviteKey}`,
        'COOKIE_SECURE=false',
        '',
      ].join('\n');
      fs.writeFileSync(envPath, generatedEnv, { encoding: 'utf8', mode: 0o600 });
    }
  }

  return { jwtSecret, inviteKey };
}

const secrets = ensureLocalEnvSecrets();

export const config = {
  port: Number(process.env.PORT || 4000),
  clientOrigins: (
    process.env.CLIENT_ORIGINS ||
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4000,http://127.0.0.1:4000,https://localhost,http://localhost,capacitor://localhost'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  jwtSecret: secrets.jwtSecret,
  inviteEncryptionKey: secrets.inviteKey,
  cookieName: 'together_session',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  maxRoomMembers: 2,
  dbPath: process.env.DB_PATH || path.join(serverRoot, 'data', 'together.db'),
  clientDistPath: path.resolve(serverRoot, '..', 'client', 'dist'),
  turnUrl: process.env.TURN_URL || '',
  turnUsername: process.env.TURN_USERNAME || '',
  turnCredential: process.env.TURN_CREDENTIAL || '',
};
