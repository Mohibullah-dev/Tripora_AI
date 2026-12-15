import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import {
  ArrowUp, ArrowUpDown, ArrowUpLeft, ArrowUpRight, Bike, Car, ChevronDown, ChevronLeft, ChevronRight,
  Clock, Compass, CornerUpRight, Crosshair, Flag, Footprints, Layers, LocateFixed, MapPin, Navigation,
  Play, RotateCw, Search, Sparkles, Square, X,
} from "lucide-react";

const GEOAPIFY_KEY = (import.meta.env.VITE_GEOAPIFY_API_KEY || "").trim();
const DEFAULT_CENTER: [number, number] = [31.5204, 74.3587]; // Lahore, Pakistan

export interface MapPlace {
  name: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  type?: "gps" | "hotel" | "attraction" | "custom";
  photoUrl?: string | null;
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
  theme?: "dark" | "light";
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
      <circle cx="12" cy="9.2" r="2.7" fill="#8C1D18" />
    </svg>
  );
}

// Google-Maps pulsing blue location dot (#1A73E8 + 3px white border + soft blue radar halo)
const blueOriginDotIcon = L.divIcon({
  className: "live-gps-dot-marker",
  html: '<span class="live-gps-pulse"></span><span class="live-gps-core"></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
});

// Classic Google-Maps Red Teardrop Pin (#EA4335 with dark red inner dot and drop shadow)
const destinationPinIcon = L.divIcon({
  className: "live-dest-pin-marker",
  html: `<svg width="36" height="46" viewBox="0 0 28 36" aria-hidden="true">
    <path d="M14 1.5C7.1 1.5 1.5 7.1 1.5 14c0 9.1 11.2 19.6 12.1 20.4a.6.6 0 0 0 .8 0C15.3 33.6 26.5 23.1 26.5 14 26.5 7.1 20.9 1.5 14 1.5z" fill="#EA4335" stroke="#B31412" stroke-width="1.2"/>
    <circle cx="14" cy="13.5" r="4.8" fill="#8C1D18"/>
  </svg>`,
  iconSize: [36, 46],
  iconAnchor: [18, 44],
  popupAnchor: [0, -40],
});

