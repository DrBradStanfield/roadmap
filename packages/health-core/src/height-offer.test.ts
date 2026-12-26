import { expect, it } from 'vitest';
import { heightOffer } from './typed-profile';

it.each([
  ['5.9', '5 feet 9 inches', '175.26'], ['6.1', '6 feet 1 inch', '185.42'],
  ['5.10', '5 feet 10 inches', '177.8'], ['5.1', '5 feet 1 inch', '154.94'],
  ['5.0', '5 feet 0 inches', '152.4'], ['5,11', '5 feet 11 inches', '180.34'],
])('US-02 AC27 reads the digits of %s as inches', (text, reading, cm) => {
  expect(heightOffer(text)).toEqual({ question: `Did you mean ${reading}?`, cm });
});

it.each(['', '5', '5.', '.9', '5.12', '5.100', '5.9x', '1.8', '2.0', '8.3', '175.9', '-5.9'])(
  'US-02 AC27 no height offer for "%s"', text => expect(heightOffer(text)).toBeNull(),
);
