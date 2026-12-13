import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  evaluatePasswordStrength,
} from './password-strength';

describe('evaluatePasswordStrength', () => {
  it('treats an empty password as weak and unacceptable', () => {
    const strength = evaluatePasswordStrength('');
    expect(strength.level).toBe(1);
    expect(strength.labelKey).toBe('auth.strength.1');
    expect(strength.percent).toBe(0);
    expect(strength.acceptable).toBe(false);
  });

  it('flags anything shorter than 8 characters as weak', () => {
    const strength = evaluatePasswordStrength('Ab1!');
    expect(strength.level).toBe(1);
    expect(strength.acceptable).toBe(false);
  });

  it('rates a lowercase-only 8 character password as weak or medium', () => {
    const strength = evaluatePasswordStrength('aaaaaaaa');
    expect(strength.level).toBeLessThanOrEqual(2);
    expect(strength.acceptable).toBe(true);
  });

  it('rates a 12 character mixed-case password as fairly strong', () => {
    const strength = evaluatePasswordStrength('MatKhau1234');
    expect(strength.level).toBeGreaterThanOrEqual(3);
    expect(strength.acceptable).toBe(true);
  });

  it('rates a long password with every character class as strong', () => {
    const strength = evaluatePasswordStrength('MatKhau@12345');
    expect(strength.level).toBe(4);
    expect(strength.labelKey).toBe('auth.strength.4');
    expect(strength.percent).toBe(100);
    expect(strength.acceptable).toBe(true);
  });

  it('rejects passwords longer than the backend maximum', () => {
    const strength = evaluatePasswordStrength('a'.repeat(PASSWORD_MAX_LENGTH + 1));
    expect(strength.acceptable).toBe(false);
  });
});
