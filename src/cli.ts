import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { hashPassword } from './auth.js';

const [command] = process.argv.slice(2);
if (command === 'hash-password') {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const pw = await rl.question('Password for the Claude sign-in page: ');
  rl.close();
  if (pw.length < 12) {
    console.error('Use at least 12 characters.');
    process.exit(1);
  }
  console.log(hashPassword(pw));
} else if (command === 'generate-token') {
  console.log(randomBytes(32).toString('base64url'));
} else {
  console.error('usage: node dist/src/cli.js hash-password | generate-token');
  process.exit(1);
}
