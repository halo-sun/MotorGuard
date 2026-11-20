import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password';

describe('password hashing', () => {
  it('verifies a correct password', () => {
    const stored = hashPassword('motorguard-dev-password');
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('motorguard-dev-password', stored)).toBe(true);
  });

  it('rejects a wrong password', () => {
    const stored = hashPassword('motorguard-dev-password');
    expect(verifyPassword('wrong-password', stored)).toBe(false);
  });

  it('produces unique salts', () => {
    expect(hashPassword('same-password')).not.toBe(hashPassword('same-password'));
  });

  it('rejects malformed stored hashes without throwing', () => {
    expect(verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(verifyPassword('anything', 'scrypt$1$2$3')).toBe(false);
  });
});
