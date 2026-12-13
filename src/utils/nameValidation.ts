import { VALIDATION } from '../constants';
import { countUnicodeCodePoints } from './unicode';

export const nameLengthError = (name: string, label: string): string =>
  countUnicodeCodePoints(name.trim()) > VALIDATION.MAX_NAME_LENGTH
    ? `${label} must be at most ${VALIDATION.MAX_NAME_LENGTH} characters.`
    : '';

export const requireValidNameLength = (name: string, label: string): void => {
  const error = nameLengthError(name, label);
  if (error) throw new Error(error);
};
