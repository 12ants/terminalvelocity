# Story suggestions, 2026-08-01

Suggestions for the story material in this folder, written against what the game can
actually do today rather than against a wishlist. Each one says which existing system it
would hang on, because the premise notes are already ahead of the engine and the useful
question now is which beat is nearest to being playable.

This is opinion. The agreed structure for this folder is the scaffold design in
[`../superpowers/specs/2026-08-01-story-structure-scaffold-design.md`](../superpowers/specs/2026-08-01-story-structure-scaffold-design.md);
these suggestions are meant to fill it, not to replace it. Engineering suggestions are in
[`../2026-08-01-suggestions.md`](../2026-08-01-suggestions.md).

## What the world can already carry

Worth being concrete about, because it decides what is cheap:

- **The phone** (`src/game/quests/phone.ts`) exists, with a torch and a message surface. The
  cryptic texts in the premise have a home already.
- **The bonfire pills** (`src/game/quests/bonfireCamp.ts`) exist and speak. Walk within 6m and
  `E · LISTEN` gives one line from that pill's own wrapping sequence. This is the only
  conversation in the game and it is one-directional.
- **The night bus** runs a real route with a real destination and can be ridden and
  alighted from.
- **Named places.** Every shop and amenity POI carries its name, the inspector can read
  any object in the scene, and the neon shader hangs a sign on the nearest wall.
- **Post boxes** now stand on the residential streets, and street furniture generally
  (benches, shelters, bins) is placeable and inspectable.
- **Time of day** is a real clock that drives lighting, and the world is deserted at
  every hour of it.

What does not exist: inventory, world-state flags, any persistence across a reload, any
dialogue that branches, and any way for the player to give something to an NPC. The
phone-for-GPS trade the premise turns on needs all five.

## 1. Make the deserted city say something

The strongest thing the game currently has is unearned: a real, empty Nacka at dusk
reads as abandoned without a single line of writing. The story should lean on that
rather than explain it. Suggestion: the city is not deserted because of a catastrophe
that needs describing, it is deserted because Pill is looking in the wrong register.
Every trace of other people is second-hand, and the player collects those traces.

That framing is cheap to build, because every trace is a static object that already
exists: a note in a post box, a name on a shopfront, a light left on in a window, a bus
that runs on a timetable nobody rides.

## 2. Letters, not just notes

Post boxes are the newest thing in the world and the best fit for the premise's "finding
notes" progression. A note lying on the ground is a video-game convention; a letter in a
post box is a place that already means "someone intended this for someone else".

Suggested use, in increasing order of engine cost:

- **Read-only.** A handful of authored boxes carry a letter. Walk up, `E`, read. Needs
  only what the bonfire already does: a proximity prompt and a text surface.
- **Addressed.** Letters carry an address that names a real street or POI from the world
  data, so following one is a navigation task the city can actually satisfy.
- **Postable.** Pill can post something he is carrying. This is the first genuine use of
  an inventory, and it is a better tutorial for one than a trade is, because posting
  cannot go wrong.

The last one is also the natural home for the "procrastination" side quest in
`sidequests.md`: a person who needs a letter posted, and who would rather Pill did
several pointless things first.

## 3. Give the bonfire something to want

The bonfire pills are the premise's turning point (phone traded for GPS) and currently
the pills say their lines whoever is standing there, and nothing said persists across a
reload. Two changes make the scene a scene:

- **They notice the phone.** One flag, `has-phone`, changes which line a pill opens with.
  This is the smallest possible demonstration that the world reads state, and it is the
  thing to build before any larger dialogue system, because it forces the flag store to
  exist.
- **The trade is refusable.** Per the folder's own principle that progression is optional
  and not forced, Pill should be able to keep the phone and walk into the city without a
  GPS. That has to be genuinely playable, not a soft-lock, which means the phone's
  cryptic texts need to be a usable, if worse, way of navigating. Design the GPS as a
  convenience, not a key.

## 4. Sequence the "later" list by what it needs, not by story order

The premise's later beats (cellar gang, street racing, feral dogs, helicopter,
customization, taxi) sit in the notes as a flat list. They differ enormously in cost:

