/** Full-screen MapLibre overlay for picking a teleport destination by click or preset,
 * anywhere on the globe: App reloads onto a new origin for a place too far for the
 * running one (game/worldOrigin.ts). */
import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
// MapLibre positions its canvas, controls and markers entirely from this stylesheet.
// Without it `.maplibregl-marker` never gets `position: absolute`, so a marker is laid
// out in normal flow underneath the canvas and its transform positions it relative to
// there. Imported alongside the library rather than in main.tsx so it only loads with
// the map overlays that need it, not on every game boot.
import 'maplibre-gl/dist/maplibre-gl.css';

import { TELEPORT_LOCATIONS } from '@/game/config';
import { LandmarkSearch } from '@/ui/components/LandmarkSearch';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import { peerColor } from '@/game/multiplayer/remoteAvatars';

/** OpenFreeMap's minimal (Positron-derived) style — light, low-detail basemap
 * good enough for "click to teleport", no token required. */
const OVERMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

interface OverMapProps {
  initialLng: number;
  initialLat: number;
  /** Zoom of the first view; the teleport map's 13 is a few blocks, a city is lower. */
  initialZoom?: number;
  /** Whether the first view's marker is drawn: it marks where the player is, which is not
   * a place on the title screen's map. */
  showMarker?: boolean;
  /** A choice drawn over the presets, such as how to start there: its heading, options and
   * the one picked. The map's own click or preset button still does the choosing. */
  choice?: { label: string; options: ReadonlyArray<{ id: string; label: string }>; value: string; onChange: (id: string) => void };
  /** The other players in a multiplayer room, as a named marker each in the colour their
   * name tag has in the world. Read once at open, like the first view. */
  friends?: ReadonlyArray<{ id: string; name: string; lng: number; lat: number }>;
  /** What a choice does, as the heading says it. */
  title?: string;
  /** `label` is the preset's, when it was one. */
  onSelect: (lng: number, lat: number, label?: string) => void;
  onClose: () => void;
}

export function OverMap({
  initialLng, initialLat, initialZoom = 13, showMarker = true, choice, friends, title = 'Teleport anywhere', onSelect, onClose,
}: OverMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  const friendsRef = useRef(friends);
  const startPosition = useRef({ lng: initialLng, lat: initialLat, zoom: initialZoom, marker: showMarker });
  useDialogFocus(dialogRef, onClose);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: OVERMAP_STYLE_URL,
      center: [startPosition.current.lng, startPosition.current.lat],
      zoom: startPosition.current.zoom,
    });

    const currentMarker = new maplibregl.Marker({ color: '#ffffff' })
      .setLngLat([startPosition.current.lng, startPosition.current.lat]);
    if (startPosition.current.marker) currentMarker.addTo(map);
    const friendMarkers = (friendsRef.current ?? []).map((friend) => {
      const marker = new maplibregl.Marker({ color: `#${peerColor(friend.id).getHexString()}` })
        .setLngLat([friend.lng, friend.lat])
        .setPopup(new maplibregl.Popup({ closeButton: false, offset: 24 }).setText(friend.name))
        .addTo(map);
      // Opens the name rather than teleporting: a click on the map is a teleport.
      marker.getElement().addEventListener('click', (event) => event.stopPropagation());
      marker.togglePopup();
      return marker;
    });

    map.on('click', (event) => {
      onSelectRef.current(event.lngLat.lng, event.lngLat.lat);
    });

    map.on('load', () => map.resize());
    const resizeTimer = window.setTimeout(() => map.resize(), 100);

    return () => {
      window.clearTimeout(resizeTimer);
      currentMarker.remove();
      friendMarkers.forEach((marker) => marker.remove());
      map.remove();
    };
  }, []);

  return (
    <div ref={dialogRef} className="overlay-panel column" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <div className="map-header">
        <span>📍 {title}</span>
        <button onClick={onClose} className="btn-close" aria-label="Close map">✕</button>
      </div>

      <div className="teleport-search">
        <LandmarkSearch
          getHere={() => ({ lng: initialLng, lat: initialLat })}
          onPick={({ place }) => onSelect(...place.stand)}
        />
      </div>
      <div ref={mapContainerRef} className="teleport-map-container" />
      {choice ? (
        <div
          className="choice-switch teleport-choice"
          role="group"
          aria-label={choice.label}
          style={{ gridTemplateColumns: `repeat(${choice.options.length}, 1fr)` }}
        >
          {choice.options.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={option.id === choice.value}
              onClick={() => choice.onChange(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="teleport-presets">
        {TELEPORT_LOCATIONS.map((location) => (
          <button
            key={location.label}
            onClick={() => onSelect(location.lng, location.lat, location.label)}
            className="preset-btn"
          >
            {location.label}
          </button>
        ))}
      </div>
    </div>
  );
}
