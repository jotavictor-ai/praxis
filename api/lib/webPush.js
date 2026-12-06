import { createCipheriv, createECDH, createPrivateKey, ECDH, hkdfSync, randomBytes, sign } from 'node:crypto';

const curve = 'prime256v1';
const maxBytes = 3 * 1024;
const b64 = bytes => bytes.toString('base64url');
const json64 = data => b64(Buffer.from(JSON.stringify(data)));

function decode(value, size) {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3)) throw new Error('Chave inválida.');
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== size || b64(bytes) !== value) throw new Error('Chave inválida.');
  return bytes;
}

export function subscriptionKeys({ p256dh, auth }) {
  const point = decode(p256dh, 65);
  if (point[0] !== 4) throw new Error('Chave de inscrição inválida.');
  ECDH.convertKey(point, curve); // Também verifica se o ponto pertence à curva.
  return { point, secret: decode(auth, 16) };
}

export function readVapidConfig(env) {
  try {
    const { PRAXIS_VAPID_PUBLIC_KEY: publicKey, PRAXIS_VAPID_PRIVATE_KEY: d, PRAXIS_VAPID_SUBJECT: subject } = env;
    if (typeof subject !== 'string' || !/^mailto:[^@\s/?#]+@[^@\s/?#]+$/.test(subject)) return null;
    const pair = createECDH(curve);
    pair.setPrivateKey(decode(d, 32));
    const point = decode(publicKey, 65);
    if (!pair.getPublicKey().equals(point)) return null;
    const signingKey = createPrivateKey({ format: 'jwk', key: {
      kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)), d,
    } });
    return { publicKey, signingKey, subject };
  } catch { return null; }
}

function authorization({ publicKey, signingKey, subject }, endpoint) {
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: subject };
  const input = json64({ typ: 'JWT', alg: 'ES256' }) + '.' + json64(claims);
  const sig = sign('sha256', Buffer.from(input), { key: signingKey, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + input + '.' + b64(sig) + ', k=' + publicKey;
}

// RFC 8291 §3.4 e RFC 8188: registro final único. Só a prova do vetor injeta sal e chave.
export function encryptPushMessage(plain, subscription, { salt = randomBytes(16), privateKey } = {}) {
  if (plain.length > maxBytes) throw new RangeError('A notificação passa de 3 KB.');
  const { point, secret } = subscriptionKeys(subscription);
  const sender = createECDH(curve);
  if (privateKey) sender.setPrivateKey(privateKey);
  else sender.generateKeys();
  const publicKey = sender.getPublicKey();
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), point, publicKey]);
  const ikm = hkdfSync('sha256', sender.computeSecret(point), secret, info, 32);
  const key = hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const record = Buffer.concat([cipher.update(plain), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096);
  header[4] = publicKey.length;
  return Buffer.concat([salt, header, publicKey, record]);
}

function classify(response) {
  const status = response.status;
  if (status === 201 || status === 202) return { result: 'delivered' };
  if (status === 404 || status === 410) return { result: 'gone' };
  if (status === 413) return { result: 'too_large' };
  if (status === 429 || (status >= 500 && status < 600)) {
    const value = response.headers.get('Retry-After') || '';
    const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    return { result: 'retry', retryAfterMs: Math.max(60000, Number.isFinite(ms) ? ms : 0) };
  }
  return { result: 'failed' };
}

export async function sendWebPush(config, subscription, payload, { topic, ttl = 60, urgency = 'normal', signal, fetchImpl = fetch } = {}) {
  const plain = Buffer.from(JSON.stringify(payload));
  if (plain.length > maxBytes) return { result: 'too_large' };
  try {
    const timeout = AbortSignal.timeout(10000);
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST', redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        TTL: String(ttl), Urgency: urgency, ...(topic ? { Topic: topic } : {}),
        'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm',
        Authorization: authorization(config, subscription.endpoint),
      },
      body: encryptPushMessage(plain, subscription),
    });
    await response.body?.cancel();
    return classify(response);
  } catch {
    // Sem resposta, o serviço pode já ter aceitado o envio. Não repetir às cegas.
    return { result: 'failed' };
  }
}