| Beat | What it needs that does not exist |
| --- | --- |
| Taxi driving + radio | Fares, a destination picker, a radio message surface. The routing and the car already exist. Cheapest of the six. |
| Street racing | Timing, a checkpoint primitive, opponents. Opponents mean traffic AI, which the world does not have at all. |
| Cellar gang | Interiors. The world is exteriors only; there is no inside of any building. |
| Feral dogs | Moving creatures with pathing, and a notion of threat. First combat-adjacent system. |
| Helicopter | Flight, and a world that holds up when seen from 300m. Draw distances are tuned for a street. |
| Customization | Persistence, an economy, and a UI for each of cars, guns, buildings. |

Suggestion: **taxi first**, and treat it as the systemic loop the scaffold design already
frames it as. It reuses the car, the routing and the street names, it gives the empty
city a reason to be crossed repeatedly, and radio messages are a delivery mechanism for
story fragments that costs nothing to author. Everything else on the list should wait
behind either interiors or moving NPCs, and those are the two real forks in the road.

## 5. Write the flags before the prose

`progression.md` in the scaffold design is the file that matters most and the easiest to
leave until last. Recommendation: write it first, with a small closed set of flags
(`has-phone`, `has-gps`, `read-letter:<id>`, `met-bonfire`, `joined-cellar-gang`) and a
stated rule that no content may invent a flag without adding it there. A story that is
optional and not forced is a story with a lot of conditional content, and the cheapest
time to keep that honest is before any of it is written.

Two properties worth committing to in that file:

- **Nothing is lost by ignoring it.** If skipping a thread makes a later thread
  unreachable, that is a gate, and gates should be listed explicitly and kept to the one
  the premise already implies.
- **Everything survives a reload.** No flag store means the bonfire currently forgets the
  player between sessions. Whatever the store turns out to be, decide now that it
  persists, because retrofitting persistence onto content that assumed a session is the
  expensive version of this work.

## 6. Keep Pill's search unanswered for a long time

The premise gives Pill one motive: he is looking for a person. That is enough to carry a
lot of city, and it is spent the moment it is resolved. Suggestion: the person is never
in the city during the playable arcs. The story is the search, the traces are the
content, and the "later" list is what Pill does while he waits, which is also a plainer
description of what an open world is for.

## 7. Make the first clue come from the bus, not a quest giver

The opening ride is already the first authored sequence. Use it as the first story beat:
Pill does not arrive with a clean objective marker, he arrives with a half-broken phone
and a destination he is no longer sure about.

Low-cost structure:

- The phone shows one old message before or during the ride.
- The bus display names a real destination that partly contradicts the message.
- A line near the end tells the player getting off early is allowed.

This keeps the story optional because the player can ignore the message and ride on. It
also avoids introducing an NPC before the engine can remember conversations properly.

## 8. Use shops as clues before using them as shops

Named shops and amenities are already in the world, but there is no economy and no shop
UI. That is not a problem. Use them first as readable traces: a shuttered kiosk with a
name that appears in a message, a pharmacy sign that makes an address feel real, a shop
window light that marks a place to inspect.

The rule should be: a shop can be story-relevant before it can sell anything. That lets
the content use real OSM names now, while leaving buying, inventory and prices for much
later.

## 9. Let the GPS be worse in a different way than the phone

The phone-for-GPS trade should not be a simple upgrade. The phone has messages, a torch
and maybe the map; the GPS should give cleaner direction but less context. A good trade
creates two viable play styles:

- Keep the phone: slower navigation, more story text, no clean bearing.
- Take the GPS: cleaner bearing, fewer messages, less light and less personal history.

This is the easiest way to make the "optional and not forced" principle matter. If the
GPS is strictly better, the choice is fake. If the phone is strictly better, the bonfire
scene has no weight.

## 10. Make boring errands the emotional texture

The folder already mentions groceries, a funeral and procrastination. Those are stronger
for this game than an early combat plot, because the city is built from streets, shops,
post boxes and bus stops. The first side quests should be mundane enough that the empty
city makes them strange:

- buy groceries for someone who never opens the door
- post a condolence letter without knowing who died
- wait for a bus that is running but empty
- check whether a shop light was left on by accident

Each one can be implemented as a tiny interaction chain over existing objects. Together
they make the deserted city feel personal without requiring crowds, interiors or enemies.
