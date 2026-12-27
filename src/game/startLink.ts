/**
 * Links that start the game some way, past the title: `/new` a new game on the default
 * settings, `/test` the automatic speed test, `/me` where the player really is, and any other
 * single name the place it names (`/tokyo`, `/new-york`), as Nominatim guesses it.
 *
 * A link is used once: whatever it starts, the address goes back to the game's own, so that
 * reloading the page, or a phone doing it for a tab it had put away, does not erase the new
 * game, run the test again or throw the player back to where the link led.
 *
 * vercel.json sends such an address to index.html, and only one of a single name without a
 * dot: a tile missing from /worldcache/ still has to be a 404 (vendor/404.html).
 */
import { roomFromSearch } from '@/game/multiplayer/multiplayerConfig';

export type StartLink = { kind: 'new' } | { kind: 'test' } | { kind: 'me' } | { kind: 'place'; name: string };

export function readStartLink(pathname: string, base = import.meta.env.BASE_URL): StartLink | null {
  if (!pathname.startsWith(base)) return null;
  const segment = pathname.slice(base.length).replace(/\/+$/, '');
  if (!segment || segment.includes('/') || segment === 'index.html') return null;
  let name: string;
  try {
    name = decodeURIComponent(segment);
  } catch {
    return null;
  }
  // Spaces do not survive being typed or pasted as a link, so these stand for them.
  name = name.replace(/[+_\s]+/g, ' ').trim();
  if (!name) return null;
  const word = name.toLowerCase();
  if (word === 'new' || word === 'test' || word === 'me') return { kind: word };
  return { kind: 'place', name };
}

/** The game's own address once `link` is used, with the query kept (`?dev=1`). A room goes
 * along to a place or `/me` only: the bus intro and the speed test are played alone. */
export function addressAfter(link: StartLink, search: string, base = import.meta.env.BASE_URL): string {
  const query = new URLSearchParams(search);
  if (link.kind === 'new' || link.kind === 'test' || !roomFromSearch(search)) query.delete('room');
  const rest = query.toString();
  return rest ? `${base}?${rest}` : base;
}
