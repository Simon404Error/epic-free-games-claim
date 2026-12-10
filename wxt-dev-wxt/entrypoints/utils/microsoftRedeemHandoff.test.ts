import {beforeEach, describe, expect, it} from "vitest";
import {fakeBrowser} from "wxt/testing";
import {stashMicrosoftRedeemCode, takeMicrosoftRedeemCode} from "./microsoftRedeemHandoff";

const top = (id: number, code = "AAA") => ({tab: {id}, frameId: 0,
    url: `https://account.microsoft.com/billing/redeem?extCode=${code}&extTitle=Game+${code}`});
const frame = (id: number) => ({tab: {id}, frameId: 1,
    url: "https://www.microsoft.com/store/purchase/buynowui/redeemnow?market=US"});

beforeEach(() => fakeBrowser.reset());

describe("Microsoft per-tab redeem handoff", () => {
    it("delivers each code to its own checkout when two claims overlap", async () => {
        await Promise.all([stashMicrosoftRedeemCode(top(1, "AAA")), stashMicrosoftRedeemCode(top(2, "BBB"))]);
        const results = await Promise.all([takeMicrosoftRedeemCode(frame(1)), takeMicrosoftRedeemCode(frame(2))]);
        expect(results.map((entry) => entry?.code)).toEqual(["AAA", "BBB"]);
        expect(results[0]?.title).toBe("Game AAA");
        expect(results[0]?.redeemUrl).toContain("extCode=AAA");
    });

    it("consumes a code only once even when two frames poll simultaneously", async () => {
        await stashMicrosoftRedeemCode(top(1));
        const results = await Promise.all([takeMicrosoftRedeemCode(frame(1)), takeMicrosoftRedeemCode(frame(1))]);
        expect(results.filter(Boolean)).toHaveLength(1);
        expect(await takeMicrosoftRedeemCode(frame(1))).toBeNull();
    });

    it("cannot read another tab's code or the old global slot", async () => {
        await fakeBrowser.storage.local.set({pendingMicrosoftRedeemCode: {code: "OLD"}});
        await stashMicrosoftRedeemCode(top(1));
        expect(await takeMicrosoftRedeemCode(frame(2))).toBeNull();
        expect((await takeMicrosoftRedeemCode(frame(1)))?.code).toBe("AAA");
    });

    it("expires unconsumed codes after five minutes", async () => {
        await stashMicrosoftRedeemCode(top(1), 1000);
        expect(await takeMicrosoftRedeemCode(frame(1), 1000 + 5 * 60 * 1000 + 1)).toBeNull();
        expect(await takeMicrosoftRedeemCode(frame(1), 1001)).toBeNull();
    });

    it("rejects unrelated hosts, paths, frames and missing tab identities", async () => {
        for (const sender of [
            {...top(1), frameId: 1}, {...top(1), url: "https://example.com/billing/redeem?extCode=AAA"},
            {...top(1), url: "https://account.microsoft.com/profile?extCode=AAA"},
            {...top(1), tab: undefined}, {...top(1), url: "http://account.microsoft.com/billing/redeem?extCode=AAA"},
        ]) expect(await stashMicrosoftRedeemCode(sender)).toBe(false);
        await stashMicrosoftRedeemCode(top(1));
        for (const sender of [
            {...frame(1), frameId: 0}, {...frame(1), url: "https://example.com/store/purchase/buynowui/redeemnow"},
            {...frame(1), url: "https://www.microsoft.com/other"}, {...frame(1), tab: undefined},
        ]) expect(await takeMicrosoftRedeemCode(sender)).toBeNull();
        expect((await takeMicrosoftRedeemCode(frame(1)))?.code).toBe("AAA");
    });
});
