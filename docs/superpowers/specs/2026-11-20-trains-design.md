# Trains you can watch

Status: building, 2026-11-20. The user asked for "tunnels and railroads", then "drive
through tunnels and see rails, trains later". Asked what a train should be (watch, ride,
drive), they said "dive in", which left the choice to the builder. The calls below are the
builder's, made on that.

## Intent

The rail lines are drawn (`2026-11-18-rails-design.md`), and nothing runs on them. Trains
running on them make the lines read as railways, and make Stockholm feel lived in.

## Goals

- Trains run on the real lines round the player, all day: pendeltåg-like sets on the main
  lines, shorter units on light rail and Roslagsbanan, tunnelbana sets in and out of their
  mouths, and trams in the street.
- A train sits on its rails: lifted over a street on a rail bridge, down a cutting into a
  tunnel mouth, through which it goes out of sight.
- Where a train is depends on the game clock alone, as everything else that moves here does
  (`setAnimationTime`): a dropped frame or a rebuild changes nothing about where it is.
- Two trains never run through each other on one track. Each track carries one direction:
  the main lines, light rail and Roslagsbanan keep left as Swedish railways do; the
  tunnelbana and the trams keep right.

## Non-goals (this version)

- Riding a train, and stations, platforms and stops.
- Collisions: a car or a walker on the track is passed through. Level-crossing barriers.
- Trains in yards and sidings (ways with a `service` tag), on the funicular, and on
  preserved lines.
- Timetables like SL's: trains come about every two to four minutes each way, so a player
  standing by a line sees them.

## Approaches considered

- **A. Trains from the clock, drawn by the game over the world's built rails.** Chosen. The
  world hands over the rails it built (`getRailways`), trimmed as it drew them, and the
  profiles it lifted and dug them by. The game joins them into runs of track, and places
  each car from the clock every frame. Nothing in `src/world/` knows about trains.
- **B. Trains as physics bodies driven along the track.** Collisions for free, but a body's
  state is an accumulator, not a function of the clock. A rebuild or a dropped frame would
  move it, and the physics world steps every body every tick. Ruled out for a first
  version; collisions can come as a kinematic shape following the clock-placed train.
- **C. Trains as a world layer.** The world would draw them where it draws the track. But a
  train is play, not something built from map data, and `src/world/` must not hold game
  state. Ruled out.

## Design

1. **Runs of track** (`game/vehicles/trainNetwork.ts`, pure). The world's rails are cut at
   tile edges, so ways are joined end to end where their ends meet. Where more than two
   meet, a run carries on along the straightest way. Every way is in exactly one run.
   - Kinds that run trains: rail, light rail, subway, tram, narrow gauge.
   - A run's direction comes from the track beside it: a parallel run of the same kind
     within a few metres is the other direction's track, and the keep-left or keep-right
     rule says which way this one runs. A single track takes a fixed direction from its
     id.
2. **Timetable** (`game/vehicles/trainTimetable.ts`, pure). Each kind has a speed, a
   headway, cars and their length.
   - A train's front is at `speed × t + phase` along the run, repeating every
     `speed × headway`.
   - The phase is keyed to the run's point nearest the world origin, so a rebuild that
     lengthens the run at its far end does not move the trains on it.
   - Each car is placed by its two bogies: a point on the run at its front and back, at
     the height of the rail head there. The car's yaw and pitch come from the two.
   - A car past either end of the run is not shown. Nor is a car with both bogies inside
     a rail tunnel past its mouth: the line there is under the hill, and nothing of it is
     drawn.
3. **Heights.** The rail head stands over the line's base: the bed, a sleeper and a rail
   (`railHeadLift` in `world/rails/railGeometry.ts`, beside the numbers the track is built
   from). The base is the line's profile where it has one, and the ground otherwise, as
   the track itself is built.
4. **Drawing** (`game/vehicles/trainModel.ts`). One instanced mesh per kind of car,
   low-poly: body, window band, roof, underframe. Each frame, every car shown is one
   instance.
5. **Dev bridge.** `__NACKA_TUNNELS__.trains()` reports the cars shown, for a `@lean` check
   that trains are on the track by the main line and moving.

## Testing

- Unit tests for each of these:
  - joining tile-split ways;
  - the straightest way at a switch;
  - a yard's track left out;
  - keep-left and keep-right;
  - a train's position as a function of the clock alone;
  - cars spaced and hidden past a run's ends;
  - a car on a rail bridge standing on the bridge;
  - the instanced meshes.
- A `@lean` browser check by the main line: cars are on the track, and a second read moves
  them.

## Left to the builder

Colours, car sizes, speeds and headways.

## Addendum, the same day: stops and riding

On "continue", trains stop at stations and can be ridden. These calls were the builder's,
as before:

- **Stops.** Stations are the map's railway points of interest within 80 m of a run. A train
  brakes in at 0.7 m/s², stands 20 s, and pulls away. Its timeline stays a function of the
  clock with its zero at the anchor (`game/vehicles/trainSchedule.ts`).
- **Riding.** A 'train' player mode (`game/vehicles/trainRide.ts`). E boards a train standing
  at a station from beside it, and E at a station gets off. The camera follows the last car.
- **Across a rebuild.** The ridden train is carried by shifting its new run's timetable, so
  one of its trains is the ridden one in the same state.
- **Out of scope here.** Platforms, a car's inside, and two-way single track. See the log.
