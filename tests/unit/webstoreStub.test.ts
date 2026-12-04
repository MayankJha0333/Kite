import { describe, expect, it } from 'vitest';
import { webstoreStubScript } from '../../src/shared/webstoreStub';

describe('the Web Store stand-in', () => {
  it('is a valid script that carries the version it was given', () => {
    const script = webstoreStubScript('156.0.1.2');
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('"156.0.1.2"');
    expect(script).toContain('beginInstallWithManifest3');
  });
});
