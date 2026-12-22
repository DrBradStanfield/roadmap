// Loose shape check for UX gating only. The server (zod .email()) is the real validator.
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
