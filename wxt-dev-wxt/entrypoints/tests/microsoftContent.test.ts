import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deps = vi.hoisted(() => ({
    getStorageItem: vi.fn(),
    setStorageItem: vi.fn(),
    incrementCounter: vi.fn(),
    closeCurrentTab: vi.fn(),
    recordRedeemFallback: vi.fn(),
    removePendingRedemption: vi.fn(),
    sendMessage: vi.fn(),
}));

vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: deps.sendMessage } } }));

vi.mock('@/entrypoints/hooks/useStorage.ts', () => ({
    getStorageItem: deps.getStorageItem,
    setStorageItem: deps.setStorageItem,
}));
vi.mock('@/entrypoints/utils/oncePerPageRun.ts', () => ({ oncePerPageRun: () => true }));
vi.mock('@/entrypoints/utils/contentMessaging.ts', () => ({ closeCurrentTab: deps.closeCurrentTab }));
vi.mock('@/entrypoints/utils/pendingRedemptionMessages.ts', () => ({
    recordRedeemFallback: deps.recordRedeemFallback,
    removePendingRedemption: deps.removePendingRedemption,
}));
vi.mock('@/entrypoints/utils/helpers.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/entrypoints/utils/helpers.ts')>()),
    incrementCounter: deps.incrementCounter,
    waitForPageLoad: async () => {},
}));

const code = 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE';
const redeemUrl = `https://account.microsoft.com/billing/redeem?extCode=${code}`;

async function startRedeem() {
    vi.stubGlobal('defineContentScript', (options: unknown) => options);
    const { default: script } = await import('../microsoft.content');
    script.main({} as never);
    await vi.advanceTimersByTimeAsync(0);
}

// The real submitRedeemCode runs here. Only the cross-frame storage and
// external effects are mocked, so these cases cover its candidate signal
// being interpreted by the Microsoft content script.
describe('Microsoft redeem confirmation', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        document.body.innerHTML = '<input id="tokenCode"><button>Next</button>';
        let stashed: unknown = { code, title: 'Game', redeemUrl };
        deps.getStorageItem.mockImplementation(async () => stashed);
        deps.setStorageItem.mockImplementation(async (_key, value) => { stashed = value; });
        deps.recordRedeemFallback.mockResolvedValue(undefined);
        deps.removePendingRedemption.mockResolvedValue(undefined);
        deps.incrementCounter.mockResolvedValue(undefined);
        deps.closeCurrentTab.mockResolvedValue(undefined);
        deps.sendMessage.mockImplementation(async (request) => request.action === 'takeMicrosoftRedeemCode'
            ? { code, title: 'Game', redeemUrl }
            : true);
        vi.stubGlobal('location', new URL('https://www.microsoft.com/store/purchase/buynowui/redeemnow'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('saves the top-frame code before asking the background to hand it off', async () => {
        vi.stubGlobal('location', new URL(redeemUrl));
        let saved!: () => void;
        deps.recordRedeemFallback.mockImplementation(() => new Promise<void>((resolve) => { saved = resolve; }));
        await startRedeem();

        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(code, 'Windows', 'Windows game', redeemUrl);
        expect(deps.sendMessage).not.toHaveBeenCalled();
        saved();
        await vi.advanceTimersByTimeAsync(0);

        expect(deps.sendMessage).toHaveBeenCalledWith({ target: 'background', action: 'stashMicrosoftRedeemCode' });
        expect(deps.setStorageItem).not.toHaveBeenCalled();
    });

    it('keeps the saved code and top-frame page when the handoff fails', async () => {
        vi.stubGlobal('location', new URL(redeemUrl));
        deps.sendMessage.mockRejectedValue(new Error('background unavailable'));
        await startRedeem();

        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(code, 'Windows', 'Windows game', redeemUrl);
        expect(deps.sendMessage).toHaveBeenCalledWith({ target: 'background', action: 'stashMicrosoftRedeemCode' });
        expect(deps.closeCurrentTab).not.toHaveBeenCalled();
    });

    it('polls the background for this iframe and ignores the old global slot', async () => {
        const ownCode = 'FFFFF-GGGGG-HHHHH-IIIII-JJJJJ';
        deps.sendMessage.mockResolvedValueOnce(null).mockResolvedValue({ code: ownCode, title: 'Own game', redeemUrl });
        (document.querySelector('button') as HTMLButtonElement).disabled = true;
        await startRedeem();
        await vi.advanceTimersByTimeAsync(250);

        expect(deps.sendMessage).toHaveBeenCalledTimes(2);
        expect(deps.sendMessage).toHaveBeenLastCalledWith({ target: 'background', action: 'takeMicrosoftRedeemCode' });
        expect((document.querySelector('input') as HTMLInputElement).value).toBe(ownCode);
        expect(deps.getStorageItem).not.toHaveBeenCalled();
        expect(deps.setStorageItem).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(21_000);
        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(ownCode, 'Windows', 'Own game', redeemUrl);
    });

    it('keeps the code and page when Next unmounts while the Confirm step is still loading', async () => {
        document.querySelector('button')!.addEventListener('click', (event) => {
            (event.currentTarget as HTMLElement).remove();
            // A slow preview route has not redeemed anything yet.
            setTimeout(() => {
                document.body.insertAdjacentHTML('beforeend', '<button>Confirm</button>');
            }, 3000);
        });
        await startRedeem();
        await vi.advanceTimersByTimeAsync(1500);

        expect(deps.incrementCounter).not.toHaveBeenCalled();
        expect(deps.removePendingRedemption).not.toHaveBeenCalled();
        expect(deps.closeCurrentTab).not.toHaveBeenCalled();
        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(code, 'Windows', 'Game', redeemUrl);
    });

    it('keeps an error screen without a submit button unconfirmed', async () => {
        document.querySelector('button')!.addEventListener('click', () => {
            document.body.innerHTML = '<div role="alert">This code is not valid in your region.</div>';
        });
        await startRedeem();
        await vi.advanceTimersByTimeAsync(1500);

        expect(deps.incrementCounter).not.toHaveBeenCalled();
        expect(deps.removePendingRedemption).not.toHaveBeenCalled();
        expect(deps.closeCurrentTab).not.toHaveBeenCalled();
        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(code, 'Windows', 'Game', redeemUrl);
    });

    it('keeps a blocked code pending when the submit button never becomes enabled', async () => {
        (document.querySelector('button') as HTMLButtonElement).disabled = true;
        await startRedeem();
        await vi.advanceTimersByTimeAsync(21_000);

        expect(deps.incrementCounter).not.toHaveBeenCalled();
        expect(deps.removePendingRedemption).not.toHaveBeenCalled();
        expect(deps.closeCurrentTab).not.toHaveBeenCalled();
        expect(deps.recordRedeemFallback).toHaveBeenCalledWith(code, 'Windows', 'Game', redeemUrl);
    });
});
