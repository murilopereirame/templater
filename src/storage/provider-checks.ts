/**
 * Settings that make a provider answer "SignatureDoesNotMatch", caught at
 * startup with a hint instead. Only Cloudflare R2 for now: its keys and
 * regions are easy to mix up with Cloudflare's other ones.
 */
export function storageWarnings(env: {
  S3_ENDPOINT?: string;
  S3_REGION: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
}): string[] {
  if (
    !env.S3_ENDPOINT ||
    !/\.r2\.cloudflarestorage\.com$/i.test(new URL(env.S3_ENDPOINT).hostname)
  ) {
    return [];
  }
  const warnings: string[] = [];
  if (!['auto', 'us-east-1', ''].includes(env.S3_REGION)) {
    warnings.push(
      `S3_REGION is "${env.S3_REGION}", but R2 signs requests with the region "auto": set S3_REGION=auto (location hints like weur are chosen when the bucket is created, not here).`,
    );
  }
  if (!/^[0-9a-f]{64}$/i.test(env.S3_SECRET_ACCESS_KEY)) {
    warnings.push(
      'S3_SECRET_ACCESS_KEY does not look like an R2 secret (64 hex characters). Use the "Secret Access Key" shown when the R2 API token is created, not the token value itself.',
    );
  }
  if (!/^[0-9a-f]{32}$/i.test(env.S3_ACCESS_KEY_ID)) {
    warnings.push(
      'S3_ACCESS_KEY_ID does not look like an R2 access key id (32 hex characters). Use the "Access Key ID" of the R2 API token, not your account id.',
    );
  }
  return warnings;
}
