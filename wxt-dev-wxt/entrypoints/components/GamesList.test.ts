import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {act, createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {fakeBrowser} from "wxt/testing";
import GamesList from "@/entrypoints/components/GamesList.tsx";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {INDIEGALA_CLAIMED_KEY} from "@/entrypoints/utils/indieGalaGiveaway.ts";
import {t} from "@/entrypoints/utils/i18n.ts";

const game = (slug: string, extra: Partial<FreeGame> = {}): FreeGame => ({
    title: slug,
    platform: Platforms.IndieGala,
    link: `https://freebies.indiegala.com/${slug}`,
    img: "",
    ...extra,
});

describe("GamesList IndieGala claim confirmations", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        fakeBrowser.reset();
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function mount(games: FreeGame[], claimed: string[] = []) {
        await fakeBrowser.storage.local.set({indieGalaGames: games, [INDIEGALA_CLAIMED_KEY]: claimed});
        await act(async () => root.render(createElement(GamesList)));
    }

    function card(title: string): HTMLElement {
        const found = Array.from(container.querySelectorAll<HTMLElement>(".game-card"))
            .find((item) => item.querySelector(".game-title")?.textContent === title);
        expect(found, `card for ${title}`).toBeDefined();
        return found!;
    }

    function expectClaimed(title: string) {
        const item = card(title);
        expect(item.classList.contains("claimed")).toBe(true);
        expect(item.querySelector(".game-claimed")?.textContent).toBe(t("gameInLibrary"));
        expect(item.querySelector("button.game-skip")).toBeNull();
    }

    it("renders confirmed slugs as in-library while unconfirmed games still offer Skip", async () => {
        await mount([game("leaper"), game("last-room")], ["leaper"]);

        expectClaimed("leaper");
        expect(card("last-room").querySelector(".game-claimed")).toBeNull();
        expect(card("last-room").querySelector("button.game-skip")?.textContent).toBe(t("gameSkip"));
    });

    it("updates an open list on confirmation and keeps it claimed after a fresh listing", async () => {
        await mount([game("leaper", {claimed: false})]);
        expect(card("leaper").querySelector("button.game-skip")?.textContent).toBe(t("gameSkip"));

        await act(async () => {
            await fakeBrowser.storage.local.set({[INDIEGALA_CLAIMED_KEY]: ["leaper"]});
        });
        expectClaimed("leaper");

        const refreshed = game("leaper", {title: "Leaper refreshed", claimed: false});
        await act(async () => {
            await fakeBrowser.storage.local.set({indieGalaGames: [refreshed]});
        });
        expectClaimed("Leaper refreshed");
        expect(await fakeBrowser.storage.local.get(["indieGalaGames", INDIEGALA_CLAIMED_KEY])).toEqual({
            indieGalaGames: [refreshed],
            [INDIEGALA_CLAIMED_KEY]: ["leaper"],
        });
    });

    it("preserves an existing claimed flag when the confirmation list is empty", async () => {
        await mount([game("owned", {claimed: true})]);
        expectClaimed("owned");
    });

    it("does not infer ownership from invalid or unrelated product URLs", async () => {
        const games = [
            game("home", {link: "https://freebies.indiegala.com/"}),
            game("wrong-host", {link: "https://example.com/leaper"}),
            game("nested", {link: "https://freebies.indiegala.com/leaper/extra"}),
            game("broken", {link: "not a URL"}),
        ];
        await mount(games, ["", "leaper"]);

        for (const listed of games) {
            expect(card(listed.title).classList.contains("claimed")).toBe(false);
            expect(card(listed.title).querySelector(".game-claimed")).toBeNull();
        }
    });
});
