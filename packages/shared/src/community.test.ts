import { describe, expect, it } from 'vitest';
import { detectDangerSigns, findContactDetails, HANDLE_RE } from './community';

describe('danger signs (provisional) only inform', () => {
  it.each([
    ['I am bleeding heavily since morning', 'HEAVY_BLEEDING'],
    ['a lot of blood, heavy bleeding with clots', 'HEAVY_BLEEDING'],
    ['I have a severe headache that will not go', 'SEVERE_HEADACHE'],
    ['my vision is blurred and I see flashing lights', 'BLURRED_VISION'],
    ['the baby stopped moving since last night', 'REDUCED_MOVEMENT'],
    ['reduced movement today', 'REDUCED_MOVEMENT'],
    ['she had a fit this morning', 'FITS'],
    ['I think my waters broke', 'WATERS'],
    ['very high fever and chills', 'FEVER'],
    ['I cannot breathe well, chest pain', 'BREATHING'],
    ['swollen face and hands', 'SWELLING'],
  ])('%s', (text, code) => expect(detectDangerSigns(text)).toContain(code));

  it('stays quiet for ordinary questions', () => {
    for (const t of ['What foods help with iron?', 'When is my next clinic visit?', 'Is it safe to travel by boda at 30 weeks?', 'I am fit and walking daily', 'light spotting a week ago, now fine'])
      expect(detectDangerSigns(t), t).toEqual([]);
  });
});

describe('contact details are blocked', () => {
  it('finds phones, emails, links and ids', () => {
    expect(findContactDetails('call me 0700 123 456')).toBe('PHONE');
    expect(findContactDetails('+256-700-123-456')).toBe('PHONE');
    expect(findContactDetails('mail amina@example.com')).toBe('EMAIL');
    expect(findContactDetails('see https://example.com/x')).toBe('LINK');
    expect(findContactDetails('my id is MC-7F3A-91C2')).toBe('ID');
    expect(findContactDetails('CM900000000ABC')).toBe('ID');
  });
  it('lets ordinary numbers through', () => {
    for (const t of ['I am 32 weeks and 2 days', 'weight 62.5 kg, BP 120/80', 'visit on 14 Dec at 9:30', '3 meals and 2 snacks a day']) expect(findContactDetails(t), t).toBeNull();
  });
});

it('handles look like Mama-1234', () => {
  expect(HANDLE_RE.test('Mama-4821')).toBe(true);
  expect(HANDLE_RE.test('Agnes')).toBe(false);
});

import { findBlockedSmsWord } from './sms';
describe('the SMS word blocker', () => {
  it('names the word to take out and lets ordinary notices through', () => {
    expect(findBlockedSmsWord('Your haemoglobin result is ready')).toBe('haemoglobin');
    expect(findBlockedSmsWord('Blood pressure check on Monday')).toBe('pressure');
    expect(findBlockedSmsWord('Clinic is open this Tuesday. Please bring your card.')).toBeNull();
  });
});
