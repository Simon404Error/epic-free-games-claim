import {browser} from "wxt/browser";
import {oncePerPageRun} from "@/entrypoints/utils/oncePerPageRun.ts";
import {
    extractRedeemCodeParam,
    extractRedeemTitleParam,
    findButtonByAnyText,
    findInputByHint,
    setControlledInputValue,
    submitRedeemCode,
} from "@/entrypoints/utils/redeemCode.ts";
import {recordRedeemFallback} from "@/entrypoints/utils/pendingRedemptionMessages.ts";
import {realClick, wait, waitForMatch, waitForPageLoad} from "@/entrypoints/utils/helpers.ts";
import {runtimeContentScriptOptions} from "@/entrypoints/utils/runtimeContentScripts.ts";

interface StashedRedeemCode {
    code: string;
    title: string;
    // The top frame's own URL (account.microsoft.com/billing/redeem?...) —
    // the iframe has no access to it (cross-origin), but it's what the
    // pending-redemption fallback UI needs as a "try again" link, since
    // re-opening it re-triggers this whole flow.
    redeemUrl: string;
}

const { matches, runAt, allFrames, registration } = runtimeContentScriptOptions('microsoft');

// A Windows/Xbox-linked Prime Gaming claim (see primegaming.content.ts) lands
// on account.microsoft.com/billing/redeem with the code appended as our own
// extCode param. Confirmed live: the actual redeem form isn't on that page at
// all — it's rendered inside a cross-origin iframe
// (www.microsoft.com/store/purchase/buynowui/redeemnow), which can't read the
// parent frame's URL (or vice versa) due to the browser's same-origin policy.
// So this one script plays two different roles depending on which of the two
// matched origins it's actually running in: the account.microsoft.com
// instance (top frame) saves the code pending and asks the background to
// stash it under the browser-supplied tab id. The www.microsoft.com instance
// (inside the iframe, hence allFrames in its RUNTIME_CONTENT_SCRIPTS entry)
// polls the background for that same tab's one-time handoff. A shared storage
// slot would let overlapping claim tabs consume each other's codes.
export default defineContentScript({
    matches, runAt, allFrames, registration,
    main(_: any) {
        if (!oncePerPageRun('_myMicrosoftContentScriptInjected' as keyof Window)) {
            return;
        }

        if (location.hostname === 'account.microsoft.com') {
            void stashCodeFromUrl();
        } else {
            void redeemStashedCode();
        }

        async function stashCodeFromUrl() {
            const code = extractRedeemCodeParam(location.search);
            if (!code) return;
            const title = extractRedeemTitleParam(location.search) ?? "Windows game";
            try {
                // The iframe can fail to load, or the background can restart
                // before it takes the code. Save it before that handoff.
                await recordRedeemFallback(code, "Windows", title, location.href);
                const stashed = await browser.runtime.sendMessage({ target: "background", action: "stashMicrosoftRedeemCode" });
                if (stashed !== true) console.warn("[microsoft] couldn't hand the code to the redeem frame; keeping it pending");
            } catch (error: unknown) {
                console.error("[microsoft] couldn't hand the code to the redeem frame:", error);
            }
        }

        // The two frames load independently, so the iframe's script can easily
        // start (and finish checking) before the top frame has stashed
        // anything — polls rather than reading storage once.
        async function waitForStashedCode(timeoutMs = 10000, pollIntervalMs = 250): Promise<StashedRedeemCode | null> {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                try {
                    const stashed: StashedRedeemCode | null = await browser.runtime.sendMessage({
                        target: "background", action: "takeMicrosoftRedeemCode",
                    });
                    if (stashed) return stashed;
                } catch (error: unknown) {
                    console.warn("[microsoft] couldn't read the code handoff:", error);
                }
                await wait(pollIntervalMs);
            }
            return null;
        }

        async function redeemStashedCode() {
            const stashed = await waitForStashedCode();
            if (!stashed) return;
            // The background consumed only this tab's handoff atomically.
            const { code, title, redeemUrl } = stashed;

            try {
                await waitForPageLoad();
                const input = await waitForMatch(() => findInputByHint(document, /code/i));
                if (!input) {
                    // No signal either way on WHY (signed out, a slow load, the
                    // iframe's markup having changed, ...) — whatever the
                    // cause, the code itself must not be lost.
                    await recordRedeemFallback(code, "Windows", title, redeemUrl);
                    return;
                }

                const outcome = await submitRedeemCode(
                    code,
                    input,
                    () => findButtonByAnyText(document, ['Next', 'Redeem', 'Confirm', 'Submit', 'Continue']),
                    setControlledInputValue,
                    realClick,
                    wait,
                );

                // A disappearing button is only a candidate signal: Next can
                // unmount while the Confirm route loads, or an error can replace
                // the form. Until Microsoft's success screen has a verified
                // contract, keep the code and the page even after this hint.
                // A genuinely completed redeem may remain pending for the user
                // to dismiss, but an unfinished one must never be discarded.
                if (outcome === "redeemed") {
                    console.warn("[microsoft] redeem form finished without positive confirmation; keeping the code pending");
                }
                await recordRedeemFallback(code, "Windows", title, redeemUrl);
            } catch (error: unknown) {
                console.error("[microsoft] redeem attempt failed:", error);
                await recordRedeemFallback(code, "Windows", title, redeemUrl);
            }
        }
    },
});
