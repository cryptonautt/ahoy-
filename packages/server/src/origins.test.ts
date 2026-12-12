import { describe, expect, it } from 'vitest';
import { originAllowed, parseOriginRules } from './origins';

describe('origin allowlist', () => {
  const rules = parseOriginRules('https://ahoy.example.com, https://ahoy-*-team.vercel.app ,https://*.preview.dev');
  it('keeps exact entries exact', () => {
    expect(originAllowed('https://ahoy.example.com', rules)).toBe(true);
    expect(originAllowed('https://ahoy.example.com.evil.com', rules)).toBe(false);
    expect(originAllowed('http://ahoy.example.com', rules)).toBe(false);
  });
  it('lets a wildcard stand for one label', () => {
    expect(originAllowed('https://ahoy-git-feature-x1-team.vercel.app', rules)).toBe(true);
    expect(originAllowed('https://ahoy-abc123-team.vercel.app', rules)).toBe(true);
    expect(originAllowed('https://foo.preview.dev', rules)).toBe(true);
  });
  it('rejects look-alikes', () => {
    expect(originAllowed('https://ahoy-a.b-team.vercel.app', rules)).toBe(false);       // dot inside the wildcard
    expect(originAllowed('https://ahoy--team.vercel.app', rules)).toBe(false);          // empty label
    expect(originAllowed('https://ahoy-x-team.vercel.app.evil.com', rules)).toBe(false);
    expect(originAllowed('https://evil.com/ahoy-x-team.vercel.app', rules)).toBe(false);
    expect(originAllowed('https://ahoy-x-team.vercel.app:8443', rules)).toBe(false);
    expect(originAllowed('https://a.b.preview.dev', rules)).toBe(false);
    expect(originAllowed('https://user@foo.preview.dev', rules)).toBe(false);
  });
  it('rejects a missing origin and honours an empty list', () => {
    expect(originAllowed(undefined, rules)).toBe(false);
    expect(parseOriginRules(undefined)).toEqual([]);
  });
});
