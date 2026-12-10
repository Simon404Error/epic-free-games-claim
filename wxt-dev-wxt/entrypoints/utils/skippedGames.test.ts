// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem, setStorageItem } from '@/entrypoints/hooks/useStorage';
import { Platforms } from '@/entrypoints/enums/platforms';
import { FreeGame } from '@/entrypoints/types/freeGame';
import {
  SKIPPED_GAMES_KEY,
  clearSkippedGames,
  getSkippedGames,
  isGameSkipped,
  isSkipKey,
  pruneSkippedGames,
  pruneStoredSkippedGames,
  readSkippedGames,
  setGameSkipped,
  skipKey,
  withoutSkippedGames,
} from '../utils/skippedGames';

function game(overrides: Partial<FreeGame> = {}): FreeGame {
  return {
    title: 'Some Game',
    platform: Platforms.Epic,
    link: 'https://store.epicgames.com/en-US/p/some-game-0befd9',
    img: '/icon/128.png',
    ...overrides,
  };
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('skipKey', () => {
  it('uses the Epic product key, not the locale or the query', () => {
    expect(skipKey(game())).toBe('epic:p/some-game-0befd9');
    expect(skipKey(game({ link: 'https://store.epicgames.com/p/some-game-0befd9?lang=de-DE' })))
      .toBe('epic:p/some-game-0befd9');
  });

  it('keeps a bundle apart from a product of the same slug', () => {
    expect(skipKey(game({ link: 'https://store.epicgames.com/en-US/bundle/some-bundle' })))
      .toBe('epic:bundle/some-bundle');
  });

  // The hub link stands for no single game: skipping it would skip every game
  // that falls back to it.
  it('gives no key to an Epic link that names no product', () => {
    expect(skipKey(game({ link: 'https://store.epicgames.com/en-US/free-games' }))).toBeNull();
  });

  it('keys each other store by its own link, under its own platform', () => {
    expect(skipKey(game({ platform: Platforms.Steam, link: 'https://store.steampowered.com/app/1/' })))
      .toBe('steam:https://store.steampowered.com/app/1/');
    expect(skipKey(game({ platform: Platforms.GOG, link: 'https://www.gog.com/giveaway/1' })))
      .toBe('gog:https://www.gog.com/giveaway/1');
    expect(skipKey(game({ platform: Platforms.IndieGala, link: 'https://freebies.indiegala.com/leaper' })))
      .toBe('indiegala:https://freebies.indiegala.com/leaper');
  });

  // Prime's link is rewritten to the user's own Luna site on every run, so the
  // host must not take part in the key or the entry would never match again.
  it("keys a Prime offer by its Luna path, whichever regional site it is on", () => {
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.com/claims/home?x=1' })))
      .toBe('prime:/claims/home');
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.de/claims/home' })))
      .toBe('prime:/claims/home');
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://luna.amazon.co.uk/claims/home' })))
      .toBe('prime:/claims/home');
  });

  it('gives no Prime key to a link outside the Luna sites', () => {
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'https://example.com/claims/home' })))
      .toBeNull();
    expect(skipKey(game({ platform: Platforms.PrimeGaming, link: 'not a url' }))).toBeNull();
  });

  it('gives no key to a game with no link', () => {
    expect(skipKey(game({ platform: Platforms.Steam, link: '' }))).toBeNull();
  });
});

describe('readSkippedGames', () => {
  it('reads what was stored and drops anything that is not a timestamp', () => {
    expect(readSkippedGames({ 'epic:p/a': '2026-12-11T00:00:00.000Z', 'epic:p/b': 7 }))
      .toEqual({ 'epic:p/a': '2026-12-11T00:00:00.000Z' });
  });

  it('reads nothing stored, a list and a null as no record', () => {
    expect(readSkippedGames(null)).toEqual({});
    expect(readSkippedGames(undefined)).toEqual({});
    expect(readSkippedGames(['epic:p/a'])).toEqual({});
    expect(readSkippedGames('nonsense')).toEqual({});
  });
});

