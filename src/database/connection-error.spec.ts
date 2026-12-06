import { isWrongPassword, wrongPasswordHint } from './connection-error.js';

describe('wrong database password', () => {
  it('is recognised by its SQLSTATE only', () => {
    expect(isWrongPassword({ code: '28P01' })).toBe(true);
    expect(isWrongPassword({ code: 'ECONNREFUSED' })).toBe(false);
    expect(isWrongPassword(null)).toBe(false);
  });

  it('names the user and the env file pitfalls', () => {
    const hint = wrongPasswordHint('templater');
    expect(hint).toContain('"templater"');
    expect(hint).toContain("DATABASE_PASSWORD='p#ss'");
    expect(hint).toContain('DATABASE_PASSWORD_FILE');
  });
});
