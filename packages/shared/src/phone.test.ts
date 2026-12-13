import { describe, expect, it } from 'vitest';
import { formatPhone, normalizePhone, phoneKey } from './phone';

describe('phone numbers are saved one way', () => {
  it.each([
    ['+256770001010', '+256770001010'],
    ['0770 001 010', '+256770001010'],
    ['770001010', '+256770001010'],
    ['256-770-001-010', '+256770001010'],
    ['+256 (770) 001 010', '+256770001010'],
    ['  0700000013 ', '+256700000013'],
  ])('%s → %s', (typed, saved) => expect(normalizePhone(typed)).toBe(saved));

  it('keeps what it cannot read, trimmed', () => {
    expect(normalizePhone(' 0414 345 678 ')).toBe('0414 345 678');
    expect(normalizePhone('+44 7700 900123')).toBe('+44 7700 900123');
  });
  it('two spellings share a key', () => expect(phoneKey('0770 001 010')).toBe(phoneKey('+256770001010')));
  it('formats for display', () => {
    expect(formatPhone('+256770001010')).toBe('+256 770 001 010');
    expect(formatPhone('0414 345 678')).toBe('0414 345 678');
  });
});