describe('isGameSkipped / withoutSkippedGames', () => {
  it('filters out the games the user skipped, and only those', () => {
    const skipped = { 'epic:p/a': '2026-12-11T00:00:00.000Z' };
    const a = game({ title: 'A', link: 'https://store.epicgames.com/en-US/p/a' });
    const b = game({ title: 'B', link: 'https://store.epicgames.com/en-US/p/b' });

    expect(isGameSkipped(a, skipped)).toBe(true);
    expect(isGameSkipped(b, skipped)).toBe(false);
    expect(withoutSkippedGames([a, b], skipped).map((g) => g.title)).toEqual(['B']);
  });

  it('keeps every game when nothing is skipped', () => {
    const games = [game(), game({ platform: Platforms.Steam, link: 'https://store.steampowered.com/app/2/' })];
    expect(withoutSkippedGames(games, {})).toEqual(games);
  });
});

// Pruned to what's listed, so an entry cannot outlive its giveaway: skipping
// this week's freebie says nothing about the same game when it is free again.
describe('pruneSkippedGames', () => {
  it('drops an Epic entry once the game is no longer listed', () => {
    const skipped = {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'epic:p/still-free': '2026-12-01T00:00:00.000Z',
    };
    const listed = [game({ link: 'https://store.epicgames.com/en-US/p/still-free' })];

    expect(pruneSkippedGames(skipped, Platforms.Epic, listed))
      .toEqual({ 'epic:p/still-free': '2026-12-01T00:00:00.000Z' });
  });

  it("leaves another store's entries alone", () => {
    const skipped = {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'steam:https://store.steampowered.com/app/1/': '2026-12-01T00:00:00.000Z',
    };

    // Steam's list says nothing about Epic's entries.
    expect(pruneSkippedGames(skipped, Platforms.Steam, [])).toEqual({
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
    });
  });

  // A store with nothing free prunes its own record: the giveaway is over.
  it('drops every entry of a platform whose list is empty', () => {
    const skipped = { 'gog:https://www.gog.com/giveaway/1': '2026-12-01T00:00:00.000Z' };
    expect(pruneSkippedGames(skipped, Platforms.GOG, [])).toEqual({});
  });

  // A listed game that yields no key (Epic's hub fallback) matches nothing, so
  // it can't keep an entry alive: the record holds exactly the games the store
  // still names.
  it('counts a listed game that yields no key as "not this game"', () => {
    const skipped = { 'epic:p/a': '2026-12-01T00:00:00.000Z' };
    const listed = [game({ link: 'https://store.epicgames.com/en-US/free-games' })];

    expect(pruneSkippedGames(skipped, Platforms.Epic, listed)).toEqual({});
  });
});

describe('concurrent skip updates', () => {
  it('keeps both games when separate claim tabs report skips together', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    await Promise.all([
      setGameSkipped('epic:p/a', true, now),
      setGameSkipped('epic:p/b', true, now),
    ]);

    expect(await getSkippedGames()).toEqual({
      'epic:p/a': now.toISOString(),
      'epic:p/b': now.toISOString(),
    });
  });

  it('does not restore expired entries when a skip overlaps pruning', async () => {
    const at = '2026-12-11T10:00:00.000Z';
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/expired': at });
    await Promise.all([
      pruneStoredSkippedGames(Platforms.Epic, []),
      setGameSkipped('gog:https://www.gog.com/giveaway/1', true, new Date(at)),
    ]);

    expect(await getSkippedGames()).toEqual({ 'gog:https://www.gog.com/giveaway/1': at });
  });

  it('finishes restoring all games after an earlier skip write', async () => {
    await Promise.all([
      setGameSkipped('epic:p/a', true),
      clearSkippedGames(),
    ]);
    expect(await getSkippedGames()).toEqual({});
  });

  it('keeps a new skip made after restoring all games', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    await setGameSkipped('epic:p/a', true, now);
    await Promise.all([
      clearSkippedGames(),
      setGameSkipped('epic:p/b', true, now),
    ]);
    expect(await getSkippedGames()).toEqual({ 'epic:p/b': now.toISOString() });
  });

  it('continues processing skips after a storage write fails', async () => {
    const set = vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      await expect(setGameSkipped('epic:p/a', true)).rejects.toThrow('storage unavailable');
      const now = new Date('2026-12-11T10:00:00.000Z');
      await setGameSkipped('epic:p/b', true, now);
      expect(await getSkippedGames()).toEqual({ 'epic:p/b': now.toISOString() });
    } finally {
      set.mockRestore();
    }
  });
});

