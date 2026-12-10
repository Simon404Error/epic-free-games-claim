// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing';
import {background} from '@/entrypoints/background';
import {getStorageItem} from '@/entrypoints/hooks/useStorage';
import {PENDING_REDEMPTIONS_STORAGE_KEY, type PendingRedemption} from '@/entrypoints/utils/pendingRedemptions';

const extensionId = 'state-audit-extension';
const sender = {id: extensionId};
const a: PendingRedemption = {code: 'SYNTHETIC-A', platform: 'GOG', title: 'A', redeemUrl: 'https://www.gog.com/redeem', addedAt: '2026-12-11T00:00:00.000Z'};
const b: PendingRedemption = {...a, code: 'SYNTHETIC-B', platform: 'Windows', title: 'B', redeemUrl: 'https://account.microsoft.com/billing/redeem'};
const drain = () => new Promise<void>(resolve => setImmediate(resolve));
function barrier() {let resolve!: () => void; const promise = new Promise<void>(r => {resolve = r;}); return {promise, resolve};}
const add = (entry: unknown, from = sender) => background.receiveMessage({target: 'background', action: 'addPendingRedemption', data: {entry}}, from);
const remove = (key: string, from = sender) => background.receiveMessage({target: 'background', action: 'removePendingRedemption', data: {key}}, from);
beforeEach(() => {
  fakeBrowser.reset();
  Object.defineProperty(fakeBrowser.runtime, 'id', {value: extensionId, writable: true, configurable: true});
});
afterEach(() => vi.restoreAllMocks());

describe('Microsoft redeem background commands', () => {
  const topUrl = 'https://account.microsoft.com/billing/redeem?extCode=SYNTHETIC-A&extTitle=Game+A';
  let tab: Awaited<ReturnType<typeof fakeBrowser.tabs.create>>;
  beforeEach(async () => {
    await fakeBrowser.windows.create({focused: true});
    tab = await fakeBrowser.tabs.create({url: topUrl});
  });
  const top = () => ({id: extensionId, tab, frameId: 0, url: topUrl});
  const frame = () => ({id: extensionId, tab, frameId: 1, url: 'https://www.microsoft.com/store/purchase/buynowui/redeemnow'});
  it('passes the browser sender to the tab-scoped handoff and consumes it once', async () => {
    expect(await background.receiveMessage({target: 'background', action: 'stashMicrosoftRedeemCode'}, top())).toBe(true);
    expect(await background.receiveMessage({target: 'background', action: 'takeMicrosoftRedeemCode'}, frame())).toEqual({code: 'SYNTHETIC-A', title: 'Game A', redeemUrl: topUrl});
    expect(await background.receiveMessage({target: 'background', action: 'takeMicrosoftRedeemCode'}, frame())).toBeNull();
  });
  it('rejects foreign and missing senders before reaching the handoff', async () => {
    for (const from of [undefined, {...top(), id: 'another-extension'}, {...top(), id: undefined}]) {
      expect(await background.receiveMessage({target: 'background', action: 'stashMicrosoftRedeemCode'}, from)).toBe(false);
    }
    expect(await background.receiveMessage({target: 'background', action: 'stashMicrosoftRedeemCode'}, top())).toBe(true);
    expect(await background.receiveMessage({target: 'background', action: 'takeMicrosoftRedeemCode'}, {...frame(), id: 'another-extension'})).toBeNull();
    expect(await background.receiveMessage({target: 'background', action: 'takeMicrosoftRedeemCode'}, frame())).toMatchObject({code: 'SYNTHETIC-A'});
  });
});

describe('pending redemption background commands', () => {
  it('preserves two simultaneous content additions and acknowledges persisted entries', async () => {
    expect(await Promise.all([add(a), add(b)])).toEqual([{ok: true}, {ok: true}]);
    expect((await getStorageItem<PendingRedemption[]>(PENDING_REDEMPTIONS_STORAGE_KEY))?.map(entry => entry.code).sort()).toEqual([a.code, b.code]);
  });

  it('does not acknowledge an add until its storage write completes', async () => {
    const entered = barrier();
    const release = barrier();
    const original = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
    vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementation(async (items: Record<string, unknown>) => {
      if (Object.hasOwn(items, PENDING_REDEMPTIONS_STORAGE_KEY)) {entered.resolve(); await release.promise;}
      await original(items);
    });
    let settled = false;
    const pending = add(a).then(result => {settled = true; return result;});
    try {
      await entered.promise;
      await drain();
      expect(settled).toBe(false);
      release.resolve();
      expect(await pending).toEqual({ok: true});
      expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([a]);
    } finally {release.resolve(); await Promise.allSettled([pending]);}
  });

  it('removes a code-less offer by its URL without losing a concurrent new code', async () => {
    const missing = {...a, code: '', redeemUrl: 'https://luna.amazon.com/claims/a/details'};
    await add(missing);
    expect(await Promise.all([remove(missing.redeemUrl), add(b)])).toEqual([{ok: true}, {ok: true}]);
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([b]);
    expect(await remove('')).toEqual({ok: true});
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([b]);
  });

  it.each([undefined, null, {}, {...a, platform: 'Unknown'}, {...a, title: 1}, {...a, redeemUrl: 'javascript:alert(1)'}, {...a, addedAt: 'invalid'}, {...a, reasonKey: 'unknown'}])(
    'rejects malformed additions without touching storage: %j', async entry => {
      expect(await add(entry)).toEqual({ok: false});
      expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toBeNull();
    }
  );

  it('rejects missing or foreign extension senders for add and remove', async () => {
    await add(a);
    for (const from of [undefined, {}, {id: 'another-extension'}]) {
      expect(await background.receiveMessage({target: 'background', action: 'addPendingRedemption', data: {entry: b}}, from)).toEqual({ok: false});
      expect(await background.receiveMessage({target: 'background', action: 'removePendingRedemption', data: {key: a.code}}, from)).toEqual({ok: false});
    }
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([a]);
  });

  it('rejects invalid remove keys', async () => {
    expect(await background.receiveMessage({target: 'background', action: 'removePendingRedemption', data: {key: null}}, sender)).toEqual({ok: false});
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toBeNull();
  });

  it('does not acknowledge failed storage and lets the next command continue', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('synthetic pending write failure'));
    await expect(add(a)).rejects.toThrow('synthetic pending write failure');
    expect(await add(b)).toEqual({ok: true});
    expect(await getStorageItem(PENDING_REDEMPTIONS_STORAGE_KEY)).toEqual([b]);
  });
});
