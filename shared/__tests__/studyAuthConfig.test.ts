import { describe, expect, it } from 'vitest';
import { studyIssuer, studyProjectOrigin } from '../studyAuthConfig';

describe('explicit study authentication configuration', () => {
  it('requires a canonical HTTPS project origin and exact issuer path', () => {
    expect(studyProjectOrigin('https://synthetic.example.invalid')).toBe('https://synthetic.example.invalid');
    expect(studyIssuer('https://synthetic.example.invalid/auth/v1')).toBe('https://synthetic.example.invalid/auth/v1');
    for (const bad of [undefined, '', 'http://synthetic.example.invalid', 'https://user:pass@synthetic.example.invalid', 'https://synthetic.example.invalid/', 'https://synthetic.example.invalid/path', 'https://synthetic.example.invalid?x=1', 'https://synthetic.example.invalid#fragment']) expect(() => studyProjectOrigin(bad)).toThrow();
    for (const bad of [undefined, 'https://synthetic.example.invalid', 'https://synthetic.example.invalid/auth/v1/', 'https://synthetic.example.invalid/auth/v1?x=1', 'http://synthetic.example.invalid/auth/v1']) expect(() => studyIssuer(bad)).toThrow();
  });
});
