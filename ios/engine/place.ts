import { PLACE } from '../../packages/health-core/src/sync-words';

const PLACES = { iPhone: PLACE.phone, phone: PLACE.android } as const;
export const PLACE_NAMES = ['iPhone', 'phone'] as const satisfies readonly (keyof typeof PLACES)[];

let name: keyof typeof PLACES = 'iPhone';
export function setPlace(next: keyof typeof PLACES): void { name = next; }

/** What the engine's sentences call the device: 'this iPhone' until the app says otherwise. */
export const thisPhone = () => PLACES[name];
export const ThisPhone = () => `This ${name}` as const;
export const ThePhone = () => `The ${name}` as const;
export const phonePlatform = () => name === 'phone' ? 'android' : 'ios';
