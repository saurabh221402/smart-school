import { hash, verify } from '@node-rs/argon2';

// Argon2id with OWASP-recommended parameters (FR-AUTH-05).
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Small built-in list of very common passwords; extend from a breach corpus in production. */
const COMMON = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyuiop',
  'iloveyou', 'admin123', 'welcome1', 'welcome123', 'abc12345', 'abcd1234', '11111111', '00000000',
  '87654321', 'sunshine1', 'princess1', 'football1', 'monkey123', 'letmein1', 'india123', 'india@123',
  'school123', 'school@123', 'teacher123', 'principal1', 'password@1', 'pass@123', 'p@ssw0rd', 'passw0rd',
  'qwerty@123', 'admin@123', 'test1234', 'changeme', 'changeme1', 'smartschool', 'smartschool1',
]);

export function passwordProblem(pw: string): 'too_short' | 'too_common' | null {
  if (pw.length < 8) return 'too_short';
  if (COMMON.has(pw.toLowerCase())) return 'too_common';
  return null;
}

export const hashPassword = (pw: string) => hash(pw, OPTIONS);
export const verifyPassword = (hashed: string, pw: string) => verify(hashed, pw).catch(() => false);

/** Used when the user does not exist, so timing does not reveal account existence. */
let dummyHash: Promise<string> | undefined;
export const dummyVerify = async (pw: string) => {
  dummyHash ??= hashPassword('dummy-password-for-timing');
  await verifyPassword(await dummyHash, pw);
  return false;
};
