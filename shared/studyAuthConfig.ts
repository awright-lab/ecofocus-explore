/** Trusted deployment configuration only; never derive the issuer from a request. */
export function studyProjectOrigin(value: string | undefined): string {
  if (!value) throw new Error('Study authentication is not configured.');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid study authentication configuration.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || value !== url.origin) throw new Error('Invalid study authentication configuration.');
  return url.origin;
}
export function studyIssuer(value: string | undefined): string {
  if (!value || !value.endsWith('/auth/v1')) throw new Error('Invalid study authentication issuer.');
  const origin = studyProjectOrigin(value.slice(0, -'/auth/v1'.length));
  return `${origin}/auth/v1`;
}
