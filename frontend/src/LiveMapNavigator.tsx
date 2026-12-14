import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import {
  ArrowUpDown, Bike, Car, ChevronDown, Clock, Compass, Crosshair, Footprints,
  LocateFixed, MapPin, Navigation, Search, Sparkles, X,
} from "lucide-react";

const GEOAPIFY_KEY = (import.meta.env.VITE_GEOAPIFY_API_KEY || "").trim();
const DEFAULT_CENTER: [number, number] = [31.5204, 74.3587]; // Lahore, Pakistan

export interface MapPlace {
  name: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  type?: "gps" | "hotel" | "attraction" | "custom";
}

interface RouteStep {
  instruction: string;
  distanceMeters: number;
  timeSeconds: number;
}

interface RouteResult {
  coordinates: [number, number][];
  distanceMeters: number;
  timeSeconds: number;
  steps: RouteStep[];
}

interface LiveMapNavigatorProps {
  isOpen: boolean;
  onClose: () => void;
  theme: "dark" | "light";
  activePlan?: any;
  initialDestination?: MapPlace | null;
}

export function GooglePinIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        d="M12 2C8.13 2 5 5.13 5 9c0 1.74.5 3.37 1.41 4.84.95 1.54 2.2 2.86 3.16 4.4.47.75.81 1.45 1.17 2.26.26.55.47 1.5 1.26 1.5s1-.95 1.25-1.5c.37-.81.7-1.51 1.17-2.26.96-1.54 2.21-2.86 3.16-4.4C18.5 12.37 19 10.74 19 9c0-3.87-3.13-7-7-7z"
        fill="#EA4335"
      />
      <path d="M12 2C9.5 2 7.3 3.3 6.08 5.28L12 10.2V2z" fill="#4285F4" />
      <path d="M6.08 5.28A6.96 6.96 0 0 0 5 9c0 1.74.5 3.37 1.41 4.84L12 10.2 6.08 5.28z" fill="#FBBC04" />
      <path d="M6.41 13.84c.95 1.54 2.2 2.86 3.16 4.4.47.75.81 1.45 1.17 2.26.26.55.47 1.5 1.26 1.5V10.2l-5.59 3.64z" fill="#34A853" />
      <circle cx="12" cy="9.2" r="2.7" fill="#FFFFFF" />
    </svg>
  );
}

