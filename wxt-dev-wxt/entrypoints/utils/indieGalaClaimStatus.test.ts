import {describe, expect, it} from "vitest";
import {Platforms} from "@/entrypoints/enums/platforms.ts";
import type {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {withIndieGalaClaimStatus} from "@/entrypoints/utils/indieGalaClaimStatus.ts";

const game = (link: string, extra: Partial<FreeGame> = {}): FreeGame => ({
    title: "A freebie",
    platform: Platforms.IndieGala,
    link,
    img: "",
    ...extra,
});
const leaper = "https://freebies.indiegala.com/leaper";

describe("withIndieGalaClaimStatus", () => {
    it("marks only matching slugs, including trailing slashes and query/fragment variants", () => {
        const games = [game(leaper), game(`${leaper}/?from=listing#claim`, {claimed: false}),
            game("https://freebies.indiegala.com/last-room")];
        const result = withIndieGalaClaimStatus(games, ["leaper"]);

        expect(result.map((item) => item.claimed)).toEqual([true, true, undefined]);
        expect(result[2]).toBe(games[2]);
    });

    it("leaves unconfirmed games alone rather than treating a listed game as owned", () => {
        const games = [game(leaper), game("https://freebies.indiegala.com/last-room", {claimed: false})];
        expect(withIndieGalaClaimStatus(games, ["different-slug"])).toEqual(games);
        expect(withIndieGalaClaimStatus(games, []).map((item) => item.claimed)).toEqual([undefined, false]);
    });

    it.each([
        "not a URL",
        "https://freebies.indiegala.com/",
        "https://freebies.indiegala.com/?slug=leaper#leaper",
        "https://freebies.indiegala.com/leaper/extra",
        "https://example.com/leaper",
        "https://freebies.indiegala.com.example.com/leaper",
        "http://freebies.indiegala.com/leaper",
        "https://freebies.indiegala.com:8443/leaper",
    ])("does not claim a URL without a reliable freebie slug: %s", (link) => {
        const listed = game(link);
        const result = withIndieGalaClaimStatus([listed], ["", "leaper", "leaper/extra"]);
        expect(result[0]).toBe(listed);
        expect(result[0].claimed).toBeUndefined();
    });

    it("preserves existing claimed flags with empty or unrelated confirmations", () => {
        const games = [game(leaper, {claimed: true}), game("not a URL", {claimed: true})];
        expect(withIndieGalaClaimStatus(games, [])).toBe(games);
        expect(withIndieGalaClaimStatus(games, ["other"]).map((item) => item.claimed)).toEqual([true, true]);
    });

    it("keeps the source listing untouched and reapplies confirmation after refresh", () => {
        const original = Object.freeze(game(leaper, {claimed: false}));
        const listed = [original];
        const result = withIndieGalaClaimStatus(listed, ["leaper"]);
        const refreshed = [game(leaper, {claimed: false, title: "Fresh listing"})];

        expect(result[0]).not.toBe(original);
        expect(original.claimed).toBe(false);
        expect(listed[0]).toBe(original);
        expect(withIndieGalaClaimStatus(refreshed, ["leaper"])[0]).toEqual({...refreshed[0], claimed: true});
        expect(refreshed[0].claimed).toBe(false);
    });
});
