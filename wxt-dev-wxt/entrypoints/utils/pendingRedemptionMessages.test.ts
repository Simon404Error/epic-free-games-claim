import {beforeEach, describe, expect, it, vi} from "vitest";
import {fakeBrowser} from "wxt/testing";
import {browser} from "wxt/browser";
import {addPendingRedemption, removePendingRedemption} from "./pendingRedemptionMessages";

beforeEach(() => { fakeBrowser.reset(); vi.restoreAllMocks(); });

describe("cross-context pending redemption messages", () => {
    it("sends an entry to the background instead of replacing its shared storage array", async () => {
        const send = vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue({ok: true} as never);
        const entry = {code: "AAA", platform: "GOG" as const, title: "Game", redeemUrl: "https://www.gog.com/redeem", addedAt: new Date().toISOString()};
        await addPendingRedemption(entry);
        expect(send).toHaveBeenCalledWith({target: "background", action: "addPendingRedemption", data: {entry}});
        expect((await fakeBrowser.storage.local.get("pendingRedemptions")).pendingRedemptions).toBeUndefined();
    });

    it("passes only the dismissed identity, including code-less offer URLs", async () => {
        const send = vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue({ok: true} as never);
        await removePendingRedemption("https://luna.amazon.com/claims/game/details");
        expect(send).toHaveBeenCalledWith({target: "background", action: "removePendingRedemption", data: {key: "https://luna.amazon.com/claims/game/details"}});
        send.mockClear();
        await removePendingRedemption("");
        expect(send).not.toHaveBeenCalled();
    });

    it("reports missing acknowledgements without falling back to an unsafe array write", async () => {
        vi.spyOn(browser.runtime, "sendMessage").mockResolvedValue(undefined);
        const warning = vi.spyOn(console, "error").mockImplementation(() => {});
        await removePendingRedemption("AAA");
        expect(warning).toHaveBeenCalled();
        expect((await fakeBrowser.storage.local.get("pendingRedemptions")).pendingRedemptions).toBeUndefined();
    });
});
