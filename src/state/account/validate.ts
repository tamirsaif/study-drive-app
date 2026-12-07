/**
 * Checks on the sign-up and sign-in forms, done before asking the server so mistakes
 * show straight away. Each returns a message to show, or null when it's fine.
 */

export const MIN_PASSWORD = 8;
export const MAX_NAME = 40;

export function checkEmail(email: string): string | null {
  // Deliberately loose: something@something.something. The server does the real check.
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : 'Enter a valid email address.';
}

export function checkPassword(password: string): string | null {
  return password.length >= MIN_PASSWORD
    ? null
    : `Use at least ${MIN_PASSWORD} characters for your password.`;
}

export function checkName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Enter your name.';
  if (trimmed.length > MAX_NAME) return `Keep your name under ${MAX_NAME} characters.`;
  return null;
}
