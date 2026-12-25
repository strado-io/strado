import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBrowserTabIds, readBrowserTabs, rememberBrowserTab, rememberBrowserTabIds, rememberBrowserUrl } from '../hooks/browserTabs';
import { readKbTabIds, rememberKbSelection, rememberKbTab, rememberKbTabIds } from '../hooks/kbTabs';

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); });

describe('saved tabs', () => {
  it('a full localStorage does not stop a tab from opening', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => {
      rememberBrowserTab('/w', true); rememberBrowserTabIds('/w', ['2']); rememberBrowserUrl('/w', 'http://x');
      rememberKbTab('/w', true); rememberKbTabIds('/w', ['2']); rememberKbSelection('/w', '1', 'a.md');
    }).not.toThrow();
  });

  it('keeps paths and extra ids; tab 1, junk and closed ones are left out', () => {
    rememberBrowserTab('/a', true); rememberBrowserTab('/b', true); rememberBrowserTab('/a', false);
    expect(readBrowserTabs()).toEqual(new Set(['/b']));
    for (const [read, remember] of [[readBrowserTabIds, rememberBrowserTabIds], [readKbTabIds, rememberKbTabIds]] as const) {
      remember('/a', ['1', '2', '2', 'x']);
      expect(read()).toEqual({ '/a': ['2'] });
      remember('/a', []);
      expect(read()).toEqual({});
    }
    localStorage.setItem('strado:browser-tab-ids', '{"/a":["3",4],"/b":"junk"}');
    expect(readBrowserTabIds()).toEqual({ '/a': ['3'] });
  });
});
