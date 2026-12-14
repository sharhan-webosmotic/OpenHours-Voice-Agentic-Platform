import { describe, expect, it } from 'vitest';
import { toBasePath } from './basePath';

describe('toBasePath', () => {
  it('is empty when the console is served at the root of a host', () => {
    expect(toBasePath('/')).toBe('');
  });

  it('drops the trailing slash when the console is served under a path', () => {
    expect(toBasePath('/admin/')).toBe('/admin');
  });
});
