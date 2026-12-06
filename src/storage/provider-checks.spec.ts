import { storageWarnings } from './provider-checks.js';

const r2 = {
  S3_ENDPOINT:
    'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
  S3_REGION: 'auto',
  S3_ACCESS_KEY_ID: 'a'.repeat(32),
  S3_SECRET_ACCESS_KEY: 'b'.repeat(64),
};

describe('storageWarnings', () => {
  it('accepts a correct R2 setup', () => {
    expect(storageWarnings(r2)).toEqual([]);
    expect(storageWarnings({ ...r2, S3_REGION: 'us-east-1' })).toEqual([]);
  });

  it('flags a wrong region and a token used as the secret', () => {
    const warnings = storageWarnings({
      ...r2,
      S3_REGION: 'weur',
      S3_SECRET_ACCESS_KEY: 'cf-api-token-value-not-the-secret',
    });
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/S3_REGION=auto/);
    expect(warnings[1]).toMatch(/Secret Access Key/);
  });

  it('says nothing for other providers', () => {
    expect(
      storageWarnings({
        ...r2,
        S3_ENDPOINT: 'https://s3.example.com',
        S3_REGION: 'weur',
      }),
    ).toEqual([]);
    expect(storageWarnings({ ...r2, S3_ENDPOINT: undefined })).toEqual([]);
  });
});
