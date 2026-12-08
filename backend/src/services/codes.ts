import { randomInt } from 'node:crypto';

// Crockford-style alphabet without easily confused characters (0/O, 1/I/L).
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomCode(length: number): string {
  let s = '';
  for (let i = 0; i < length; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

const year = () => new Date().getFullYear();

export const codes = {
  disaster: () => `DIS-${year()}-${randomCode(5)}`,
  victim: () => `VIC-${year()}-${randomCode(5)}`,
  resource: () => `RES-${randomCode(6)}`,
  allocation: () => `ALC-${randomCode(6)}`,
  assessment: () => `AIA-${randomCode(6)}`,
  /** ~74 bits of entropy: safe to use as a bearer reference for public tracking. */
  publicReference: () => `REQ-${randomCode(5)}-${randomCode(5)}-${randomCode(5)}`,
  confirmation: () => `DCF-${randomCode(4)}-${randomCode(4)}`,
  /** One-time 6-digit code handed to the receiving camp coordinator. */
  recipientCode: () => String(randomInt(0, 1_000_000)).padStart(6, '0'),
};
