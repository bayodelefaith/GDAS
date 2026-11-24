/** Shared by the demo seed and the demo sign-in code helper. Development only: these are not secrets. */

/** One password for every demo account, so a tester never has to look anything up. */
export const DEMO_PASSWORD = 'Demo-Pass-2026!';
/** Fixed two-step secrets for the two roles that must use them; `pnpm demo:code` prints the current code. */
export const DEMO_TOTP = {
  'admin@demo.gdas.test': 'GDASDEMOADMINTWOFACTORSECRET2345',
  'ops@demo.gdas.test': 'GDASDEMOOPSMANAGERSECRETCODE2345',
} as const;
/** The PIN of the demo store attendants, for switching users on the till. */
export const DEMO_PIN = '1234';
