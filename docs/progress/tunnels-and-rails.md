# Tunnels and rails

Part of the [progress folder](README.md). 

## Road tunnels (2026-11-17)

- Road tunnels can be driven, walked and flown through: down an open cutting with retaining
  walls and a parapet, through a lit tube, and out of the far portal, on the flat world and
  (untested by eye) over real ground. Footpath underpasses, archways into courtyards and
  ramps into garages under buildings stay hidden (`roads/tunnelScope.ts`).
- A drivable tunnel lies 6 m under the ground over it along its whole length, with the dig
  ramped out into its approaches at 6% (`roads/roadElevationProfile.ts`); the plan of tubes,
  cuttings, walls, floors, portals and lights is `roads/tunnelPlan.ts`; the cuttings are cut
  out of every ground layer as it is built (`terrain/groundCuts.ts`); a tube is lit by its
  own light, not the sky (`roads/tunnelGeometry.ts`).
- The physics ground in a tunnel is the road for a body under the terrain and the hill for
  one over it (`roads/tunnelGround.ts`); walls and ceilings are bridge-layer colliders, which
  keep the chase camera in the tube. The bus still routes round tunnels.
- On the shipped map: 24 to 46 portals per snapshot, 1.5 to 7 km of tube.
  open items in [`todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md). Rails come next.
- Looked at in a browser 2026-11-19, inside a tube and at the mouths with Hills on Real:
  - a walker in a tube stays on its road when the world restreams;
  - the tube's road is lit like an open road at noon, and its lights run along the road;
  - out of a hillside mouth the approach comes back to grade in world heights;
  - a cutting's floor lies on the shoulders only.

## Rails (2026-11-18)

- The rail lines in the tiles are kept as `WorldData.railways`, apart from the roads, and
  drawn as track: a ballast bed with sleepers and two rails at the line's gauge (Roslagsbanan
  at 891 mm), trams' rails set into the street, and any line's rails set into the road across
  a level crossing (`rails/railGeometry.ts`). Past the street's reach a line is a flat strip.
- Lines go into the road profile build shaped as roads (`rails/railStyle.ts`), so a rail
  bridge is lifted over the street it crosses and stands on a deck with piers that can be
  walked across, a road bridge clears a line, and a rail tunnel is dug and opened at its
  mouth by the tunnel planner, closed just inside by a dark wall. No lamp, post or tree
  stands on the track.
- Trains run on the lines round the player (2026-11-20): pendeltåg-like sets, tunnelbana
  sets, light rail, Roslagsbanan and trams, each on its rail heads, keeping left on the
  main lines and right on the tunnelbana and trams, placed from the game clock alone
  (`game/vehicles/train*.ts`). They stop at the mapped stations, and a standing train can be
  boarded with E and left with E at a later station, the camera on the train. The cars near
  the player are solid to cars, props and the walker.
