import { cmpStr } from './record-time';

export function groupedNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value).replace('Infinity', '∞');
  const sign = value < 0 || Object.is(value, -0) ? '-' : '';
  const [mantissa, exponent = '0'] = String(Math.abs(value)).split('e');
  if (!mantissa) throw new Error('Finite number needs a mantissa');
  const [whole, fraction = ''] = mantissa.split('.');
  if (!whole) throw new Error('Mantissa needs an integer part');
  const point = whole.length + Number(exponent);
  const digits = whole + fraction;
  const integer = point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0');
  let tail = '0'.repeat(Math.max(0, -point)) + digits.slice(Math.max(0, point));
  if (tail.length > 20) {
    const rounded = BigInt(tail.slice(0, 20)) + BigInt(tail.charAt(20) >= '5');
    tail = String(rounded).padStart(20, '0');
  }
  tail = tail.replace(/0+$/, '');
  return sign + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (tail ? '.' + tail : '');
}

const punctuation = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

const accents = '\u0301\u0300\u0306\u0302\u030c\u030a\u0308\u030b\u0303\u0307\u0327\u0328\u0304';

function labelKey(label: string, numeric: boolean): [string, string, string] {
  const text = (numeric ? label.replace(/\d+/g, n => n.replace(/^0+(?=\d)/, '')) : label).normalize('NFD');
  const letters = text.replace(/\p{M}/gu, '');
  const base = letters.toLowerCase().replace(/[^a-z0-9]/g, c => {
    const rank = punctuation.indexOf(c);
    return rank < 0 ? c : String.fromCharCode(rank + 1);
  });
  const primary = numeric ? base.replace(/\d+/g, n => '0' + String.fromCharCode(n.length) + n) : base;
  const marks = text.replace(/[^\p{M}]/gu, ' ').replace(/\p{M}/gu, c =>
    accents.includes(c) ? String.fromCharCode(65 + accents.indexOf(c)) : c);
  const casing = letters.replace(/./gu, c => c === c.toLowerCase() ? '0' : '1');
  return [primary, marks, casing];
}

export function compareLabels(a: string, b: string, numeric = false): number {
  if (typeof Intl !== 'undefined') return numeric ? a.localeCompare(b, 'en', { numeric }) : a.localeCompare(b);
  const left = labelKey(a, numeric), right = labelKey(b, numeric);
  return cmpStr(left[0], right[0]) || cmpStr(left[1], right[1]) || cmpStr(left[2], right[2]);
}

const PLAIN_TIME = /^(\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d+)?Z)?)?$/;

/** Orders saved times and ids. The pattern only spares plain times the slower comparison. */
export function compareStored(a: string, b: string): number {
  return typeof Intl === 'undefined' && PLAIN_TIME.test(a) && PLAIN_TIME.test(b) ? cmpStr(a, b) : compareLabels(a, b);
}
