import type {FreeGame} from "@/entrypoints/types/freeGame.ts";
import {indieGalaFreebieSlug} from "@/entrypoints/utils/indieGalaGiveaway.ts";

// Merge claim-tab confirmations at read time: a refreshed public listing has
// no ownership state and must not replace what the account already confirmed.
export function withIndieGalaClaimStatus(games: FreeGame[], claimedSlugs: readonly string[]): FreeGame[] {
    if (claimedSlugs.length === 0) return games;
    const claimed = new Set(claimedSlugs);
    return games.map((game) => {
        const slug = indieGalaFreebieSlug(game.link);
        return slug !== null && claimed.has(slug) ? {...game, claimed: true} : game;
    });
}
