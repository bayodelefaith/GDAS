/**
 * Prints the current two-step sign-in code for the demo Admin and Operations Manager (development only), so a tester does
 * not need an authenticator app. The codes change every 30 seconds.
 */
import { generateSync } from 'otplib';
import { DEMO_TOTP } from './demo-constants';

if (process.env.NODE_ENV === 'production') throw new Error('Demo codes are for development only.');
for (const [email, secret] of Object.entries(DEMO_TOTP))
  process.stdout.write(`${email.padEnd(24)} ${generateSync({ secret })}\n`);
process.stdout.write('Each code works once and lasts about 30 seconds.\n');
