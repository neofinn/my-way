import { useEffect, type ReactNode } from 'react';
import { MapContainer, TileLayer, Polyline, CircleMarker, Marker, useMap } from 'react-leaflet';
import L from 'leaflet';
import type { LatLng } from '../../../shared/geo.ts';

type Props = {
  children?: ReactNode;
  center?: LatLng;
  zoom?: number;
  className?: string;
};

export function MapView({ children, center = { lat: 20, lng: 0 }, zoom = 2, className = 'map' }: Props) {
  return (
    <MapContainer center={center} zoom={zoom} className={className} zoomControl={false} attributionControl>
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      />
      {children}
    </MapContainer>
  );
}

/** Fit the map to a set of points whenever `key` changes. */
export function FitBounds({ points, padding = 40, fitKey }: { points: LatLng[]; padding?: number; fitKey?: unknown }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) map.setView(points[0], 16);
    else map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [padding, padding] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey ?? points.length]);
  return null;
}

/** Keep the map centred on a point (e.g. the user while recording). */
export function Follow({ point, enabled, zoom }: { point: LatLng | null; enabled: boolean; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (enabled && point) map.setView(point, zoom ?? Math.max(map.getZoom(), 16), { animate: true });
  }, [map, point?.lat, point?.lng, enabled, zoom]);
  return null;
}

export function RouteLine({ path, color = '#1f6feb', weight = 6, dashed = false }: { path: LatLng[]; color?: string; weight?: number; dashed?: boolean }) {
  return (
    <>
      <Polyline positions={path} pathOptions={{ color: '#fff', weight: weight + 4, opacity: 0.9 }} />
      <Polyline positions={path} pathOptions={{ color, weight, opacity: 1, dashArray: dashed ? '2 10' : undefined, lineCap: 'round' }} />
    </>
  );
}

export function Endpoints({ start, end }: { start: LatLng; end: LatLng }) {
  return (
    <>
      <CircleMarker center={start} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#2da44e', fillOpacity: 1 }} />
      <CircleMarker center={end} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: '#cf222e', fillOpacity: 1 }} />
    </>
  );
}

const userIcon = (heading: number | null) =>
  L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div class="me${heading != null ? ' has-heading' : ''}" style="--h:${heading ?? 0}deg"><i></i></div>`,
  });

export function UserDot({ point, heading = null }: { point: LatLng; heading?: number | null }) {
  return <Marker position={point} icon={userIcon(heading)} interactive={false} zIndexOffset={1000} />;
}

const pinIcon = (label: string, active: boolean) =>
  L.divIcon({
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 30],
    html: `<div class="pin${active ? ' active' : ''}"><span>${label}</span></div>`,
  });

export function PlacePin({ point, label, active, onClick }: { point: LatLng; label: string; active?: boolean; onClick?: () => void }) {
  return (
    <Marker position={point} icon={pinIcon(label, !!active)} eventHandlers={{ click: () => onClick?.() }} zIndexOffset={active ? 900 : 0} />
  );
}

/** Invalidate size when a container resizes (bottom sheets etc.). */
export function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}
