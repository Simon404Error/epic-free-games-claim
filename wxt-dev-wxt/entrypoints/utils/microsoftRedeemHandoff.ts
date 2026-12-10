import {getStorageItem, setStorageItem} from "@/entrypoints/hooks/useStorage";
import {extractRedeemCodeParam, extractRedeemTitleParam} from "./redeemCode";

export interface MicrosoftRedeemCode {
    code: string;
    title: string;
    redeemUrl: string;
}

type Sender = {url?: string; tab?: {id?: number}; frameId?: number};
const MAX_AGE_MS = 5 * 60 * 1000;
const HANDOFF_KEY = "microsoftRedeemHandoff:";
let handoffWrite: Promise<void> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = handoffWrite.then(operation);
    handoffWrite = result.then(() => {}, () => {});
    return result;
}

function context(sender: Sender): {url: URL; tabId: number} | null {
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId) || tabId! < 0 || !sender.url) return null;
    try {
        const url = new URL(sender.url);
        return url.protocol === "https:" ? {url, tabId: tabId!} : null;
    } catch { return null; }
}

// Only the real top-frame URL supplies the code; a request cannot substitute
// another tab's code or a page-controlled payload. Tab ids isolate concurrent
// claim tabs, and the short lifetime prevents a later iframe reusing an old code.
export async function stashMicrosoftRedeemCode(sender: Sender, now = Date.now()): Promise<boolean> {
    const source = context(sender);
    if (!source || sender.frameId !== 0 || source.url.hostname !== "account.microsoft.com"
        || !/^\/billing\/redeem\/?$/.test(source.url.pathname)) return false;
    const code = extractRedeemCodeParam(source.url.search);
    if (!code) return false;
    const entry = {
        code,
        title: extractRedeemTitleParam(source.url.search) ?? "Windows game",
        redeemUrl: source.url.href,
        at: now,
    };
    await serialize(() => setStorageItem(`${HANDOFF_KEY}${source.tabId}`, entry));
    return true;
}

export async function takeMicrosoftRedeemCode(sender: Sender, now = Date.now()): Promise<MicrosoftRedeemCode | null> {
    const target = context(sender);
    if (!target || !Number.isInteger(sender.frameId) || sender.frameId! <= 0
        || target.url.hostname !== "www.microsoft.com"
        || !/^\/store\/purchase\/buynowui\/redeemnow\/?$/.test(target.url.pathname)) return null;
    return serialize(async () => {
        const key = `${HANDOFF_KEY}${target.tabId}`;
        const entry = await getStorageItem<MicrosoftRedeemCode & {at: number}>(key);
        if (!entry) return null;
        await setStorageItem(key, null);
        if (typeof entry.at !== "number" || now < entry.at || now - entry.at > MAX_AGE_MS
            || typeof entry.code !== "string" || !entry.code || typeof entry.title !== "string"
            || typeof entry.redeemUrl !== "string") return null;
        return {code: entry.code, title: entry.title, redeemUrl: entry.redeemUrl};
    });
}
