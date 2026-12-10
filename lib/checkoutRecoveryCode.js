export const RECOVERY_PERCENT = 15;

export function isRecoveryCode(value) {
  return typeof value === 'string' && /^SI15-[A-F0-9]{24}$/i.test(value.trim());
}
