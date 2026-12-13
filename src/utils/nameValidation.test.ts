import { describe, expect, it } from 'vitest';
import { nameLengthError, requireValidNameLength } from './nameValidation';

describe('name length limits', () => {
  it.each(['Room name', 'Category name', 'Server name', 'Username'])('limits %s by Unicode code points', label => {
    expect(nameLengthError('😀'.repeat(100), label)).toBe('');
    expect(nameLengthError('😀'.repeat(101), label)).toContain(`${label} must be at most 100`);
    expect(() => requireValidNameLength('a'.repeat(101), label)).toThrow('100 characters');
  });
});
