export type PasswordStrengthLevel = 1 | 2 | 3 | 4;

export type PasswordStrengthLabelKey =
  | 'auth.strength.1'
  | 'auth.strength.2'
  | 'auth.strength.3'
  | 'auth.strength.4';

export interface PasswordStrength {
  level: PasswordStrengthLevel;
  labelKey: PasswordStrengthLabelKey;
  /** Percentage width for the strength bar (25/50/75/100). */
  percent: number;
  /** True once the password satisfies the backend 8-character minimum. */
  acceptable: boolean;
}

const LABEL_KEYS: Record<PasswordStrengthLevel, PasswordStrengthLabelKey> = {
  1: 'auth.strength.1',
  2: 'auth.strength.2',
  3: 'auth.strength.3',
  4: 'auth.strength.4',
};

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

/**
 * Scores a password on length and character variety.
 *
 * The level is intentionally lenient: it is UX guidance, while the server keeps
 * the hard 8–72 character rule.
 */
export function evaluatePasswordStrength(password: string): PasswordStrength {
  const length = password.length;
  if (length === 0) {
    return { level: 1, labelKey: LABEL_KEYS[1], percent: 0, acceptable: false };
  }

  let variety = 0;
  if (/[a-z]/.test(password)) {
    variety += 1;
  }
  if (/[A-Z]/.test(password)) {
    variety += 1;
  }
  if (/\d/.test(password)) {
    variety += 1;
  }
  if (/[^A-Za-z0-9]/.test(password)) {
    variety += 1;
  }

  let score = 0;
  if (length >= PASSWORD_MIN_LENGTH) {
    score += 1;
  }
  if (length >= 12) {
    score += 1;
  }
  if (variety >= 2) {
    score += 1;
  }
  if (variety >= 3) {
    score += 1;
  }
  if (variety === 4 && length >= 10) {
    score += 1;
  }

  let level: PasswordStrengthLevel;
  if (length < PASSWORD_MIN_LENGTH || score <= 1) {
    level = 1;
  } else if (score === 2) {
    level = 2;
  } else if (score === 3 || score === 4) {
    level = 3;
  } else {
    level = 4;
  }

  return {
    level,
    labelKey: LABEL_KEYS[level],
    percent: level * 25,
    acceptable: length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH,
  };
}

export const PASSWORD_STRENGTH_COLORS: Record<PasswordStrengthLevel, string> = {
  1: 'bg-rose-500',
  2: 'bg-amber-500',
  3: 'bg-sky-500',
  4: 'bg-emerald-500',
};
