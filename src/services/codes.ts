interface CodeEntry {
  code: string;
  expiresAt: number;
}

const verificationCodes = new Map<string, CodeEntry>();
const resetCodes = new Map<string, CodeEntry>();

const TTL_MS = 15 * 60 * 1000; // 15 minutes

function generateCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function issueVerificationCode(email: string): string {
  const code = generateCode();
  verificationCodes.set(email.toLowerCase(), { code, expiresAt: Date.now() + TTL_MS });
  return code;
}

export function consumeVerificationCode(email: string, code: string): boolean {
  const key = email.toLowerCase();
  const entry = verificationCodes.get(key);
  if (!entry || entry.expiresAt < Date.now() || entry.code !== code.trim()) {
    return false;
  }
  verificationCodes.delete(key);
  return true;
}

export function issueResetCode(email: string): string {
  const code = generateCode();
  resetCodes.set(email.toLowerCase(), { code, expiresAt: Date.now() + TTL_MS });
  return code;
}

export function consumeResetCode(email: string, code: string): boolean {
  const key = email.toLowerCase();
  const entry = resetCodes.get(key);
  if (!entry || entry.expiresAt < Date.now() || entry.code !== code.trim()) {
    return false;
  }
  resetCodes.delete(key);
  return true;
}
