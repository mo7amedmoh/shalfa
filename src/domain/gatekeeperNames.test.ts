import { describe, expect, it } from 'vitest';
import { isKnownGatekeeperName } from './gatekeeperNames';

describe('gatekeeper name matching', () => {
  it('uses the same normalization as plan name matching', () => {
    expect(isKnownGatekeeperName(' حَارِس المدرسة ', ['حارس المدرسة'])).toBe(true);
    expect(isKnownGatekeeperName('حارس مدرسة أخرى', ['حارس المدرسة'])).toBe(false);
  });
});
