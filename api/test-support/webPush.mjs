import { createECDH, createPublicKey, createDecipheriv, createHmac, randomBytes, verify } from 'node:crypto';
import assert from 'node:assert/strict';

export function disposableVapidEnv() {
  const pair = createECDH('prime256v1');
  return {
    PRAXIS_VAPID_PUBLIC_KEY: pair.generateKeys().toString('base64url'),
    PRAXIS_VAPID_PRIVATE_KEY: Buffer.from(pair.getPrivateKey().toString('hex').padStart(64, '0'), 'hex').toString('base64url'),
    PRAXIS_VAPID_SUBJECT: 'mailto:teste@example.invalid',
  };
}

export function receiver(endpoint) {
  const pair = createECDH('prime256v1');
  const p256dh = pair.generateKeys().toString('base64url');
  const auth = randomBytes(16).toString('base64url');
  return { pair, subscription: { endpoint, p256dh, auth } };
}

export function verifyAuthorization(authorization, env, origin) {
  const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(authorization) || [];
  assert.ok(key === env.PRAXIS_VAPID_PUBLIC_KEY);
  const [header, claims, sig] = token.split('.');
  const raw = Buffer.from(key, 'base64url');
  const publicKey = createPublicKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url'),
  } });
  assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'ES256');
  assert.equal(verify('sha256', Buffer.from(header + '.' + claims),
    { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), true);
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(aud, origin);
  assert.equal(sub, env.PRAXIS_VAPID_SUBJECT);
  const now = Math.floor(Date.now() / 1000);
  assert.ok(Number.isInteger(exp) && exp > now && exp <= now + 43200);
}

// Receptor independente: lê o cabeçalho de rede e faz Extract/Expand com HMAC.
export function decryptRecord(body, { pair, subscription }) {
  const mac = (key, data) => createHmac('sha256', key).update(data).digest();
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body[20], 65);
  const sender = body.subarray(21, 86);
  const prkKey = mac(Buffer.from(subscription.auth, 'base64url'), pair.computeSecret(sender));
  const ikm = mac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), pair.getPublicKey(), sender, Buffer.from([1])]));
  const prk = mac(body.subarray(0, 16), ikm);
  const key = mac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const iv = mac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const decipher = createDecipheriv('aes-128-gcm', key, iv);
  decipher.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]);
  assert.equal(plain.at(-1), 2);
  return JSON.parse(plain.subarray(0, -1).toString());
}