const gpsDotIcon = L.divIcon({
  className: "live-gps-dot-marker",
  html: '<span class="live-gps-pulse"></span><span class="live-gps-core"></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

const originPinIcon = L.divIcon({
  className: "live-origin-pin-marker",
  html: '<span class="live-origin-core"></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

const destinationPinIcon = L.divIcon({
  className: "live-dest-pin-marker",
  html: `<svg width="34" height="42" viewBox="0 0 24 30" aria-hidden="true">
    <path d="M12 1C6.48 1 2 5.48 2 11c0 7.25 10 18 10 18s10-10.75 10-18c0-5.52-4.48-10-10-10z" fill="#EA4335" stroke="#FFFFFF" stroke-width="1.6"/>
    <path d="M12 1C8.35 1 5.18 2.96 3.43 5.9L12 12.2V1z" fill="#4285F4"/>
    <path d="M3.43 5.9A9.93 9.93 0 0 0 2 11c0 2.02.6 4.1 1.55 6.03L12 12.2 3.43 5.9z" fill="#FBBC04"/>
    <circle cx="12" cy="11" r="3.4" fill="#FFFFFF"/>
  </svg>`,
  iconSize: [34, 42],
  iconAnchor: [17, 40],
  popupAnchor: [0, -36],
});

const spotMarkerIcon = L.divIcon({
  className: "live-spot-pin-marker",
  html: '<span class="live-spot-dot"></span>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return "0 m";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2)} km`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "1 min";
  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (!hours) return `${mins} min`;
  return mins ? `${hours} hr ${mins} min` : `${hours} hr`;
}

function MapController({
  originCoords,
  destCoords,
  routeCoords,
  gpsCoords,
  followGps,
  recenterSignal,
  onMapClick,
  onUserDrag,
}: {
  originCoords: [number, number] | null;
  destCoords: [number, number] | null;
  routeCoords: [number, number][];
  gpsCoords: [number, number] | null;
  followGps: boolean;
  recenterSignal: number;
  onMapClick: (lat: number, lng: number) => void;
  onUserDrag: () => void;
}) {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => map.invalidateSize(), 120);
    return () => window.clearTimeout(timer);
  }, [map]);

  useMapEvents({
    click(event) {
      onMapClick(event.latlng.lat, event.latlng.lng);
    },
    dragstart() {
      onUserDrag();
    },
  });

  useEffect(() => {
    if (followGps && gpsCoords) {
      map.panTo(gpsCoords, { animate: true });
    }
  }, [map, followGps, gpsCoords?.[0], gpsCoords?.[1]]);

  useEffect(() => {
    if (routeCoords.length > 1) {
      const bounds = L.latLngBounds(routeCoords);
      map.fitBounds(bounds, { padding: [46, 46], maxZoom: 15 });
    } else if (originCoords && destCoords) {
      const bounds = L.latLngBounds([originCoords, destCoords]);
      map.fitBounds(bounds, { padding: [54, 54], maxZoom: 14 });
    } else if (destCoords) {
      map.setView(destCoords, 11, { animate: true });
    } else if (originCoords) {
      map.setView(originCoords, 11, { animate: true });
    }
  }, [map, routeCoords, originCoords?.[0], originCoords?.[1], destCoords?.[0], destCoords?.[1]]);

  useEffect(() => {
    if (!recenterSignal) return;
    if (gpsCoords) {
      map.flyTo(gpsCoords, Math.max(map.getZoom(), 15), { duration: 0.7 });
    } else if (routeCoords.length > 1) {
      map.fitBounds(L.latLngBounds(routeCoords), { padding: [46, 46], maxZoom: 15 });
    } else if (destCoords) {
      map.flyTo(destCoords, 11, { duration: 0.7 });
    }
  }, [map, recenterSignal]);

  return null;
}

async function searchPlacesPakistan(query: string, limit = 5): Promise<MapPlace[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  if (GEOAPIFY_KEY) {
    try {
      const params = new URLSearchParams({
        text: trimmed,
        filter: "countrycode:pk",
        limit: String(limit),
        apiKey: GEOAPIFY_KEY,
      });
      const res = await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const places: MapPlace[] = (data?.features || [])
          .filter((f: any) => Array.isArray(f?.geometry?.coordinates))
          .map((f: any) => ({
            name: f.properties?.name || f.properties?.city || f.properties?.formatted || trimmed,
            address: f.properties?.formatted || "",
            lat: Number(f.geometry.coordinates[1]),
            lng: Number(f.geometry.coordinates[0]),
            type: "custom",
          }));
        if (places.length > 0) return places;
      }
    } catch {
      // fall through to Nominatim
    }
  }

  try {
    const params = new URLSearchParams({
      q: trimmed,
      countrycodes: "pk",
      format: "json",
      addressdetails: "1",
      limit: String(limit),
    });
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
    if (!res.ok) return [];
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((row: any) => row?.lat && row?.lon)
      .map((row: any) => ({
        name: row.name || String(row.display_name || trimmed).split(",")[0].trim(),
        address: String(row.display_name || ""),
        lat: Number(row.lat),
        lng: Number(row.lon),
        type: "custom" as const,
      }));
  } catch {
    return [];
  }
}

async function geocodePlaceInPakistan(query: string): Promise<MapPlace | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  if (GEOAPIFY_KEY) {
    try {
      const params = new URLSearchParams({
        text: trimmed,
        filter: "countrycode:pk",
        limit: "1",
        apiKey: GEOAPIFY_KEY,
      });
      const res = await fetch(`https://api.geoapify.com/v1/geocode/search?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const feature = data?.features?.[0];
        const coords = feature?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          return {
            name: trimmed,
            address: feature?.properties?.formatted || trimmed,
            lat: Number(coords[1]),
            lng: Number(coords[0]),
            type: "custom",
          };
        }
      }
    } catch {
      // fall through to Nominatim
    }
  }

  const fallback = await searchPlacesPakistan(trimmed, 1);
  return fallback[0] || null;
}

async function reverseGeocodePakistan(lat: number, lng: number): Promise<string | null> {
  if (GEOAPIFY_KEY) {
    try {
      const res = await fetch(
        `https://api.geoapify.com/v1/geocode/reverse?lat=${lat}&lon=${lng}&apiKey=${GEOAPIFY_KEY}`,
      );
      if (res.ok) {
        const data = await res.json();
        const formatted = data?.features?.[0]?.properties?.formatted;
        if (formatted) return String(formatted);
      }
    } catch {
      // fall through to Nominatim
    }
  }

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.display_name ? String(data.display_name) : null;
  } catch {
    return null;
  }
}

