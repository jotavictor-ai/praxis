import assert from 'node:assert/strict';
import test from 'node:test';
import { clientKeyFromRequest } from './lib/portaLimits.js';

test('clientKeyFromRequest prioriza x-vercel-forwarded-for quando x-forwarded-for traz outro IP', () => {
  const key = clientKeyFromRequest({
    headers: {
      'x-vercel-forwarded-for': '198.51.100.7',
      'x-forwarded-for': '54.233.10.20',
    },
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
  });
  assert.equal(key, '198.51.100.7');
});

test('clientKeyFromRequest extrai apenas o primeiro IP de x-vercel-forwarded-for em lista', () => {
  const key = clientKeyFromRequest({
    headers: {
      'x-vercel-forwarded-for': ' 198.51.100.7 , 10.0.0.1 ',
      'x-forwarded-for': '54.233.10.20',
    },
  });
  assert.equal(key, '198.51.100.7');
});

test('clientKeyFromRequest cai no x-forwarded-for quando x-vercel-forwarded-for está vazio ou só espaço', () => {
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': '',
        'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      },
    }),
    '203.0.113.10',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': '   \t  ',
        'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      },
    }),
    '203.0.113.10',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': ', 10.0.0.1',
        'x-forwarded-for': '203.0.113.10',
      },
    }),
    '203.0.113.10',
  );
});

test('clientKeyFromRequest usa o primeiro IP de x-forwarded-for quando não há cabeçalho da Vercel', () => {
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      },
      ip: '127.0.0.1',
    }),
    '203.0.113.10',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-forwarded-for': '  203.0.113.11  ',
      },
    }),
    '203.0.113.11',
  );
});

test('clientKeyFromRequest cai em req.ip, depois req.socket.remoteAddress e por fim unknown', () => {
  assert.equal(
    clientKeyFromRequest({
      headers: {},
      ip: '192.0.2.5',
      socket: { remoteAddress: '127.0.0.1' },
    }),
    '192.0.2.5',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': '   ',
        'x-forwarded-for': '',
      },
      ip: '',
      socket: { remoteAddress: '::ffff:127.0.0.1' },
    }),
    '::ffff:127.0.0.1',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {},
    }),
    'unknown',
  );
});

test('clientKeyFromRequest aceita cabeçalhos em forma de array', () => {
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': [' 198.51.100.9 , 10.0.0.1', '10.0.0.2'],
        'x-forwarded-for': ['54.233.10.20'],
      },
    }),
    '198.51.100.9',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-vercel-forwarded-for': ['   '],
        'x-forwarded-for': ['203.0.113.44, 10.0.0.1'],
      },
    }),
    '203.0.113.44',
  );
  assert.equal(
    clientKeyFromRequest({
      headers: {
        'x-forwarded-for': ['203.0.113.45', '10.0.0.2'],
      },
    }),
    '203.0.113.45',
  );
});

test('clientKeyFromRequest corta a chave em 128 caracteres', () => {
  const longVercel = 'v'.repeat(200);
  const keyVercel = clientKeyFromRequest({
    headers: {
      'x-vercel-forwarded-for': `  ${longVercel} , 10.0.0.1 `,
      'x-forwarded-for': '54.233.10.20',
    },
  });
  assert.equal(keyVercel.length, 128);
  assert.equal(keyVercel, 'v'.repeat(128));

  const longXff = 'x'.repeat(200);
  const keyXff = clientKeyFromRequest({
    headers: {
      'x-forwarded-for': longXff,
    },
  });
  assert.equal(keyXff.length, 128);
  assert.equal(keyXff, 'x'.repeat(128));

  const longIp = 'i'.repeat(200);
  const keyIp = clientKeyFromRequest({
    headers: {},
    ip: longIp,
  });
  assert.equal(keyIp.length, 128);
  assert.equal(keyIp, 'i'.repeat(128));
});