const spotMarkerIcon = L.divIcon({
  className: "live-spot-pin-marker",
  html: '<span class="live-spot-dot"></span>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

const hotelSpotMarkerIcon = L.divIcon({
  className: "live-spot-pin-marker",
  html: '<span class="live-spot-dot live-spot-dot-hotel"></span>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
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

function getPlaceCategoryLabel(type?: MapPlace["type"]): string {
  if (type === "hotel") return "Hotel";
  if (type === "attraction") return "Tourist Spot";
  if (type === "gps") return "Your Location";
  return "Place";
}

function getFallbackTravelPhoto(place?: MapPlace | null, tripDestination?: string): string {
  const haystack = `${place?.name || ""} ${place?.address || ""} ${tripDestination || ""}`.toLowerCase();
  if (/(hunza|passu|karimabad|baltit|attabad|gulmit|nagar)/.test(haystack)) return "/destinations/hunza.jpg";
  if (/(skardu|shigar|kachura|shangrila|deosai|khaplu)/.test(haystack)) return "/destinations/skardu.jpg";
  if (/(swat|kalam|malam|mingora|mahodand|bahrain)/.test(haystack)) return "/destinations/swat.jpg";
  if (/(kashmir|neelum|muzaffarabad|rawalakot|arang|ratti|sharda|kel)/.test(haystack)) return "/destinations/azad-kashmir.jpg";
  if (/(lahore|badshahi|minar|walled|fort|gulberg|model town)/.test(haystack)) return "/destinations/lahore.jpg";
  if (/(gwadar|makran|ormara|pasni|karachi|clifton|balochistan)/.test(haystack)) return "/destinations/gwadar.jpg";
  return "/destinations/hunza.jpg";
}

function findPlanPhoto(place: MapPlace, activePlan: any): string | null {
  if (place.photoUrl) return place.photoUrl;
  const targetName = (place.name || "").trim().toLowerCase();
  if (!activePlan || !targetName) return null;

  for (const h of activePlan.hotels || []) {
    if (String(h?.name || "").trim().toLowerCase() === targetName) {
      const candidate = h.photo_url || h.photo || h.image_url || h.image || h.thumbnail;
      if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) return candidate;
    }
  }

  for (const day of activePlan.itinerary_days || []) {
    for (const act of day?.activities || []) {
      if (String(act?.name || "").trim().toLowerCase() === targetName) {
        const candidate = act.photo_url || act.photo || act.image_url || act.image || act.thumbnail;
        if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) return candidate;
      }
    }
  }

  const images: any[] = Array.isArray(activePlan.images) ? activePlan.images : [];
  if (images.length > 0) {
    const words = targetName.split(/\s+/).filter((w) => w.length >= 4 && !/^(hotel|resort|park|road|city|pakistan)$/.test(w));
    const exactMatch = images.find((img) => {
      const haystack = `${img?.title || ""} ${img?.caption || ""}`.toLowerCase();
      return words.some((word) => haystack.includes(word));
    });
    if (exactMatch?.image_url) return exactMatch.image_url;

    const destLower = String(activePlan.destination || "").trim().toLowerCase();
    const isTripPlace =
      targetName === destLower ||
      (activePlan.hotels || []).some((h: any) => String(h?.name || "").trim().toLowerCase() === targetName) ||
      (activePlan.itinerary_days || []).some((d: any) =>
        (d?.activities || []).some((a: any) => String(a?.name || "").trim().toLowerCase() === targetName),
      );
    if (isTripPlace) {
      const byCategory = images.find((img) =>
        place.type === "hotel"
          ? /exterior|room|hotel/i.test(String(img?.category || img?.caption || ""))
          : /surroundings|exterior/i.test(String(img?.category || img?.caption || "")),
      );
      if (byCategory?.image_url) return byCategory.image_url;
      if (images[0]?.image_url) return images[0].image_url;
    }
  }

  return null;
}

async function fetchWikimediaPlacePhoto(
  place: MapPlace,
  tripDestination: string | undefined,
  signal: AbortSignal,
): Promise<string | null> {
  const isRawPin = /^Pinned Spot \(/i.test(place.name);
  const cleanName = isRawPin ? (place.address || tripDestination || "Pakistan").split(",")[0].trim() : place.name.trim();
  if (!cleanName) return null;

  const cityHint = (place.address || tripDestination || "")
    .split(",")
    .map((part) => part.trim())
    .find((part) => part && part.toLowerCase() !== cleanName.toLowerCase() && !/^pakistan$/i.test(part));

  const queries = Array.from(
    new Set(
      [
        `${cleanName}${cityHint ? ` ${cityHint}` : ""} Pakistan`,
        cleanName,
      ].filter(Boolean),
    ),
  );

  for (const query of queries) {
    try {
      const wikiParams = new URLSearchParams({
        action: "query",
        format: "json",
        origin: "*",
        generator: "search",
        gsrsearch: query,
        gsrlimit: "4",
        prop: "pageimages",
        piprop: "thumbnail",
        pithumbsize: "640",
      });
      const res = await fetch(`https://en.wikipedia.org/w/api.php?${wikiParams.toString()}`, { signal });
      if (res.ok) {
        const data = await res.json();
        const pages = Object.values(data?.query?.pages || {}) as any[];
        pages.sort((a, b) => Number(a?.index || 99) - Number(b?.index || 99));
        for (const page of pages) {
          const src = page?.thumbnail?.source;
          if (typeof src === "string" && /^https?:\/\//i.test(src) && !/(\.svg|logo|flag|map|coat_of_arms)/i.test(src)) {
            return src;
          }
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
    }
  }

  try {
    const commonsParams = new URLSearchParams({
      action: "query",
      format: "json",
      origin: "*",
      generator: "search",
      gsrsearch: queries[0],
      gsrnamespace: "6",
      gsrlimit: "6",
      prop: "imageinfo",
      iiprop: "url",
      iiurlwidth: "640",
    });
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${commonsParams.toString()}`, { signal });
    if (res.ok) {
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {}) as any[];
      for (const page of pages) {
        const info = page?.imageinfo?.[0];
        const url = info?.thumburl || info?.url;
        if (
          typeof url === "string" &&
          /\.(jpe?g|png|webp)(\?|$)/i.test(url) &&
          !/(logo|icon|map|flag|locator|coat_of_arms)/i.test(url)
        ) {
          return url;
        }
      }
    }
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
  }

  return null;
}

function getManeuverIcon(instruction: string) {
  const lower = instruction.toLowerCase();
  if (lower.includes("arrive") || lower.includes("destination")) return Flag;
  if (lower.includes("u-turn") || lower.includes("roundabout")) return RotateCw;
  if (lower.includes("left")) return ArrowUpLeft;
  if (lower.includes("right")) return ArrowUpRight;
  return ArrowUp;
}

function MapSizeObserver() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;
    const invalidateSize = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = new ResizeObserver(invalidateSize);
    observer.observe(container);
    if (container.parentElement) observer.observe(container.parentElement);
    invalidateSize();
    const timer = window.setTimeout(invalidateSize, 250);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [map]);

  return null;
}

function MapController({
  originCoords,
  destCoords,
  routeCoords,
  gpsCoords,
  followGps,
  liveNavActive,
  startNavSignal,
  fitRouteSignal,
  recenterSignal,
  onMapClick,
  onUserDrag,
}: {
  originCoords: [number, number] | null;
  destCoords: [number, number] | null;
  routeCoords: [number, number][];
  gpsCoords: [number, number] | null;
  followGps: boolean;
  liveNavActive: boolean;
  startNavSignal: number;
  fitRouteSignal: number;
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

  // Follow user's live GPS dot while active navigation is running
  useEffect(() => {
    if (followGps && gpsCoords) {
      map.panTo(gpsCoords, { animate: true });
    }
  }, [map, followGps, gpsCoords?.[0], gpsCoords?.[1]]);

  // Smooth zoom onto the blue user dot (zoom 16) when Start Navigation is triggered
  useEffect(() => {
    if (!startNavSignal) return;
    const focus = gpsCoords || originCoords || destCoords;
    if (focus) {
      map.flyTo(focus, 16, { duration: 0.85 });
    }
  }, [map, startNavSignal]);

  // Fit route or selected markers when not actively locked in turn-by-turn zoom 16
  useEffect(() => {
    if (liveNavActive) return;
    if (routeCoords.length > 1) {
      const bounds = L.latLngBounds(routeCoords);
      map.fitBounds(bounds, { paddingTopLeft: [48, 48], paddingBottomRight: [48, 96], maxZoom: 15 });
    } else if (originCoords && destCoords) {
      const bounds = L.latLngBounds([originCoords, destCoords]);
      map.fitBounds(bounds, { padding: [60, 60], maxZoom: 14 });
    } else if (destCoords) {
      map.setView(destCoords, 13, { animate: true });
    } else if (originCoords) {
      map.setView(originCoords, 12, { animate: true });
    }
  }, [map, liveNavActive, routeCoords, originCoords?.[0], originCoords?.[1], destCoords?.[0], destCoords?.[1]]);

  // Explicit "Directions" button click re-frames the full shortest route
  useEffect(() => {
    if (!fitRouteSignal) return;
    if (routeCoords.length > 1) {
      map.fitBounds(L.latLngBounds(routeCoords), { paddingTopLeft: [48, 48], paddingBottomRight: [48, 96], maxZoom: 15 });
    } else if (originCoords && destCoords) {
      map.fitBounds(L.latLngBounds([originCoords, destCoords]), { padding: [60, 60], maxZoom: 14 });
    } else if (destCoords) {
      map.flyTo(destCoords, 13, { duration: 0.65 });
    }
  }, [map, fitRouteSignal]);

  useEffect(() => {
    if (!recenterSignal) return;
    const focus = gpsCoords || originCoords;
    if (liveNavActive && focus) {
      map.flyTo(focus, 16, { duration: 0.7 });
    } else if (gpsCoords) {
      map.flyTo(gpsCoords, Math.max(map.getZoom(), 15), { duration: 0.7 });
    } else if (routeCoords.length > 1) {
      map.fitBounds(L.latLngBounds(routeCoords), { padding: [54, 54], maxZoom: 15 });
    } else if (destCoords) {
      map.flyTo(destCoords, 13, { duration: 0.7 });
    }
  }, [map, recenterSignal]);

  return null;
}

function inferGeoapifyPlaceType(properties: any): MapPlace["type"] {
  const categories = Array.isArray(properties?.categories) ? properties.categories.join(" ") : "";
  if (/accommodation|hotel|lodging|guest_house|resort/i.test(categories)) return "hotel";
  if (/tourism|natural|heritage|entertainment|leisure|landmark/i.test(categories)) return "attraction";
  return "custom";
}

async function searchPlacesPakistan(query: string, limit = 6): Promise<MapPlace[]> {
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
            name: f.properties?.name || f.properties?.address_line1 || f.properties?.city || f.properties?.formatted || trimmed,
            address: f.properties?.formatted || "",
            lat: Number(f.geometry.coordinates[1]),
            lng: Number(f.geometry.coordinates[0]),
            type: inferGeoapifyPlaceType(f.properties),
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
        type: /hotel|guest_house|resort|hostel/i.test(String(row.type || "")) ? "hotel" : "custom",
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
            name: feature?.properties?.name || trimmed,
            address: feature?.properties?.formatted || trimmed,
            lat: Number(coords[1]),
            lng: Number(coords[0]),
            type: inferGeoapifyPlaceType(feature?.properties),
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

async function reverseGeocodePakistan(lat: number, lng: number): Promise<MapPlace | null> {
  if (GEOAPIFY_KEY) {
    try {
      const res = await fetch(
        `https://api.geoapify.com/v1/geocode/reverse?lat=${lat}&lon=${lng}&apiKey=${GEOAPIFY_KEY}`,
      );
      if (res.ok) {
        const data = await res.json();
        const props = data?.features?.[0]?.properties;
        const formatted = props?.formatted;
        if (formatted && String(props?.country_code || "").toLowerCase() === "pk") {
          return {
            name: props?.name || props?.street || props?.suburb || props?.city || String(formatted).split(",")[0].trim(),
            address: String(formatted),
            lat,
            lng,
            type: inferGeoapifyPlaceType(props),
          };
        }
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
    if (!data?.display_name || String(data?.address?.country_code || "").toLowerCase() !== "pk") return null;
    return {
      name: data.name || String(data.display_name).split(",")[0].trim(),
      address: String(data.display_name),
      lat,
      lng,
      type: "custom",
    };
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
  const [originCheck, destinationCheck] = await Promise.all([
    reverseGeocodePakistan(origin[0], origin[1]),
    reverseGeocodePakistan(dest[0], dest[1]),
  ]);
  if (!originCheck || !destinationCheck) {
    throw new Error("Tripora routing is available only for routes within Pakistan.");
  }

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
  const [startNavSignal, setStartNavSignal] = useState(0);
  const [fitRouteSignal, setFitRouteSignal] = useState(0);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [travelMode, setTravelMode] = useState<"drive" | "motorcycle" | "walk">("drive");
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState("");
  const [routeNonce, setRouteNonce] = useState(0);
  const [mapLayer, setMapLayer] = useState<"map" | "terrain">("map");
  const [mapTileFallback, setMapTileFallback] = useState(!GEOAPIFY_KEY);
  const [terrainTileFallback, setTerrainTileFallback] = useState(!GEOAPIFY_KEY);
  const [previewDismissed, setPreviewDismissed] = useState(false);
  const [placePhotoUrl, setPlacePhotoUrl] = useState<string>("");
  const [placePhotoLoading, setPlacePhotoLoading] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const watchIdRef = useRef<number | null>(null);
  const lastRoutedOriginRef = useRef<[number, number] | null>(null);
  const lastRoutedAtRef = useRef<number>(0);
  const photoCacheRef = useRef<Map<string, string>>(new Map());
  const originInputRef = useRef<HTMLInputElement | null>(null);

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
        photoUrl: h.photo_url || h.photo || h.image_url || h.image || null,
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
          photoUrl: act.photo_url || act.photo || act.image_url || act.image || null,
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

  function selectDestinationPlace(place: MapPlace) {
    setDestination(place);
    setDestQuery(place.name);
    setDestSuggestions([]);
    setDestFocused(false);
    setPreviewDismissed(false);
    setRouteError("");
    setActiveStepIndex(0);
  }

  // Handle initialDestination passed from Navigate button or active plan center
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    async function applyTarget(target: MapPlace) {
      setDestQuery(target.name);
      setPreviewDismissed(false);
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
        selectDestinationPlace(firstCoordPlace);
      } else if (Array.isArray(activePlan.map_center) && activePlan.map_center.length === 2) {
        selectDestinationPlace({
          name: activePlan.destination,
          address: `${activePlan.destination}, Pakistan`,
          lat: Number(activePlan.map_center[0]),
          lng: Number(activePlan.map_center[1]),
          type: "attraction",
        });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialDestination]);

  // Resolve real photo for selected destination (plan data -> Wikimedia/Wikipedia -> fallback)
  useEffect(() => {
    if (!isOpen || !destination) {
      setPlacePhotoUrl("");
      setPlacePhotoLoading(false);
      return;
    }

    const fallback = getFallbackTravelPhoto(destination, activePlan?.destination);
    const planPhoto = findPlanPhoto(destination, activePlan);
    if (planPhoto) {
      setPlacePhotoUrl(planPhoto);
      setPlacePhotoLoading(false);
      return;
    }

    const cacheKey = `${destination.name}|${destination.address || ""}`.toLowerCase();
    const cached = photoCacheRef.current.get(cacheKey);
    if (cached) {
      setPlacePhotoUrl(cached);
      setPlacePhotoLoading(false);
      return;
    }

    const controller = new AbortController();
    setPlacePhotoUrl(fallback);
    setPlacePhotoLoading(true);

    fetchWikimediaPlacePhoto(destination, activePlan?.destination, controller.signal)
      .then((foundUrl) => {
        const finalUrl = foundUrl || fallback;
        photoCacheRef.current.set(cacheKey, finalUrl);
        setPlacePhotoUrl(finalUrl);
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          setPlacePhotoUrl(fallback);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPlacePhotoLoading(false);
      });

    return () => controller.abort();
  }, [isOpen, destination?.name, destination?.address, activePlan]);

  // Live GPS Watch Mode when Turn-by-Turn Navigation is active
  useEffect(() => {
    if (!isOpen || !liveNavActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }
    if (!navigator.geolocation) {
      if (!origin) {
        setGpsStatus("Live GPS tracking is not supported in this browser. Showing route preview.");
      }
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
        setGpsStatus(err.code === 1 ? "GPS permission denied — navigating with selected start point." : "Waiting for GPS signal…");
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

  // Pakistan Geoapify Autocomplete (Origin)
  useEffect(() => {
    if (!isOpen || !originFocused) return;
    const trimmed = originQuery.trim();
    if (!trimmed || trimmed === "Current Location (GPS)" || trimmed.length < 2) {
      setOriginSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const places = await searchPlacesPakistan(trimmed, 6);
      setOriginSuggestions(places);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [isOpen, originFocused, originQuery]);

  // Pakistan Geoapify Autocomplete (Destination)
  useEffect(() => {
    if (!isOpen || !destFocused) return;
    const trimmed = destQuery.trim();
    if (!trimmed || trimmed.length < 2) {
      setDestSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const places = await searchPlacesPakistan(trimmed, 6);
      setDestSuggestions(places);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [isOpen, destFocused, destQuery]);

  // Fetch Route whenever origin, destination, travelMode, or routeNonce changes
  useEffect(() => {
    if (!isOpen) return;
    if (typeof origin?.lat !== "number" || typeof origin?.lng !== "number") return;
    if (typeof destination?.lat !== "number" || typeof destination?.lng !== "number") return;

    const currentOrigin: [number, number] = [origin.lat, origin.lng];
    const currentDest: [number, number] = [destination.lat, destination.lng];

    if (liveNavActive && lastRoutedOriginRef.current && routeNonce === 0) {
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
        setActiveStepIndex(0);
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
  }, [isOpen, origin?.lat, origin?.lng, destination?.lat, destination?.lng, travelMode, routeNonce]);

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

  const straightLineMeters =
    destCoords && (gpsCoords || originCoords)
      ? haversineMeters((gpsCoords || originCoords) as [number, number], destCoords)
      : null;

  // Always use crisp bright Google-Maps-style street tiles (osm-bright) or terrain/toner view
  const useGeoapifyMapTiles = Boolean(GEOAPIFY_KEY) && !mapTileFallback;
  const useGeoapifyTerrainTiles = Boolean(GEOAPIFY_KEY) && !terrainTileFallback;
  const tileUrl =
    mapLayer === "map"
      ? useGeoapifyMapTiles
        ? `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${GEOAPIFY_KEY}`
        : "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      : useGeoapifyTerrainTiles
        ? `https://maps.geoapify.com/v1/tile/toner/{z}/{x}/{y}.png?apiKey=${GEOAPIFY_KEY}`
        : "https://tile.opentopomap.org/{z}/{x}/{y}.png";

  const tileAttribution =
    mapLayer === "map"
      ? useGeoapifyMapTiles
        ? '&copy; <a href="https://www.geoapify.com/">Geoapify</a> &copy; OpenStreetMap'
        : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      : useGeoapifyTerrainTiles
        ? '&copy; <a href="https://www.geoapify.com/">Geoapify</a> &copy; OpenStreetMap'
        : '&copy; <a href="https://opentopomap.org">OpenTopoMap</a> &copy; OpenStreetMap';

  const travelModeLabel = travelMode === "drive" ? "Drive" : travelMode === "motorcycle" ? "Bike" : "Walk";
  const navSteps = route?.steps?.length
    ? route.steps
    : destination
      ? [{ instruction: `Head toward ${destination.name}`, distanceMeters: route?.distanceMeters || straightLineMeters || 0, timeSeconds: route?.timeSeconds || 0 }]
      : [];
  const safeStepIdx = Math.min(activeStepIndex, Math.max(0, navSteps.length - 1));
  const currentStep = navSteps[safeStepIdx] || null;
  const nextStep = navSteps[safeStepIdx + 1] || null;
  const CurrentManeuverIcon = currentStep ? getManeuverIcon(currentStep.instruction) : ArrowUp;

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
    setPreviewDismissed(false);
    lastRoutedOriginRef.current = null;
  }

  async function handleSelectTripPlace(placeName: string) {
    const selected = tripPlaces.find((p) => p.name === placeName);
    if (!selected) return;
    setDestQuery(selected.name);
    setDestSuggestions([]);
    setPreviewDismissed(false);
    if (typeof selected.lat === "number" && typeof selected.lng === "number") {
      selectDestinationPlace(selected);
      return;
    }
    const query = [selected.name, selected.address || activePlan?.destination, "Pakistan"].filter(Boolean).join(", ");
    const geocoded = await geocodePlaceInPakistan(query).catch(() => null);
    if (geocoded) {
      selectDestinationPlace({ ...selected, lat: geocoded.lat, lng: geocoded.lng, address: selected.address || geocoded.address });
    } else {
      setRouteError(`Could not find coordinates for "${selected.name}". Click on the map or use search.`);
    }
  }

  async function handleMapClick(lat: number, lng: number) {
    const label = `Pinned Spot (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    selectDestinationPlace({ name: label, address: "Locating address…", lat, lng, type: "custom" });
    const resolved = await reverseGeocodePakistan(lat, lng);
    if (resolved) {
      setDestination(resolved);
      setDestQuery(resolved.name);
    }
  }

  function handleCardDirections() {
    if (!originCoords) {
      requestCurrentGps(true);
      originInputRef.current?.focus();
      return;
    }
    setLiveNavActive(false);
    setFollowGps(false);
    lastRoutedOriginRef.current = null;
    setRouteNonce((n) => n + 1);
    setFitRouteSignal((n) => n + 1);
  }

  function startLiveNavigation() {
    if (!destination) return;
    if (!originCoords) {
      requestCurrentGps(true);
    }
    setLiveNavActive(true);
    setFollowGps(true);
    setActiveStepIndex(0);
    setStartNavSignal((n) => n + 1);
  }

  function stopLiveNavigation() {
    setLiveNavActive(false);
    setFollowGps(false);
    setPreviewDismissed(false);
    setFitRouteSignal((n) => n + 1);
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
                    ref={originInputRef}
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
                    placeholder="Search hotel, monument, city in Pakistan…"
                    onFocus={() => setDestFocused(true)}
                    onBlur={() => window.setTimeout(() => setDestFocused(false), 180)}
                    onChange={(event) => setDestQuery(event.target.value)}
                    onKeyDown={async (event) => {
                      if (event.key === "Enter" && destQuery.trim()) {
                        event.preventDefault();
                        const match = destSuggestions[0] || (await geocodePlaceInPakistan(destQuery));
                        if (match) {
                          selectDestinationPlace(match);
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
                          onMouseDown={() => selectDestinationPlace(place)}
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
                disabled={!destination}
                onClick={() => (liveNavActive ? stopLiveNavigation() : startLiveNavigation())}
              >
                <Navigation size={14} />
                <span>{liveNavActive ? "Stop Live Navigation" : "Start Navigation"}</span>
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
                    <li
                      key={`${step.instruction}-${index}`}
                      className={liveNavActive && index === safeStepIdx ? "active-step" : ""}
                      onClick={() => setActiveStepIndex(index)}
                    >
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
          <MapContainer center={initialCenter} zoom={12} className="live-map-leaflet">
            <MapSizeObserver />
            <TileLayer
              key={`${mapLayer}-${tileUrl}`}
              attribution={tileAttribution}
              url={tileUrl}
              eventHandlers={{
                tileerror: () => {
                  if (mapLayer === "map" && !mapTileFallback) setMapTileFallback(true);
                  if (mapLayer === "terrain" && !terrainTileFallback) setTerrainTileFallback(true);
                },
              }}
            />
            <MapController
              originCoords={originCoords}
              destCoords={destCoords}
              routeCoords={route?.coordinates || []}
              gpsCoords={gpsCoords}
              followGps={followGps}
              liveNavActive={liveNavActive}
              startNavSignal={startNavSignal}
              fitRouteSignal={fitRouteSignal}
              recenterSignal={recenterSignal}
              onMapClick={handleMapClick}
              onUserDrag={() => setFollowGps(false)}
            />

            {route?.coordinates?.length ? (
              <>
                <Polyline
                  positions={route.coordinates}
                  pathOptions={{ color: "#1557B0", weight: 7, opacity: 0.95, lineCap: "round", lineJoin: "round" }}
                />
                <Polyline
                  positions={route.coordinates}
                  pathOptions={{ color: "#1A73E8", weight: 5, opacity: 1, lineCap: "round", lineJoin: "round" }}
                />
              </>
            ) : null}

            {gpsCoords && (
              <Marker position={gpsCoords} icon={blueOriginDotIcon}>
                <Popup>
                  <b>Your Live GPS Location</b>
                  <br />
                  {gpsCoords[0].toFixed(5)}, {gpsCoords[1].toFixed(5)}
                </Popup>
              </Marker>
            )}

            {originCoords && (!gpsCoords || !usingGpsOrigin) && (
              <Marker position={originCoords} icon={blueOriginDotIcon}>
                <Popup>
                  <b>Start: {origin?.name}</b>
                  {origin?.address && <><br />{origin.address}</>}
                </Popup>
              </Marker>
            )}

            {destCoords && (
              <Marker position={destCoords} icon={destinationPinIcon}>
                <Popup>
                  <b>{destination?.name}</b>
                  {destination?.address && <><br />{destination.address}</>}
                </Popup>
              </Marker>
            )}

            {tripPlaces
              .filter((p) => typeof p.lat === "number" && typeof p.lng === "number" && p.name !== destination?.name)
              .map((place) => (
                <Marker
                  key={place.name}
                  position={[place.lat as number, place.lng as number]}
                  icon={place.type === "hotel" ? hotelSpotMarkerIcon : spotMarkerIcon}
                  eventHandlers={{
                    click: () => selectDestinationPlace(place),
                  }}
                >
                  <Tooltip direction="top" offset={[0, -8]}>
                    {place.name}
                  </Tooltip>
                </Marker>
              ))}
          </MapContainer>

          {/* Active Turn-by-Turn Navigation Top Banner */}
          {liveNavActive && destination && (
            <div className="gmaps-nav-banner" role="region" aria-label="Turn-by-turn navigation instruction">
              <div className="gmaps-nav-banner-main">
                <span className="gmaps-nav-maneuver-icon">
                  <CurrentManeuverIcon size={24} strokeWidth={2.5} />
                </span>
                <div className="gmaps-nav-banner-text">
                  <strong>
                    {currentStep?.instruction || `Head toward ${destination.name}`}
                    {currentStep && currentStep.distanceMeters > 0 ? ` · ${formatDistance(currentStep.distanceMeters)}` : ""}
                  </strong>
                  {nextStep && (
                    <small>Then: {nextStep.instruction}</small>
                  )}
                </div>
                {navSteps.length > 1 && (
                  <div className="gmaps-nav-step-controls">
                    <button
                      type="button"
                      aria-label="Previous navigation step"
                      disabled={safeStepIdx <= 0}
                      onClick={() => setActiveStepIndex((i) => Math.max(0, i - 1))}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next navigation step"
                      disabled={safeStepIdx >= navSteps.length - 1}
                      onClick={() => setActiveStepIndex((i) => Math.min(navSteps.length - 1, i + 1))}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Google-Maps Place Preview Card (Floating Bottom-Left) */}
          {!liveNavActive && destination && !previewDismissed && (
            <article className="gmaps-place-card" aria-label="Selected place details">
              <div className="gmaps-place-photo-wrap">
                <img
                  src={placePhotoUrl || getFallbackTravelPhoto(destination, activePlan?.destination)}
                  alt={destination.name}
                  className={`gmaps-place-photo ${placePhotoLoading ? "loading" : ""}`}
                  onError={(event) => {
                    const fallback = getFallbackTravelPhoto(destination, activePlan?.destination);
                    if (event.currentTarget.getAttribute("src") !== fallback) {
                      event.currentTarget.setAttribute("src", fallback);
                    }
                  }}
                />
                <span className={`gmaps-place-badge type-${destination.type || "custom"}`}>
                  {getPlaceCategoryLabel(destination.type)}
                </span>
                <button
                  type="button"
                  className="gmaps-place-close"
                  aria-label="Close place preview"
                  onClick={() => setPreviewDismissed(true)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="gmaps-place-body">
                <h3 title={destination.name}>{destination.name}</h3>
                <p className="gmaps-place-address" title={destination.address || activePlan?.destination || "Pakistan"}>
                  <MapPin size={12} />
                  <span>{destination.address || `${activePlan?.destination || "Pakistan"}`}</span>
                </p>
                <div className="gmaps-place-meta">
                  {routeLoading ? (
                    <span className="gmaps-place-eta">Calculating shortest route…</span>
                  ) : route ? (
                    <span className="gmaps-place-eta">
                      <strong>{formatDuration(route.timeSeconds)}</strong> ({formatDistance(route.distanceMeters)}) · {travelModeLabel}
                    </span>
                  ) : straightLineMeters !== null ? (
                    <span className="gmaps-place-eta">
                      <strong>{formatDistance(straightLineMeters)}</strong> straight-line · {travelModeLabel}
                    </span>
                  ) : (
                    <span className="gmaps-place-eta">Set starting point to calculate ETA</span>
                  )}
                </div>
                <div className="gmaps-place-actions">
                  <button type="button" className="gmaps-btn-directions" onClick={handleCardDirections}>
                    <CornerUpRight size={15} />
                    <span>Directions</span>
                  </button>
                  <button type="button" className="gmaps-btn-start" onClick={startLiveNavigation}>
                    <Play size={14} fill="currentColor" />
                    <span>Start Live Navigation</span>
                  </button>
                </div>
              </div>
            </article>
          )}

          {/* Active Navigation Bottom Live ETA Bar */}
          {liveNavActive && destination && (
            <div className="gmaps-nav-eta-bar" role="region" aria-label="Live navigation status">
              <div className="gmaps-eta-stats">
                <div className="gmaps-eta-primary">
                  <strong>{route ? formatDuration(route.timeSeconds) : "Live"}</strong>
                  <span>{travelModeLabel}</span>
                </div>
                <div className="gmaps-eta-divider" />
                <div className="gmaps-eta-secondary">
                  <span>
                    {route
                      ? formatDistance(route.distanceMeters)
                      : straightLineMeters !== null
                        ? formatDistance(straightLineMeters)
                        : "—"}
                  </span>
                  <small>{etaText ? `Arrive ${etaText}` : destination.name}</small>
                </div>
              </div>
              <button type="button" className="gmaps-stop-btn" onClick={stopLiveNavigation}>
                <Square size={13} fill="currentColor" />
                <span>Stop / Exit</span>
              </button>
            </div>
          )}

          {/* Bottom-right Map / Terrain Layer Toggle Pill */}
          <div className="gmaps-layer-toggle" role="group" aria-label="Map layer style">
            <Layers size={13} />
            <button
              type="button"
              className={mapLayer === "map" ? "active" : ""}
              onClick={() => setMapLayer("map")}
            >
              Map
            </button>
            <button
              type="button"
              className={mapLayer === "terrain" ? "active" : ""}
              onClick={() => setMapLayer("terrain")}
            >
              Terrain
            </button>
          </div>

          {!liveNavActive && !destination && (
            <div className="live-map-hint-pill">
              Click anywhere on the map or search a place in Pakistan
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