describe('setGameSkipped', () => {
  it('stores a timestamp for the game skipped', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));

    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toEqual({ 'epic:p/a': '2026-12-11T10:00:00.000Z' });
  });

  it('removes the entry when the game is un-skipped, keeping the others', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));
    await setGameSkipped('epic:p/b', true, new Date('2026-12-11T10:00:00.000Z'));

    await setGameSkipped('epic:p/a', false);

    expect(await getSkippedGames()).toEqual({ 'epic:p/b': '2026-12-11T10:00:00.000Z' });
  });

  it('un-skipping a game that was never skipped changes nothing', async () => {
    await setGameSkipped('epic:p/a', true, new Date('2026-12-11T10:00:00.000Z'));
    await setGameSkipped('epic:p/never', false);

    expect(await getSkippedGames()).toEqual({ 'epic:p/a': '2026-12-11T10:00:00.000Z' });
  });
});

// The write is skipped when pruning drops nothing, so a run can never
// overwrite a newer record (the popup's toggle) with what it read a moment
// earlier.
describe('pruneStoredSkippedGames', () => {
  it('writes the pruned record back', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, {
      'epic:p/gone': '2026-12-01T00:00:00.000Z',
      'epic:p/still-free': '2026-12-01T00:00:00.000Z',
    });

    await pruneStoredSkippedGames(Platforms.Epic, [
      game({ link: 'https://store.epicgames.com/en-US/p/still-free' }),
    ]);

    expect(await getSkippedGames()).toEqual({ 'epic:p/still-free': '2026-12-01T00:00:00.000Z' });
  });

  it('leaves the stored record untouched when everything is still listed', async () => {
    await setStorageItem(SKIPPED_GAMES_KEY, { 'epic:p/a': '2026-12-01T00:00:00.000Z' });

    await pruneStoredSkippedGames(Platforms.Epic, [
      game({ link: 'https://store.epicgames.com/en-US/p/a' }),
    ]);

    expect(await getSkippedGames()).toEqual({ 'epic:p/a': '2026-12-01T00:00:00.000Z' });
  });

  it('writes nothing at all when there is no record', async () => {
    await pruneStoredSkippedGames(Platforms.Epic, []);

    expect(await getStorageItem(SKIPPED_GAMES_KEY)).toBeNull();
  });
});

// The popup's toggle sends a key; anything a bug (or another page) fabricates
// must not reach storage.
describe('isSkipKey', () => {
  it('accepts what skipKey builds', () => {
    expect(isSkipKey('epic:p/some-game-0befd9')).toBe(true);
    expect(isSkipKey('steam:https://store.steampowered.com/app/1/')).toBe(true);
  });

  it('rejects an unknown platform, a missing game and a non-string', () => {
    expect(isSkipKey('epic:')).toBe(false);
    expect(isSkipKey(':p/a')).toBe(false);
    expect(isSkipKey('nintendo:p/a')).toBe(false);
    expect(isSkipKey('epicp/a')).toBe(false);
    expect(isSkipKey(42)).toBe(false);
    expect(isSkipKey(null)).toBe(false);
  });
});