function formatOsrmInstruction(step: any): string {
  const maneuver = step?.maneuver || {};
  const type = String(maneuver.type || "continue").replace(/_/g, " ");
  const modifier = maneuver.modifier ? ` ${String(maneuver.modifier).replace(/_/g, " ")}` : "";
  const road = step?.name ? ` onto ${step.name}` : "";
  if (type === "arrive") return "Arrive at destination";
  if (type === "depart") return `Head${modifier}${road || ""}`.trim();
  const capitalized = type.charAt(0).toUpperCase() + type.slice(1);
  return `${capitalized}${modifier}${road}`.trim();
}

async function fetchRouteWithFallback(
  origin: [number, number],
  dest: [number, number],
  travelMode: "drive" | "motorcycle" | "walk",
  signal: AbortSignal,
): Promise<RouteResult> {
  if (GEOAPIFY_KEY) {
    try {
      const params = new URLSearchParams({
        waypoints: `${origin[0]},${origin[1]}|${dest[0]},${dest[1]}`,
        mode: travelMode,
        apiKey: GEOAPIFY_KEY,
      });
      const res = await fetch(`https://api.geoapify.com/v1/routing?${params.toString()}`, { signal });
      if (res.ok) {
        const data = await res.json();
        const feature = data?.features?.[0];
        if (feature) {
          const geom = feature.geometry || {};
          let coords: [number, number][] = [];
          if (geom.type === "LineString" && Array.isArray(geom.coordinates)) {
            coords = geom.coordinates.map(([lon, lat]: [number, number]) => [Number(lat), Number(lon)]);
          } else if (geom.type === "MultiLineString" && Array.isArray(geom.coordinates)) {
            coords = geom.coordinates.flatMap((seg: [number, number][]) =>
              seg.map(([lon, lat]: [number, number]) => [Number(lat), Number(lon)] as [number, number]),
            );
          }
          const props = feature.properties || {};
          const rawSteps = (props.legs || []).flatMap((leg: any) => leg.steps || []);
          const steps: RouteStep[] = rawSteps
            .map((s: any) => ({
              instruction: s?.instruction?.text || s?.instruction?.post_transition_instruction || "Continue along route",
              distanceMeters: Number(s?.distance) || 0,
              timeSeconds: Number(s?.time) || 0,
            }))
            .filter((s: RouteStep) => Boolean(s.instruction));
          if (coords.length > 0) {
            return {
              coordinates: coords,
              distanceMeters: Number(props.distance) || 0,
              timeSeconds: Number(props.time) || 0,
              steps,
            };
          }
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      // fall through to OSRM
    }
  }

  const profile = travelMode === "walk" ? "foot" : "driving";
  const osrmUrl = `https://router.project-osrm.org/route/v1/${profile}/${origin[1]},${origin[0]};${dest[1]},${dest[0]}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(osrmUrl, { signal });
  if (!res.ok) {
    throw new Error("Could not calculate a route between those points.");
  }
  const data = await res.json();
  const osrmRoute = data?.routes?.[0];
  const rawCoords = osrmRoute?.geometry?.coordinates;
  if (!osrmRoute || !Array.isArray(rawCoords) || rawCoords.length === 0) {
    throw new Error("No route was found between these locations.");
  }
  const coordinates: [number, number][] = rawCoords.map(([lon, lat]: [number, number]) => [Number(lat), Number(lon)]);
  const rawSteps = (osrmRoute.legs || []).flatMap((leg: any) => leg.steps || []);
  const steps: RouteStep[] = rawSteps.map((step: any) => ({
    instruction: formatOsrmInstruction(step),
    distanceMeters: Number(step?.distance) || 0,
    timeSeconds: Number(step?.duration) || 0,
  }));
  return {
    coordinates,
    distanceMeters: Number(osrmRoute.distance) || 0,
    timeSeconds: Number(osrmRoute.duration) || 0,
    steps,
  };
}

export default function LiveMapNavigator({
  isOpen,
  onClose,
  theme,
  activePlan,
  initialDestination,
}: LiveMapNavigatorProps) {
  const [origin, setOrigin] = useState<MapPlace | null>(null);
  const [destination, setDestination] = useState<MapPlace | null>(null);
  const [originQuery, setOriginQuery] = useState("Current Location (GPS)");
  const [destQuery, setDestQuery] = useState("");
  const [originSuggestions, setOriginSuggestions] = useState<MapPlace[]>([]);
  const [destSuggestions, setDestSuggestions] = useState<MapPlace[]>([]);
  const [originFocused, setOriginFocused] = useState(false);
  const [destFocused, setDestFocused] = useState(false);
  const [usingGpsOrigin, setUsingGpsOrigin] = useState(true);
  const [gpsCoords, setGpsCoords] = useState<[number, number] | null>(null);
  const [gpsStatus, setGpsStatus] = useState("");
  const [liveNavActive, setLiveNavActive] = useState(false);
  const [followGps, setFollowGps] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [travelMode, setTravelMode] = useState<"drive" | "motorcycle" | "walk">("drive");
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState("");
  const [tileFallback, setTileFallback] = useState(!GEOAPIFY_KEY);
  const watchIdRef = useRef<number | null>(null);
  const lastRoutedOriginRef = useRef<[number, number] | null>(null);
  const lastRoutedAtRef = useRef<number>(0);

  const tripPlaces = useMemo<MapPlace[]>(() => {
    const items: MapPlace[] = [];
    const seen = new Set<string>();
    const addPlace = (place: MapPlace) => {
      const key = String(place.name || "").trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      items.push(place);
    };

    (activePlan?.hotels || []).forEach((h: any) => {
      addPlace({
        name: h.name,
        address: h.address || activePlan?.destination || "Pakistan",
        lat: typeof h.lat === "number" ? h.lat : null,
        lng: typeof h.lng === "number" ? h.lng : null,
        type: "hotel",
      });
    });

    (activePlan?.itinerary_days || []).forEach((day: any) => {
      (day.activities || []).forEach((act: any) => {
        addPlace({
          name: act.name,
          address: act.address || activePlan?.destination || "Pakistan",
          lat: typeof act.lat === "number" ? act.lat : null,
          lng: typeof act.lng === "number" ? act.lng : null,
          type: "attraction",
        });
      });
    });

    (activePlan?.map_markers || []).forEach((m: any) => {
      addPlace({
        name: m.name,
        address: activePlan?.destination || "Pakistan",
        lat: typeof m.lat === "number" ? m.lat : null,
        lng: typeof m.lng === "number" ? m.lng : null,
        type: m.type === "hotel" ? "hotel" : "attraction",
      });
    });

    return items;
  }, [activePlan]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return undefined;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  // Request initial GPS when modal opens
  function requestCurrentGps(setAsOrigin = true) {
    if (!navigator.geolocation) {
      setUsingGpsOrigin(false);
      setOriginQuery((prev) => (prev === "Current Location (GPS)" ? "" : prev));
      setGpsStatus(`GPS unavailable — centered on ${activePlan?.destination || "Lahore"}. Type any starting point below.`);
      return;
    }
    setGpsStatus("Locating your GPS position…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setGpsCoords(coords);
        setGpsStatus("");
        if (setAsOrigin) {
          setUsingGpsOrigin(true);
          setOriginQuery("Current Location (GPS)");
          setOrigin({ name: "Current Location (GPS)", address: "Live GPS", lat: coords[0], lng: coords[1], type: "gps" });
        }
      },
      (err) => {
        setUsingGpsOrigin(false);
        setOriginQuery((prev) => (prev === "Current Location (GPS)" ? "" : prev));
        const fallbackCity = activePlan?.destination || "Lahore";
        if (err.code === 1) {
          setGpsStatus(`GPS permission denied — centered on ${fallbackCity}. Type a starting point (e.g., Rawalakot or Lahore).`);
        } else {
          setGpsStatus(`GPS signal unavailable — centered on ${fallbackCity}. Type a starting point (e.g., Rawalakot or Lahore).`);
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  }

  useEffect(() => {
    if (!isOpen) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setLiveNavActive(false);
      setFollowGps(false);
      return;
    }
    requestCurrentGps(true);
  }, [isOpen]);

  // Handle initialDestination passed from Navigate button or active plan center
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    async function applyTarget(target: MapPlace) {
      setDestQuery(target.name);
      if (typeof target.lat === "number" && typeof target.lng === "number") {
        setDestination(target);
        return;
      }
      const query = [target.name, target.address || activePlan?.destination, "Pakistan"].filter(Boolean).join(", ");
      const geocoded = await geocodePlaceInPakistan(query).catch(() => null);
      if (cancelled) return;
      if (geocoded) {
        setDestination({ ...target, lat: geocoded.lat, lng: geocoded.lng, address: target.address || geocoded.address });
      } else {
        setRouteError(`Could not locate "${target.name}" on the map. Try picking from autocomplete or clicking the map.`);
      }
    }

    if (initialDestination) {
      applyTarget(initialDestination);
    } else if (!destination && activePlan?.destination) {
      const firstCoordPlace = tripPlaces.find((p) => typeof p.lat === "number" && typeof p.lng === "number");
      if (firstCoordPlace) {
        setDestination(firstCoordPlace);
        setDestQuery(firstCoordPlace.name);
      } else if (Array.isArray(activePlan.map_center) && activePlan.map_center.length === 2) {
        setDestination({
          name: activePlan.destination,
          address: `${activePlan.destination}, Pakistan`,
          lat: Number(activePlan.map_center[0]),
          lng: Number(activePlan.map_center[1]),
          type: "attraction",
        });
        setDestQuery(activePlan.destination);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialDestination]);

  // Live GPS Watch Mode
  useEffect(() => {
    if (!isOpen || !liveNavActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }
    if (!navigator.geolocation) {
      setGpsStatus("Live GPS tracking is not supported in this browser.");
      setLiveNavActive(false);
      return;
    }

    setFollowGps(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const nextCoords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setGpsCoords(nextCoords);
        setGpsStatus("");
        if (usingGpsOrigin) {
          setOrigin({ name: "Current Location (GPS)", address: "Live GPS", lat: nextCoords[0], lng: nextCoords[1], type: "gps" });
        }
      },
      (err) => {
        setGpsStatus(err.code === 1 ? "GPS permission denied." : "Waiting for GPS signal…");
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    );

    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [isOpen, liveNavActive, usingGpsOrigin]);

  // Pakistan Autocomplete (Origin: Geoapify with Nominatim fallback)
  useEffect(() => {
    if (!isOpen || !originFocused) return;
    const trimmed = originQuery.trim();
    if (!trimmed || trimmed === "Current Location (GPS)" || trimmed.length < 2) {
      setOriginSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const places = await searchPlacesPakistan(trimmed, 5);
      setOriginSuggestions(places);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [isOpen, originFocused, originQuery]);

  // Pakistan Autocomplete (Destination: Geoapify with Nominatim fallback)
  useEffect(() => {
    if (!isOpen || !destFocused) return;
    const trimmed = destQuery.trim();
    if (!trimmed || trimmed.length < 2) {
      setDestSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const places = await searchPlacesPakistan(trimmed, 5);
      setDestSuggestions(places);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [isOpen, destFocused, destQuery]);

  // Fetch Route whenever origin, destination, or travelMode changes (Geoapify with OSRM fallback)
  useEffect(() => {
    if (!isOpen) return;
    if (typeof origin?.lat !== "number" || typeof origin?.lng !== "number") return;
    if (typeof destination?.lat !== "number" || typeof destination?.lng !== "number") return;

    const currentOrigin: [number, number] = [origin.lat, origin.lng];
    const currentDest: [number, number] = [destination.lat, destination.lng];

    if (liveNavActive && lastRoutedOriginRef.current) {
      const movedMeters = haversineMeters(lastRoutedOriginRef.current, currentOrigin);
      const elapsedMs = Date.now() - lastRoutedAtRef.current;
      if (movedMeters < 35 && elapsedMs < 8000) {
        return;
      }
    }

    const controller = new AbortController();
    setRouteLoading(true);
    setRouteError("");

    fetchRouteWithFallback(currentOrigin, currentDest, travelMode, controller.signal)
      .then((result) => {
        lastRoutedOriginRef.current = currentOrigin;
        lastRoutedAtRef.current = Date.now();
        setRoute(result);
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        setRoute(null);
        setRouteError(err.message || "Routing failed for this selection.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });

    return () => controller.abort();
  }, [isOpen, origin?.lat, origin?.lng, destination?.lat, destination?.lng, travelMode]);

  if (!isOpen) return null;

  const originCoords: [number, number] | null =
    typeof origin?.lat === "number" && typeof origin?.lng === "number" ? [origin.lat, origin.lng] : null;
  const destCoords: [number, number] | null =
    typeof destination?.lat === "number" && typeof destination?.lng === "number" ? [destination.lat, destination.lng] : null;

  const initialCenter: [number, number] =
    destCoords
    || originCoords
    || (Array.isArray(activePlan?.map_center) && activePlan.map_center.length === 2
      ? [Number(activePlan.map_center[0]), Number(activePlan.map_center[1])]
      : DEFAULT_CENTER);

  const etaText = route
    ? new Date(Date.now() + route.timeSeconds * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  const useGeoapifyTiles = Boolean(GEOAPIFY_KEY) && !tileFallback;
  const tileUrl = useGeoapifyTiles
    ? theme === "dark"
      ? `https://maps.geoapify.com/v1/tile/dark-matter-purple-roads/{z}/{x}/{y}.png?apiKey=${GEOAPIFY_KEY}`
      : `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${GEOAPIFY_KEY}`
    : theme === "dark"
      ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
      : "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
  const tileAttribution = useGeoapifyTiles
    ? '&copy; <a href="https://www.geoapify.com/">Geoapify</a> &copy; OpenStreetMap'
    : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; CARTO';

  function handleSwap() {
    const prevOrigin = origin;
    const prevDest = destination;
    const prevOriginQuery = originQuery;
    const prevDestQuery = destQuery;
    setUsingGpsOrigin(false);
    setOrigin(prevDest);
    setDestination(prevOrigin);
    setOriginQuery(prevDestQuery);
    setDestQuery(prevOriginQuery);
    lastRoutedOriginRef.current = null;
  }

  async function handleSelectTripPlace(placeName: string) {
    const selected = tripPlaces.find((p) => p.name === placeName);
    if (!selected) return;
    setDestQuery(selected.name);
    setDestSuggestions([]);
    if (typeof selected.lat === "number" && typeof selected.lng === "number") {
      setDestination(selected);
      return;
    }
    const query = [selected.name, selected.address || activePlan?.destination, "Pakistan"].filter(Boolean).join(", ");
    const geocoded = await geocodePlaceInPakistan(query).catch(() => null);
    if (geocoded) {
      setDestination({ ...selected, lat: geocoded.lat, lng: geocoded.lng });
    } else {
      setRouteError(`Could not find coordinates for "${selected.name}". Click on the map or use search.`);
    }
  }

  async function handleMapClick(lat: number, lng: number) {
    const label = `Pinned Spot (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    setDestination({ name: label, address: label, lat, lng, type: "custom" });
    setDestQuery(label);
    setRouteError("");
    const formatted = await reverseGeocodePakistan(lat, lng);
    if (formatted) {
      setDestination({ name: formatted, address: formatted, lat, lng, type: "custom" });
      setDestQuery(formatted);
    }
  }

  return (
    <div className="live-map-backdrop" role="presentation" onClick={onClose}>
      <section
        className="live-map-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Real-Time GPS Navigation and Live Map"
        onClick={(event) => event.stopPropagation()}
      >
        <aside className="live-map-sidebar">
          <header className="live-map-header">
            <div className="live-map-title">
              <GooglePinIcon size={20} />
              <div>
                <h2>Live GPS Navigation</h2>
                <small>{activePlan?.destination ? `${activePlan.destination}, Pakistan` : "Pakistan Route Planner"}</small>
              </div>
            </div>
            <button type="button" className="live-map-close" aria-label="Close Live Map" onClick={onClose}>
              <X size={18} />
            </button>
          </header>

          <div className="live-map-controls">
            <div className="live-map-inputs-wrap">
              <div className="live-map-field">
                <label htmlFor="live-map-origin">FROM</label>
                <div className="live-map-input-box">
                  <Search size={14} />
                  <input
                    id="live-map-origin"
                    type="text"
                    value={originQuery}
                    placeholder="Type starting city (e.g., Rawalakot, Lahore)…"
                    onFocus={() => setOriginFocused(true)}
                    onBlur={() => window.setTimeout(() => setOriginFocused(false), 180)}
                    onChange={(event) => {
                      setOriginQuery(event.target.value);
                      setUsingGpsOrigin(false);
                    }}
                    onKeyDown={async (event) => {
                      if (event.key === "Enter" && originQuery.trim()) {
                        event.preventDefault();
                        const match = originSuggestions[0] || (await geocodePlaceInPakistan(originQuery));
                        if (match) {
                          setUsingGpsOrigin(false);
                          setOrigin(match);
                          setOriginQuery(match.name);
                          setOriginSuggestions([]);
                          setOriginFocused(false);
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="live-map-gps-btn"
                    title="Use My Live GPS"
                    onClick={() => requestCurrentGps(true)}
                  >
                    <LocateFixed size={14} />
                  </button>
                </div>
                {originFocused && originSuggestions.length > 0 && (
                  <ul className="live-map-suggestions">
                    {originSuggestions.map((place, index) => (
                      <li key={`${place.name}-${index}`}>
                        <button
                          type="button"
                          onMouseDown={() => {
                            setUsingGpsOrigin(false);
                            setOrigin(place);
                            setOriginQuery(place.name);
                            setOriginSuggestions([]);
                          }}
                        >
                          <MapPin size={13} />
                          <span><b>{place.name}</b><small>{place.address}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <button
                type="button"
                className="live-map-swap-btn"
                aria-label="Swap origin and destination"
                title="Swap From & To"
                onClick={handleSwap}
              >
                <ArrowUpDown size={14} />
              </button>

              <div className="live-map-field">
                <label htmlFor="live-map-dest">TO</label>
                <div className="live-map-input-box">
                  <MapPin size={14} />
                  <input
                    id="live-map-dest"
                    type="text"
                    value={destQuery}
                    placeholder="Search destination or click map…"
                    onFocus={() => setDestFocused(true)}
                    onBlur={() => window.setTimeout(() => setDestFocused(false), 180)}
                    onChange={(event) => setDestQuery(event.target.value)}
                    onKeyDown={async (event) => {
                      if (event.key === "Enter" && destQuery.trim()) {
                        event.preventDefault();
                        const match = destSuggestions[0] || (await geocodePlaceInPakistan(destQuery));
                        if (match) {
                          setDestination(match);
                          setDestQuery(match.name);
                          setDestSuggestions([]);
                          setDestFocused(false);
                        }
                      }
                    }}
                  />
                </div>
                {destFocused && destSuggestions.length > 0 && (
                  <ul className="live-map-suggestions">
                    {destSuggestions.map((place, index) => (
                      <li key={`${place.name}-${index}`}>
                        <button
                          type="button"
                          onMouseDown={() => {
                            setDestination(place);
                            setDestQuery(place.name);
                            setDestSuggestions([]);
                          }}
                        >
                          <MapPin size={13} />
                          <span><b>{place.name}</b><small>{place.address}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {tripPlaces.length > 0 && (
              <div className="live-map-trip-select">
                <label htmlFor="live-map-trip-spot">ACTIVE TRIP SPOTS &amp; HOTELS</label>
                <div className="live-map-select-wrap">
                  <Sparkles size={13} />
                  <select
                    id="live-map-trip-spot"
                    value={tripPlaces.some((p) => p.name === destination?.name) ? destination?.name || "" : ""}
                    onChange={(event) => handleSelectTripPlace(event.target.value)}
                  >
                    <option value="">Choose an itinerary spot or hotel…</option>
                    {tripPlaces.map((place) => (
                      <option key={place.name} value={place.name}>
                        {place.type === "hotel" ? "🏨 " : "📍 "}
                        {place.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </div>
              </div>
            )}

            <div className="live-map-modes" role="group" aria-label="Travel mode">
              {[
                { id: "drive", label: "Car", icon: Car },
                { id: "motorcycle", label: "Bike", icon: Bike },
                { id: "walk", label: "Walk", icon: Footprints },
              ].map((mode) => {
                const Icon = mode.icon;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    className={`live-map-mode-pill ${travelMode === mode.id ? "active" : ""}`}
                    onClick={() => setTravelMode(mode.id as "drive" | "motorcycle" | "walk")}
                  >
                    <Icon size={14} />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="live-map-nav-actions">
              <button
                type="button"
                className={`live-map-start-btn ${liveNavActive ? "tracking" : ""}`}
                onClick={() => setLiveNavActive((current) => !current)}
              >
                <Navigation size={14} />
                <span>{liveNavActive ? "Stop Live GPS Navigation" : "Start Live GPS Navigation"}</span>
              </button>
              <button
                type="button"
                className="live-map-recenter-btn"
                title="Re-center on GPS / Route"
                onClick={() => {
                  setFollowGps(true);
                  setRecenterSignal((n) => n + 1);
                }}
              >
                <Crosshair size={15} />
              </button>
            </div>

            {gpsStatus && <p className="live-map-notice">{gpsStatus}</p>}
            {routeError && <p className="live-map-error">{routeError}</p>}
          </div>

          <div className="live-map-summary-panel">
            {routeLoading ? (
              <div className="live-map-loading">Calculating shortest route…</div>
            ) : route ? (
              <>
                <div className="live-map-metrics">
                  <div>
                    <small>DISTANCE</small>
                    <strong>{formatDistance(route.distanceMeters)}</strong>
                  </div>
                  <div>
                    <small>EST. TIME</small>
                    <strong>{formatDuration(route.timeSeconds)}</strong>
                  </div>
                  <div>
                    <small>ARRIVAL</small>
                    <strong><Clock size={12} /> {etaText}</strong>
                  </div>
                </div>
                <div className="live-map-steps-header">
                  <Compass size={13} /> TURN-BY-TURN DIRECTIONS
                </div>
                <ol className="live-map-steps">
                  {route.steps.length ? route.steps.map((step, index) => (
                    <li key={`${step.instruction}-${index}`}>
                      <span className="live-map-step-num">{index + 1}</span>
                      <div>
                        <b>{step.instruction}</b>
                        <small>
                          {formatDistance(step.distanceMeters)} · {formatDuration(step.timeSeconds)}
                        </small>
                      </div>
                    </li>
                  )) : (
                    <li>
                      <span className="live-map-step-num">1</span>
                      <div><b>Head toward {destination?.name || "destination"}</b></div>
                    </li>
                  )}
                </ol>
              </>
            ) : (
              <div className="live-map-empty-route">
                Pick a starting point and destination (or click anywhere on the map) to view shortest-path directions and live ETA.
              </div>
            )}
          </div>
        </aside>

        <div className="live-map-canvas-wrap">
          <MapContainer center={initialCenter} zoom={11} className="live-map-leaflet">
            <TileLayer
              key={tileUrl}
              attribution={tileAttribution}
              url={tileUrl}
              eventHandlers={{
                tileerror: () => {
                  if (!tileFallback) setTileFallback(true);
                },
              }}
            />
            <MapController
              originCoords={originCoords}
              destCoords={destCoords}
              routeCoords={route?.coordinates || []}
              gpsCoords={gpsCoords}
              followGps={followGps}
              recenterSignal={recenterSignal}
              onMapClick={handleMapClick}
              onUserDrag={() => setFollowGps(false)}
            />

            {route?.coordinates?.length ? (
              <>
                <Polyline positions={route.coordinates} pathOptions={{ color: "#60a5fa", weight: 11, opacity: 0.28 }} />
                <Polyline positions={route.coordinates} pathOptions={{ color: "#2563eb", weight: 5.5, opacity: 0.95 }} />
              </>
            ) : null}

            {gpsCoords && (
              <Marker position={gpsCoords} icon={gpsDotIcon}>
                <Popup>
                  <b>Your Live GPS Location</b>
                  <br />
                  {gpsCoords[0].toFixed(5)}, {gpsCoords[1].toFixed(5)}
                </Popup>
              </Marker>
            )}

            {originCoords && (!gpsCoords || !usingGpsOrigin) && (
              <Marker position={originCoords} icon={originPinIcon}>
                <Popup>
                  <b>Start: {origin?.name}</b>
                  {origin?.address && <><br />{origin.address}</>}
                </Popup>
              </Marker>
            )}

            {destCoords && (
              <Marker position={destCoords} icon={destinationPinIcon}>
                <Popup>
                  <b>Destination: {destination?.name}</b>
                  {destination?.address && <><br />{destination.address}</>}
                </Popup>
              </Marker>
            )}

            {tripPlaces
              .filter((p) => typeof p.lat === "number" && typeof p.lng === "number" && p.name !== destination?.name)
              .map((place) => (
                <Marker key={place.name} position={[place.lat as number, place.lng as number]} icon={spotMarkerIcon}>
                  <Popup>
                    <div className="live-map-popup">
                      <b>{place.name}</b>
                      {place.address && <small>{place.address}</small>}
                      <button
                        type="button"
                        onClick={() => {
                          setDestination(place);
                          setDestQuery(place.name);
                        }}
                      >
                        Navigate Here
                      </button>
                    </div>
                  </Popup>
                </Marker>
              ))}
          </MapContainer>
          <div className="live-map-hint-pill">
            Click anywhere on the map to set destination pin
          </div>
        </div>
      </section>
    </div>
  );
}
