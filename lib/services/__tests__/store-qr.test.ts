import { describe, expect, it } from 'vitest';
import {
  extractQrIdentifierFromInput,
  findStoreByQrIdentifier,
  formatStoreQrUrl,
  parseStoreQrUrl,
  validateQrIdentifier,
} from '@/lib/services/store-qr';

describe('store-qr parser and uniqueness helpers', () => {
  it('accepts canonical externally generated Store QR URLs', () => {
    for (const identifier of ['k3FmuC7bhKud7WZ', 'v0p0aT4MvsoCCCr', 'FoRMTDo853NE888']) {
      const url = `https://zetaassist.in/store/${identifier}`;
      const result = parseStoreQrUrl(url);
      expect(result).toEqual({
        valid: true,
        identifier,
        canonicalUrl: url,
      });
    }
  });

  it('rejects invalid schemes, wrong domains, ports, queries, hashes, traversal, and multi-segment paths', () => {
    const invalidUrls = [
      '',
      '   ',
      'http://zetaassist.in/store/k3FmuC7bhKud7WZ',
      'https://example.com/store/k3FmuC7bhKud7WZ',
      'https://sub.zetaassist.in/store/k3FmuC7bhKud7WZ',
      'https://zetaassist.in:8443/store/k3FmuC7bhKud7WZ',
      'https://zetaassist.in/stores/k3FmuC7bhKud7WZ',
      'https://zetaassist.in/store/',
      'https://zetaassist.in/store/k3FmuC7bhKud7WZ/extra',
      'https://zetaassist.in/store/k3FmuC7bhKud7WZ?ref=1',
      'https://zetaassist.in/store/k3FmuC7bhKud7WZ#top',
      'https://zetaassist.in/store/../secret',
      'https://zetaassist.in/store/%2e%2e',
      'https://zetaassist.in/store/bad id',
      'https://user:pass@zetaassist.in/store/k3FmuC7bhKud7WZ',
    ];

    for (const url of invalidUrls) {
      const res = parseStoreQrUrl(url);
      expect(res.valid, `Expected ${url} to be rejected`).toBe(false);
    }
  });

  it('validates standalone identifiers and mixed URL/identifier admin inputs', () => {
    expect(validateQrIdentifier('k3FmuC7bhKud7WZ')).toEqual({
      valid: true,
      identifier: 'k3FmuC7bhKud7WZ',
      canonicalUrl: 'https://zetaassist.in/store/k3FmuC7bhKud7WZ',
    });
    expect(validateQrIdentifier('store-hub_01').valid).toBe(true);
    expect(validateQrIdentifier('bad/id').valid).toBe(false);
    expect(validateQrIdentifier('').valid).toBe(false);

    expect(extractQrIdentifierFromInput('  v0p0aT4MvsoCCCr  ')).toEqual({
      valid: true,
      identifier: 'v0p0aT4MvsoCCCr',
      canonicalUrl: 'https://zetaassist.in/store/v0p0aT4MvsoCCCr',
    });
    expect(extractQrIdentifierFromInput('https://zetaassist.in/store/FoRMTDo853NE888')).toEqual({
      valid: true,
      identifier: 'FoRMTDo853NE888',
      canonicalUrl: 'https://zetaassist.in/store/FoRMTDo853NE888',
    });
    expect(extractQrIdentifierFromInput('https://wrong.example/store/FoRMTDo853NE888').valid).toBe(
      false
    );
  });

  it('detects duplicate qrIdentifier while ignoring excludeStoreId', () => {
    const stores = [
      { id: 'str_01', name: 'Alpha', code: 'A1', qrIdentifier: 'k3FmuC7bhKud7WZ' },
      { id: 'str_02', name: 'Beta', code: 'B2', qrIdentifier: null },
    ];

    expect(findStoreByQrIdentifier(stores, 'k3FmuC7bhKud7WZ')?.id).toBe('str_01');
    expect(findStoreByQrIdentifier(stores, 'k3FmuC7bhKud7WZ', 'str_01')).toBeNull();
    expect(findStoreByQrIdentifier(stores, 'v0p0aT4MvsoCCCr')).toBeNull();
    expect(formatStoreQrUrl('k3FmuC7bhKud7WZ')).toBe('https://zetaassist.in/store/k3FmuC7bhKud7WZ');
  });
});
