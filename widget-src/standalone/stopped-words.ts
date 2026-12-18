/** In the visible storage bar and above the tabs when the id changes before the storage event. */
export const WRITES_STOPPED = 'This page has stopped saving. Reload it to carry on.';
// In the same places when a cloud save has failed.
export const CLOUD_STOPPED = 'This browser was logged off in another tab. Your latest changes show here but are not saved.';

export const LOGGED_OFF_ELSEWHERE = 'You logged off in another tab.';
// Outside the hidden My health body after the last cloud save fails.
export const HIDDEN_CLOUD_STOPPED = LOGGED_OFF_ELSEWHERE + ' The latest changes on this page were not saved to your cloud. Reload to sign in again.';
// Outside the hidden My health body after a device save fails.
export const HIDDEN_DEVICE_STOPPED = LOGGED_OFF_ELSEWHERE + ' Reload to continue.';
