// `provider` is the provider's full name.
export const PLACE = { web: 'this browser', phone: 'this iPhone' } as const;
type Place = (typeof PLACE)[keyof typeof PLACE];

export const SAVING_TO = (provider: string) => `Saving to ${provider}…`;
export const SYNCED_TO = (provider: string) => `Synced to ${provider}`;
export const NOT_SYNCED = 'Not synced yet.';
export const NOT_SYNCED_ON = (place: Place) => `${NOT_SYNCED} Your changes are on ${place}.`;

export const SIGN_IN_AGAIN = (provider: string) => `Sign in to ${provider} again`;
export const SIGN_IN_TO_KEEP_SYNCING = 'Sign in again to keep syncing.';

export const NOT_REACHED = (provider: string) => `${provider} could not be reached`;
export const CHANGES_WAIT_ON = (place: Place) => `Your changes are on ${place}, and go up when it answers.`;
