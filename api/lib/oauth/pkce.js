/**
 * Validação PKCE S256 conforme RFC 7636 e FROZEN seção 7.
 */
import { createHash } from 'node:crypto';
import { constantTimeEqual } from './tokens.js';

const CODE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const S256_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeVerifier(verifier) {
  return typeof verifier === 'string' && CODE_VERIFIER_RE.test(verifier);
}

export function isValidCodeChallenge(challenge) {
  return typeof challenge === 'string' && S256_CHALLENGE_RE.test(challenge);
}

export function computeS256Challenge(verifier) {
  return createHash('sha256').update(String(verifier), 'ascii').digest('base64url');
}

export function verifyPkceS256(verifier, expectedChallenge) {
  if (!isValidCodeVerifier(verifier)) return false;
  if (!isValidCodeChallenge(expectedChallenge)) return false;
  return constantTimeEqual(computeS256Challenge(verifier), expectedChallenge);
}
