import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, ArrowUpRight, Bus, CalendarDays, Camera, Car, ChevronDown, ChevronLeft, ChevronRight,
  Cloud, CloudRain, Compass, Droplets, Globe2, Hotel, LogOut, MapPin, Menu, Plane, Plus, Send,
  Sparkles, Star, Sun, Train, Trash2, Wallet, X,
} from "lucide-react";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000";
const destinationCards = [
  {
    id: "hunza",
    name: "Hunza Valley",
    region: "GILGIT-BALTISTAN",
    tagline: "Passu Cones, Baltit Fort & turquoise Attabad Lake",
    image: "/destinations/hunza.jpg",
    fallbackImage: "https://images.unsplash.com/photo-1581593462109-f0fc8860e7c6?auto=format&fit=crop&w=1200&q=88",
    alt: "Mountain valley and Passu Cones peaks in Hunza Valley, Pakistan",
  },
  {
    id: "skardu",
    name: "Skardu",
    region: "KARAKORAM RANGE",
    tagline: "Shangrila Resort, Lower Kachura Lake & Deosai Plains",
    image: "/destinations/skardu.jpg",
    fallbackImage: "https://images.unsplash.com/photo-1581593462109-f0fc8860e7c6?auto=format&fit=crop&w=1200&q=88",
    alt: "Shangrila Resort by Lower Kachura Lake in Skardu, Pakistan",
  },
  {
    id: "swat",
    name: "Swat Valley",
    region: "KHYBER PAKHTUNKHWA",
    tagline: "Mahodand Lake, Kalam pine forests & Malam Jabba",
    image: "/destinations/swat.jpg",
    fallbackImage: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=88",
    alt: "Lush green Mahodand plains and pine forests in Swat Valley, Pakistan",
  },
  {
    id: "azad-kashmir",
    name: "Azad Kashmir",
    region: "AZAD JAMMU & KASHMIR",
    tagline: "Neelum Valley, Ratti Gali Lake & alpine Arang Kel",
    image: "/destinations/azad-kashmir.jpg",
    fallbackImage: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=88",
    alt: "Wooden chalets and misty pine hills in Neelum Valley, Azad Kashmir",
  },
  {
    id: "lahore",
    name: "Badshahi Mosque, Lahore",
    region: "PUNJAB HERITAGE",
    tagline: "Mughal grandeur, Lahore Fort & Walled City food streets",
    image: "/destinations/lahore.jpg",
    fallbackImage: "https://images.unsplash.com/photo-1758714144057-aae0194dfde5?auto=format&fit=crop&w=1200&q=88",
    alt: "Badshahi Mosque sandstone domes and minarets in Lahore, Pakistan",
  },
  {
    id: "fairy-meadows",
    name: "Fairy Meadows",
    region: "NANGA PARBAT BASE",
    tagline: "Alpine pastures facing the 8,126m Killer Mountain",
    image: "https://images.unsplash.com/photo-1660754664913-24a235451454?auto=format&fit=crop&w=1200&q=88",
    fallbackImage: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=88",
    alt: "Alpine meadow and snow-covered Nanga Parbat peak at Fairy Meadows, Pakistan",
  },
  {
    id: "gwadar",
    name: "Gwadar Coast",
    region: "BALOCHISTAN",
    tagline: "Hammerhead peninsula, Koh-e-Batil cliffs & Arabian Sea",
    image: "/destinations/gwadar.jpg",
    fallbackImage: "https://upload.wikimedia.org/wikipedia/commons/b/b9/Pakistan_Balochistan_province_-_Gwadar_IMG_7942.jpg",
    alt: "Koh-e-Batil peninsula and turquoise Arabian Sea bays in Gwadar, Balochistan",
  },
];
const durationPresets = [2, 3, 5, 7];
const quickPromptChips = [
  {
    title: "Historical Places in Pakistan",
    subtitle: "Historical tourism",
    prompt: "Suggest top historical and heritage places to visit in Pakistan",
  },
  {
    title: "Swat Valley Escape",
    subtitle: "Short trips & nature",
    prompt: "Plan a refreshing 3-day nature trip to Swat Valley",
  },
  {
    title: "Budget-Friendly Pakistan Trips",
    subtitle: "Low-cost travel planning",
    prompt: "Suggest affordable budget-friendly trip plans in Pakistan",
  },
  {
    title: "Northern Adventure Expedition",
    subtitle: "Long trips & adventure tourism",
    prompt: "Plan a 7-day adventure tour across Northern Pakistan (Hunza, Skardu & Fairy Meadows)",
  },
];
const WHATSAPP_URL = "https://wa.me/923222004399?text=Assalamualaikum%20Tripora%20Tour%20Team%2C%20I%20would%20like%20to%20inquire%20about%20a%20tour%20package.";
const transportOptions = [
  { id: "own_car", label: "Own Car", sublabel: "Apni Car", icon: Car },
  { id: "rental_car", label: "Rental Car", icon: Car },
  { id: "bus", label: "Bus", icon: Bus },
  { id: "train", label: "Train", icon: Train },
  { id: "airplane", label: "Airplane", icon: Plane },
];

async function api(path, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || "Something went wrong. Please try again.");
  return data;
}

async function streamApi(prompt, tripId, token, onEvent) {
  const response = await fetch(`${API}/api/chat/stream`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ prompt, trip_id: tripId }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "Something went wrong. Please try again.");
  }
  if (!response.body) throw new Error("Streaming is unavailable in this browser.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  function dispatch(frame) {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (data) onEvent(JSON.parse(data));
  }

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";
    frames.forEach(dispatch);
    if (done) break;
  }
  if (buffer.trim()) dispatch(buffer);
}

function Brand({ compact = false }) {
  return <div className={`brand ${compact ? "brand-compact" : ""}`}>
    <span className="brand-mark"><Compass size={21} strokeWidth={2.2} /></span>
    <span>tripora<span className="brand-ai"> AI</span></span>
  </div>;
}

function NetworkBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const palette = [
      [255, 255, 255],
      [45, 212, 191],
      [56, 189, 248],
      [163, 230, 53],
      [74, 222, 128],
      [244, 63, 94],
      [236, 72, 153],
    ];
    const lineDistance = 140;
    const triangleDistance = 125;
    const pointerDistance = 170;
    let width = 0;
    let height = 0;
    let frame = 0;
    let pointer = { x: -1000, y: -1000 };
    let particles = [];

    function resize() {
      window.cancelAnimationFrame(frame);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (!width || !height) return;
      const count = Math.min(110, Math.max(85, Math.round((width * height) / 12000)));
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.34,
        vy: (Math.random() - 0.5) * 0.34,
        radius: Math.random() * 2 + 1.5,
        color: palette[Math.floor(Math.random() * palette.length)],
        glow: Math.random() > 0.35,
        attract: Math.random() > 0.72,
      }));
      draw();
    }

    function draw() {
      if (!width || !height) return;
      context.clearRect(0, 0, width, height);
      particles.forEach((particle) => {
        if (!reducedMotion) {
          const dx = particle.x - pointer.x;
          const dy = particle.y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < pointerDistance && distance > 0) {
            const force = (1 - distance / pointerDistance) * 0.018 * (particle.attract ? -1 : 1);
            particle.vx += (dx / distance) * force;
            particle.vy += (dy / distance) * force;
          }
          particle.vx = Math.max(-0.42, Math.min(0.42, particle.vx * 0.997));
          particle.vy = Math.max(-0.42, Math.min(0.42, particle.vy * 0.997));
          particle.x += particle.vx;
          particle.y += particle.vy;
          if (particle.x < 0) particle.x += width;
          if (particle.x >= width) particle.x -= width;
          if (particle.y < 0) particle.y += height;
          if (particle.y >= height) particle.y -= height;
        }
      });

      const maxLineDistanceSquared = lineDistance ** 2;
      const maxTriangleDistanceSquared = triangleDistance ** 2;
      const neighbors = Array.from({ length: particles.length }, () => []);
      const edges = [];
      for (let first = 0; first < particles.length; first += 1) {
        const particle = particles[first];
        for (let second = first + 1; second < particles.length; second += 1) {
          const other = particles[second];
          const dx = particle.x - other.x;
          const dy = particle.y - other.y;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared < maxLineDistanceSquared) {
            edges.push({ first, second, distanceSquared });
            if (distanceSquared < maxTriangleDistanceSquared) {
              neighbors[first].push(second);
            }
          }
        }
      }

      for (let first = 0; first < particles.length; first += 1) {
        const linked = neighbors[first];
        for (let left = 0; left < linked.length; left += 1) {
          const second = linked[left];
          for (let right = left + 1; right < linked.length; right += 1) {
            const third = linked[right];
            const secondParticle = particles[second];
            const thirdParticle = particles[third];
            const dx = secondParticle.x - thirdParticle.x;
            const dy = secondParticle.y - thirdParticle.y;
            if (dx * dx + dy * dy >= maxTriangleDistanceSquared) continue;

            const facet = (first * 31 + second * 17 + third * 13) % 19 === 0;
            const gradient = context.createLinearGradient(
              particles[first].x,
              particles[first].y,
              thirdParticle.x,
              thirdParticle.y,
            );
            gradient.addColorStop(0, facet ? "rgba(45, 212, 191, 0.28)" : "rgba(45, 212, 191, 0.06)");
            gradient.addColorStop(1, "rgba(56, 189, 248, 0.16)");
            context.beginPath();
            context.moveTo(particles[first].x, particles[first].y);
            context.lineTo(secondParticle.x, secondParticle.y);
            context.lineTo(thirdParticle.x, thirdParticle.y);
            context.closePath();
            context.fillStyle = gradient;
            context.fill();
          }
        }
      }

      edges.forEach(({ first, second, distanceSquared }) => {
        const particle = particles[first];
        const other = particles[second];
        const distance = Math.sqrt(distanceSquared);
        const opacity = (1 - distance / lineDistance) * 0.55;
        context.beginPath();
        context.moveTo(particle.x, particle.y);
        context.lineTo(other.x, other.y);
        context.strokeStyle = `rgba(${particle.color.join(",")}, ${opacity})`;
        context.lineWidth = 0.7;
        context.stroke();
      });

      particles.forEach((particle) => {
        const dx = particle.x - pointer.x;
        const dy = particle.y - pointer.y;
        const distance = Math.hypot(dx, dy);
        if (distance < pointerDistance) {
          context.beginPath();
          context.moveTo(particle.x, particle.y);
          context.lineTo(pointer.x, pointer.y);
          context.strokeStyle = `rgba(${particle.color.join(",")}, ${(1 - distance / pointerDistance) * 0.58})`;
          context.lineWidth = 0.7;
          context.stroke();
        }
        context.beginPath();
        context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
        context.fillStyle = `rgb(${particle.color.join(",")})`;
        context.shadowBlur = particle.glow ? 11 : 4;
        context.shadowColor = `rgb(${particle.color.join(",")})`;
        context.fill();
        context.shadowBlur = 0;
      });
      if (!reducedMotion) frame = window.requestAnimationFrame(draw);
    }

    function movePointer(event) {
      const bounds = canvas.getBoundingClientRect();
      pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      if (reducedMotion) draw();
    }

    function clearPointer(event) {
      if (event?.type === "mouseout" && event.relatedTarget) return;
      pointer = { x: -1000, y: -1000 };
    }

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", movePointer);
    window.addEventListener("blur", clearPointer);
    window.addEventListener("mouseout", clearPointer);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", movePointer);
      window.removeEventListener("blur", clearPointer);
      window.removeEventListener("mouseout", clearPointer);
    };
  }, []);

  return <canvas className="network-canvas" ref={canvasRef} aria-hidden="true" />;
}

function AuthScreen({ onAuth }) {
  const [signup, setSignup] = useState(false);
  const [remember, setRemember] = useState(true);
  const [form, setForm] = useState({ username: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api(`/api/auth/${signup ? "signup" : "login"}`, {
        method: "POST",
        body: JSON.stringify(form),
      });
      onAuth(result, remember);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-panel">
      <div className="auth-brand"><Brand /></div>
      <div className="auth-form-wrap">
        <div className="eyebrow"><span className="eyebrow-line" /> YOUR NEXT CHAPTER STARTS HERE</div>
        <h1>{signup ? "Create your\ntravel account." : "Welcome\nback, explorer."}</h1>
        <p className="auth-subtitle">Thoughtful journeys, made personal. Let's find your somewhere.</p>
        <form className="auth-form" onSubmit={submit}>
          {signup && <label>Your name<input autoComplete="username" required minLength="2" maxLength="80" placeholder="How should we call you?" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>}
          <label>Email address<input type="email" autoComplete="email" required placeholder="you@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label>Password<input type="password" autoComplete={signup ? "new-password" : "current-password"} required minLength={signup ? 8 : undefined} maxLength="128" placeholder="At least 8 characters" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
          {!signup && <div className="remember-row"><label className="check-label"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>Remember me</span></label><span className="secure-note"><span className="secure-dot" /> Your trips stay private</span></div>}
          {error && <div className="inline-error" role="alert">{error}</div>}
          <button className="primary-button auth-submit" disabled={busy}>{busy ? "PLEASE WAIT…" : signup ? "CREATE ACCOUNT" : "LOG IN"}<ArrowRight size={17} /></button>
        </form>
        <p className="auth-switch">{signup ? "Already have an account?" : "New to Tripora?"} <button onClick={() => { setSignup(!signup); setError(""); }}> {signup ? "Log in" : "Sign up"}</button></p>
      </div>
      <div className="auth-footer"><span>© 2026 TRIPORA AI</span><span>MADE FOR THE WAY YOU WANDER</span></div>
    </section>
    <section className="auth-scenic">
      <div className="scenic-overlay" />
      <div className="scenic-top"><span><Globe2 size={15} /> A WORLD OF POSSIBILITIES</span></div>
      <div className="scenic-caption">
        <div className="scenic-kicker">SOMEWHERE, JUST FOR YOU</div>
        <h2>The world is<br />closer than you think.</h2>
        <p>From a quiet mountain morning to a city that never sleeps — it starts with a single idea.</p>
        <div className="scenic-bottom"><span>THE DOLOMITES, ITALY</span><span>46° 24' N &nbsp; 11° 50' E</span></div>
      </div>
    </section>
  </main>;
}

function PhotoGallery({ images }) {
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [failedImages, setFailedImages] = useState({});
  const selected = selectedIndex == null ? null : images[selectedIndex];

  useEffect(() => {
    if (!selected) return undefined;
    function closeOnEscape(event) {
      if (event.key === "Escape") setSelectedIndex(null);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selected]);

  function markFailed(index) {
    setFailedImages((current) => ({ ...current, [index]: true }));
  }

  return <>
    <div className="hotel-photo-gallery">
      {images.map((image, index) => {
        const caption = image.caption || image.category || "Hotel & surroundings";
        return <button
          className="photo-thumbnail"
          key={`${image.image_url}-${index}`}
          onClick={() => setSelectedIndex(index)}
          aria-label={`View ${caption} photo: ${image.title || "Travel photo"}`}
        >
          {failedImages[index]
            ? <span className="photo-fallback"><Camera size={20} /> Image unavailable</span>
            : <img
              src={image.image_url}
              alt={`${caption}: ${image.title || "Hotel and destination photo"}`}
              loading="lazy"
              onError={() => markFailed(index)}
            />}
          <span className="photo-caption">{caption}</span>
        </button>;
      })}
    </div>
    {selected && <div className="photo-lightbox" role="presentation" onClick={() => setSelectedIndex(null)}>
      <section
        className="photo-lightbox-content"
        role="dialog"
        aria-modal="true"
        aria-label={selected.caption || selected.category || "Travel photo"}
        onClick={(event) => event.stopPropagation()}
      >
        <button className="photo-lightbox-close" onClick={() => setSelectedIndex(null)} aria-label="Close photo">
          <X size={20} />
        </button>
        {failedImages[selectedIndex]
          ? <div className="photo-lightbox-fallback"><Camera size={28} /> This photo could not be loaded.</div>
          : <img
            src={selected.image_url}
            alt={`${selected.caption || selected.category || "Photo"}: ${selected.title || "Hotel and destination"}`}
            onError={() => markFailed(selectedIndex)}
          />}
        <div className="photo-lightbox-caption">
          <div><b>{selected.caption || selected.category || "Hotel & surroundings"}</b><span>{selected.title}{selected.creator ? ` · ${selected.creator}` : ""}{selected.license ? ` · ${selected.license}` : ""}</span></div>
          {selected.source_url && <a href={selected.source_url} target="_blank" rel="noreferrer">Image source <ArrowUpRight size={14} /></a>}
        </div>
      </section>
    </div>}
  </>;
}

function TravelModeSelector({ onChoose, disabled }) {
  return <section className="result-section transport-choice">
    <div className="section-heading"><span className="section-symbol"><Plane size={16} /></span><div><h3>How would you like to travel?</h3><span>Choose a mode to check route-specific transport details.</span></div></div>
    <div className="transport-options">
      {transportOptions.map((option) => {
        const Icon = option.icon;
        return <button key={option.id} className="transport-option" disabled={disabled} onClick={() => onChoose(option.id)}>
          <Icon size={17} /><b>{option.label}</b>{option.sublabel && <small>{option.sublabel}</small>}
        </button>;
      })}
    </div>
  </section>;
}

function BusOptionCard({ option, travelers, onReserve }) {
  const [confirming, setConfirming] = useState(false);
  const [travelDate, setTravelDate] = useState("");
  const [seats, setSeats] = useState(Math.max(1, Number(travelers) || 1));
  const [saving, setSaving] = useState(false);
  const [reservation, setReservation] = useState(null);
  const [error, setError] = useState("");
  const bookingLinks = option.booking_links || [];
  const primaryBookingUrl = option.official_booking_url || bookingLinks[0]?.url || "https://www.sastaticket.pk/bus-tickets/";
  const primaryBookingLabel = option.booking_button_label || (option.operator ? `Book on ${option.operator}` : "Book Online");
  const partnerLinks = bookingLinks.filter(
    (link) => link.url && link.url !== primaryBookingUrl && link.label !== primaryBookingLabel,
  );

  async function reserve(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const saved = await onReserve({
        operator: option.operator,
        route: option.route,
        travel_date: travelDate,
        seats: Number(seats),
        fare_per_seat_pkr: Number(option.fare_per_seat_pkr),
        bus_class: option.bus_class || null,
        terminal_name: option.terminal_name || null,
        departure_time: option.departure_time || option.departure_times?.split(/[,;]/)[0]?.trim() || null,
        arrival_time: option.arrival_time || null,
      });
      setReservation(saved);
      setConfirming(false);
    } catch (reason) {
      setError(reason.message || "Could not save this reservation.");
    } finally {
      setSaving(false);
    }
  }

  return <article className="bus-card">
    <div className="bus-card-heading">
      <span className="bus-card-icon"><Bus size={18} /></span>
      <div><b>{option.operator}</b><small>{option.bus_class || "Bus service"}</small></div>
      <span className="bus-class-badge">PAKISTAN</span>
    </div>
    <div className="bus-route">{option.route}</div>
    <div className="bus-details">
      <span><b>Departure</b>{option.departure_times || "Schedule not verified"}</span>
      <span><b>Duration</b>{option.duration || "Not verified"}</span>
    </div>
    <div className="bus-fares">
      <span><small>PER SEAT</small><b>{option.fare_per_seat_pkr != null ? `PKR ${Number(option.fare_per_seat_pkr).toLocaleString()}` : "Fare not verified"}</b></span>
      <span><small>TOTAL · {option.travelers || travelers || 1} TRAVELERS</small><b>{option.total_fare_pkr != null ? `PKR ${Number(option.total_fare_pkr).toLocaleString()}` : "Unavailable"}</b></span>
    </div>
    {option.source_url && <a className="bus-source-link" href={option.source_url} target="_blank" rel="noreferrer">Fare &amp; schedule source <ArrowUpRight size={13} /></a>}
    <div className="bus-card-actions">
      <button className="bus-reserve-button" onClick={() => { setConfirming((current) => !current); setError(""); }} disabled={option.fare_per_seat_pkr == null || Boolean(reservation)}>
        {reservation ? "Checkout started" : "Reserve & Pay via Safepay"}
      </button>
      <a className="bus-online-button" href={primaryBookingUrl} target="_blank" rel="noreferrer">{primaryBookingLabel} <ArrowUpRight size={14} /></a>
    </div>
    {partnerLinks.map((link) =>
      <a className="bus-extra-link" href={link.url} target="_blank" rel="noreferrer" key={link.url}>{link.label} <ArrowUpRight size={12} /></a>,
    )}
    {confirming && <form className="bus-confirm-form" onSubmit={reserve}>
      <label>Travel date<input type="date" min={new Date().toISOString().slice(0, 10)} value={travelDate} onChange={(event) => setTravelDate(event.target.value)} required /></label>
      <label>Seats<input type="number" min="1" max="30" value={seats} onChange={(event) => setSeats(event.target.value)} required /></label>
      <button type="submit" disabled={saving}>{saving ? "Saving reservation…" : "Confirm reservation"}</button>
    </form>}
    {reservation && <div className="bus-ticket-receipt"><b>Reservation saved · {reservation.booking_reference}</b><span>{reservation.status} · {reservation.seats} seat(s) · PKR {Number(reservation.total_fare_pkr).toLocaleString()}</span></div>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </article>;
}

function HotelBookingCard({ hotel, plan, selected, selecting, onSelect, onShowPhotos, onReserve }) {
  const [confirming, setConfirming] = useState(false);
  const [checkInDate, setCheckInDate] = useState("");
  const [nights, setNights] = useState(1);
  const [rooms, setRooms] = useState(1);
  const [guests, setGuests] = useState(Math.max(1, Number(plan.travelers) || 1));
  const [roomType, setRoomType] = useState("Standard");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nightlyRate = Number(hotel.price_pkr ?? (hotel.currency === "PKR" ? hotel.price_per_night : null));
  const total = nightlyRate > 0 ? nightlyRate * Number(nights) * Number(rooms) : null;

  async function reserve(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onReserve({
        hotel_name: hotel.name,
        city: hotel.city || plan.destination,
        hotel_address: hotel.address || plan.destination,
        check_in_date: checkInDate,
        nights: Number(nights),
        rooms: Number(rooms),
        guests: Number(guests),
        room_type: roomType,
        rate_per_night_pkr: nightlyRate,
      });
    } catch (reason) {
      setError(reason.message || "Could not start hotel checkout.");
    } finally {
      setSaving(false);
    }
  }

  return <article className={`hotel-card ${selected ? "hotel-card-selected" : ""}`}>
    <div className="hotel-avatar"><Hotel size={18} /></div>
    <div className="hotel-info">
      <b>{hotel.name}</b>
      <span className="hotel-location"><MapPin size={13} /> {hotel.address || plan.destination}</span>
      <strong className="hotel-rate">{hotel.price_per_night != null
        ? `${hotel.currency || ""} ${Number(hotel.price_per_night).toLocaleString()} / night${hotel.price_pkr ? ` · PKR ${Number(hotel.price_pkr).toLocaleString()}` : ""}`
        : "Date-specific nightly rate unavailable"}</strong>
      <span className="hotel-review">{hotel.rating != null && <><Star size={13} fill="currentColor" /> {Number(hotel.rating) <= 5 ? `${hotel.rating} ★` : `${hotel.rating}/10`} — </>}{hotel.review_summary || (hotel.rating == null ? "Guest review details unavailable" : "Rating from source")}</span>
      {hotel.condition_notes && <span className="hotel-condition">{hotel.condition_notes}</span>}
      {(hotel.official_booking_url || hotel.source_url) && <a className="hotel-source" href={hotel.official_booking_url || hotel.source_url} target="_blank" rel="noreferrer">{hotel.booking_button_label || `View / Book on ${hotel.name}`} <ArrowUpRight size={13} /></a>}
    </div>
    <div className="hotel-actions">
      <button className="hotel-action-primary" disabled={selecting} onClick={onSelect}>{selected ? "Selected" : selecting ? "Saving…" : "Stay Here"}</button>
      <button className="hotel-action-secondary" onClick={() => onShowPhotos(hotel.name)}><Camera size={14} /> View Photos</button>
      <button className="hotel-action-primary hotel-pay-action" disabled={!Number.isFinite(nightlyRate) || nightlyRate <= 0} onClick={() => setConfirming((current) => !current)}>
        Reserve Room &amp; Pay via Safepay
      </button>
    </div>
    {confirming && <form className="hotel-confirm-form" onSubmit={reserve}>
      <label>Check-in date<input type="date" min={new Date().toISOString().slice(0, 10)} value={checkInDate} onChange={(event) => setCheckInDate(event.target.value)} required /></label>
      <label>Nights<input type="number" min="1" max="30" value={nights} onChange={(event) => setNights(event.target.value)} required /></label>
      <label>Rooms<input type="number" min="1" max="10" value={rooms} onChange={(event) => setRooms(event.target.value)} required /></label>
      <label>Guests<input type="number" min="1" max="30" value={guests} onChange={(event) => setGuests(event.target.value)} required /></label>
      <label className="room-type-field">Room type<select value={roomType} onChange={(event) => setRoomType(event.target.value)}><option>Standard</option><option>Deluxe Mountain View</option><option>Family</option></select></label>
      <strong className="hotel-total">Total PKR: {total == null ? "Unavailable" : Number(total).toLocaleString()}</strong>
      <p className="provisional-note">Tripora creates an internal provisional room assignment; confirm availability directly with the hotel.</p>
      <button type="submit" disabled={saving || total == null}>{saving ? "Starting Safepay…" : "Continue to Safepay"}</button>
    </form>}
    {error && <div className="inline-error" role="alert">{error}</div>}
  </article>;
}

function WeatherIcon({ condition }) {
  const text = String(condition || "").toLowerCase();
  if (text.includes("rain") || text.includes("drizzle") || text.includes("storm") || text.includes("thunder")) {
    return <CloudRain size={18} />;
  }
  if (text.includes("cloud") || text.includes("overcast") || text.includes("mist") || text.includes("fog") || text.includes("haze")) {
    return <Cloud size={18} />;
  }
  return <Sun size={18} />;
}

function WeatherCard({ weather, destination }) {
  if (!weather) return null;
  const forecast = Array.isArray(weather.forecast) ? weather.forecast : [];
  const city = weather.city || destination;
  const hasMultiDay = weather.available && forecast.length > 0;
  return <section className={`weather-card ${weather.available ? "" : "weather-muted"}`}>
    <div className="weather-strip">
      <span className="weather-icon"><WeatherIcon condition={weather.condition} /></span>
      <div className="weather-main">
        <strong>
          {weather.available
            ? `${city ? `${city} · ` : ""}${weather.temperature_c != null ? `${Math.round(weather.temperature_c)}°C` : ""}${weather.condition ? ` · ${weather.condition}` : ""}`
            : "Live weather unavailable"}
        </strong>
        <small>{weather.summary}</small>
      </div>
      {weather.humidity_percent != null && (
        <span className="weather-humidity"><Droplets size={12} /> HUMIDITY {weather.humidity_percent}%</span>
      )}
    </div>
    {hasMultiDay && (
      <div className="weather-forecast-section">
        <div className="weather-forecast-header">
          <span>{forecast.length}-DAY FORECAST</span>
          {city && <small>{city}</small>}
        </div>
        <div className="weather-forecast-grid">
          {forecast.map((day, index) => {
            const label = day.day_label || day.date || day.at || `Day ${index + 1}`;
            const hasRange = day.min_temp_c != null && day.max_temp_c != null;
            const tempText = hasRange
              ? `${Math.round(day.min_temp_c)}° / ${Math.round(day.max_temp_c)}°C`
              : day.temperature_c != null
                ? `${Math.round(day.temperature_c)}°C`
                : "—";
            return (
              <article className="weather-forecast-day" key={`${label}-${index}`}>
                <div className="weather-forecast-day-top">
                  <span className="weather-forecast-date">{label}</span>
                  <span className="weather-forecast-icon"><WeatherIcon condition={day.condition} /></span>
                </div>
                <strong className="weather-forecast-temp">{tempText}</strong>
                <span className="weather-forecast-cond">{day.condition || "—"}</span>
                {day.humidity_percent != null && (
                  <small className="weather-forecast-humidity">Humidity {day.humidity_percent}%</small>
                )}
              </article>
            );
          })}
        </div>
      </div>
    )}
  </section>;
}

function renderInlineBold(text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function FormattedReply({ text }) {
  const lines = String(text || "").split(/\r?\n/);
  return <div className="formatted-reply">
    {lines.map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return <div className="reply-spacer" key={index} />;
      if (/^[•\-*]\s+/.test(trimmed)) {
        return <div className="reply-bullet" key={index}>
          <span className="reply-bullet-dot" aria-hidden="true" />
          <span>{renderInlineBold(trimmed.replace(/^[•\-*]\s+/, ""))}</span>
        </div>;
      }
      return <p className="reply-line" key={index}>{renderInlineBold(line)}</p>;
    })}
  </div>;
}

function DestinationShowcase({ onSelectDestination, onSelectPrompt, disabled }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [fallbackStage, setFallbackStage] = useState({});

  useEffect(() => {
    if (paused) return undefined;
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % destinationCards.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [paused]);

  const active = destinationCards[activeIndex];
  const resolvedImage = (item) => {
    const stage = fallbackStage[item.id] || 0;
    if (stage === 0) return item.image;
    if (stage === 1) return item.fallbackImage;
    return null;
  };

  function advanceFallback(id) {
    setFallbackStage((current) => ({ ...current, [id]: Math.min((current[id] || 0) + 1, 2) }));
  }

  function step(delta) {
    setActiveIndex((current) => (current + delta + destinationCards.length) % destinationCards.length);
  }

  return <div
    className="destination-showcase"
    onMouseEnter={() => setPaused(true)}
    onMouseLeave={() => setPaused(false)}
    onFocus={() => setPaused(true)}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
    }}
  >
    <div className="hero-carousel" aria-roledescription="carousel" aria-label="Featured Pakistan destinations">
      <div className="hero-slides">
        {destinationCards.map((item, index) => {
          const isActive = index === activeIndex;
          const src = resolvedImage(item);
          return <div
            key={item.id}
            className={`hero-slide ${isActive ? "hero-slide-active" : ""}`}
            aria-hidden={!isActive}
          >
            {src ? (
              <img
                src={src}
                alt={item.alt}
                referrerPolicy="no-referrer"
                onError={() => advanceFallback(item.id)}
              />
            ) : (
              <div className="destination-gradient-fallback" aria-label={item.alt} />
            )}
            <span className="hero-slide-shade" />
          </div>;
        })}
      </div>

      <div className="hero-overlay-top">
        <span className="hero-region-pill"><Sparkles size={12} /> {active.region}</span>
        <div className="hero-nav-controls">
          <button type="button" className="hero-nav-btn" aria-label="Previous destination" onClick={() => step(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" className="hero-nav-btn" aria-label="Next destination" onClick={() => step(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="hero-overlay-bottom">
        <div className="hero-copy">
          <h2>{active.name}</h2>
          <p>{active.tagline}</p>
        </div>
        <button
          type="button"
          className="hero-explore-btn"
          disabled={disabled}
          onClick={() => onSelectDestination(active)}
        >
          Customize &amp; plan <ArrowUpRight size={15} />
        </button>
      </div>

      <div className="hero-dots" role="tablist" aria-label="Select featured destination">
        {destinationCards.map((item, index) => <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={index === activeIndex}
          aria-label={`Show ${item.name}`}
          className={`hero-dot ${index === activeIndex ? "hero-dot-active" : ""}`}
          onClick={() => setActiveIndex(index)}
        />)}
      </div>
    </div>

    <div className="destination-strip" aria-label="Explore iconic Pakistani destinations">
      {destinationCards.map((item, index) => {
        const src = resolvedImage(item);
        return <button
          key={item.id}
          type="button"
          disabled={disabled}
          className={`destination-mini-card ${index === activeIndex ? "destination-mini-active" : ""}`}
          onMouseEnter={() => setActiveIndex(index)}
          onFocus={() => setActiveIndex(index)}
          onClick={() => onSelectDestination(item)}
          aria-label={`Prepare trip prompt for ${item.name}`}
        >
          {src ? (
            <img
              src={src}
              alt={item.alt}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => advanceFallback(item.id)}
            />
          ) : (
            <span className="destination-gradient-fallback" aria-hidden="true" />
          )}
          <span className="destination-mini-shade" />
          <span className="destination-mini-copy">
            <small>{item.region}</small>
            <b>{item.name}</b>
          </span>
        </button>;
      })}
    </div>

    <div className="welcome-quick-prompts" aria-label="Travel categories">
      {quickPromptChips.map((chip) => <button
        key={chip.title}
        type="button"
        className="quick-prompt-chip"
        disabled={disabled}
        onClick={() => onSelectPrompt(chip.prompt)}
      >
        <span className="quick-prompt-title-row">
          <b>{chip.title}</b>
          <ArrowRight size={14} />
        </span>
        <small className="quick-prompt-subtitle">{chip.subtitle}</small>
      </button>)}
    </div>
  </div>;
}

function WhatsAppSupportWidget() {
  return <div className="whatsapp-widget fixed bottom-5 right-5 z-50">
    <a
      href={WHATSAPP_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="whatsapp-widget-link"
      aria-label="Tour Organizers Support on WhatsApp"
    >
      <span className="whatsapp-badge-title">Tour Organizers Support</span>
      <span className="whatsapp-icon-circle" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="21" height="21" fill="currentColor">
          <path d="M16.01 3.2c-7.06 0-12.8 5.74-12.8 12.8 0 2.26.59 4.46 1.71 6.4L3.1 29.05l6.81-1.79a12.76 12.76 0 0 0 6.1 1.55h.01c7.06 0 12.8-5.74 12.8-12.8 0-3.42-1.33-6.64-3.75-9.05A12.71 12.71 0 0 0 16.01 3.2Zm7.46 18.21c-.31.88-1.83 1.69-2.53 1.79-.65.1-1.47.14-2.37-.15-.55-.17-1.26-.41-2.16-.8-3.8-1.64-6.28-5.48-6.47-5.74-.19-.25-1.54-2.05-1.54-3.91 0-1.86.97-2.77 1.32-3.15.35-.38.76-.48 1.01-.48.25 0 .5 0 .72.01.23.01.54-.09.85.65.31.75 1.06 2.6 1.15 2.79.1.19.16.41.03.66-.13.25-.19.41-.38.63-.19.22-.4.49-.57.66-.19.19-.39.39-.17.77.22.38.98 1.62 2.11 2.63 1.45 1.29 2.67 1.69 3.05 1.88.38.19.6.16.82-.1.22-.25.95-1.1 1.2-1.48.25-.38.51-.31.85-.19.35.13 2.2 1.04 2.58 1.23.38.19.63.28.72.44.1.16.1.91-.21 1.79Z" />
        </svg>
      </span>
    </a>
  </div>;
}

function Itinerary({ plan, onSelectHotel, onShowPhotos, onChooseTransport, onReserveBus, onReserveHotel }) {
  const [selectingHotel, setSelectingHotel] = useState("");
  const [hotelError, setHotelError] = useState("");
  const intentType = plan.intent_type || "full_trip";
  const isValidQuery = plan.is_valid_travel_query !== false;
  const isAdvisory = isValidQuery && intentType === "advisory";
  const fullPlan = isValidQuery && intentType === "full_trip";
  const isWeatherOnly = isValidQuery && (intentType === "weather" || intentType === "weather_only");
  const hotelView = isValidQuery && (fullPlan || intentType === "hotel");
  const weatherView = isValidQuery && (fullPlan || isWeatherOnly);
  const busView = isValidQuery && (intentType === "bus" || (fullPlan && plan.bus_options?.length > 0) || (intentType === "transport" && plan.bus_options?.length > 0));
  const transportView = isValidQuery && (fullPlan || intentType === "transport");
  const currencyView = isValidQuery && ((fullPlan && plan.currency_requested) || intentType === "currency");
  const photosView = isValidQuery && intentType === "photos";
  const researchView = isValidQuery && plan.research?.length > 0 && (fullPlan || isAdvisory);
  const budget = plan.budget || {};

  const hasCards = Boolean(
    plan.warning
    || (weatherView && plan.weather)
    || (fullPlan && plan.itinerary_days?.length > 0)
    || currencyView
    || hotelView
    || (fullPlan && !plan.transport_mode && plan.needs_transport_mode)
    || (transportView && (plan.transport_note || plan.transport_estimate))
    || busView
    || (transportView && plan.flight_quotes?.length > 0)
    || researchView
    || (plan.research_message && fullPlan)
    || photosView,
  );
  if (!hasCards) return null;

  async function selectHotel(hotel) {
    setSelectingHotel(hotel.name);
    setHotelError("");
    try {
      await onSelectHotel(plan, hotel);
    } catch (reason) {
      setHotelError(reason.message);
    } finally {
      setSelectingHotel("");
    }
  }

  return <div className="plan-results">
    {plan.warning && <div className="warning-card"><span>!</span><p>{plan.warning}</p></div>}
    {weatherView && plan.weather && <WeatherCard weather={plan.weather} destination={plan.destination} />}
    {fullPlan && plan.itinerary_days?.length > 0 && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><CalendarDays size={16} /></span><div><h3>Your itinerary</h3><span>{plan.days} days · {plan.travelers} travelers</span></div></div>
      <div className="day-list">{plan.itinerary_days.map((day) => <article className="day-card" key={day.day}>
        <div className="day-count">DAY <b>{String(day.day).padStart(2, "0")}</b></div>
        <div className="day-content"><h4>{day.title}</h4>{day.activities?.length ? day.activities.map((activity) => <div className="activity-row" key={activity.name}><MapPin size={14} /><span><b>{activity.name}</b>{activity.address && <small>{activity.address}</small>}</span></div>) : <p className="muted-copy">{day.note}</p>}</div>
      </article>)}</div>
    </section>}
    {currencyView && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><Wallet size={16} /></span><div><h3>Currency conversion</h3><span>Latest available PKR-based exchange rates</span></div></div>
      {budget.converted_amount != null
        ? <p className="currency-result">{Number(budget.amount).toLocaleString()} {budget.from_currency} = <b>{Number(budget.converted_amount).toLocaleString()} {budget.to_currency}</b></p>
        : <div className="budget-card">{Object.entries(budget.exchange_rates || {}).map(([currency, value]) => <div className="currency-cell" key={currency}><span>{currency}</span><strong>{Number(value).toLocaleString()}</strong></div>)}</div>}
      <p className="source-note">{budget.note || "Currency conversion data is currently unavailable."}</p>
    </section>}
    {hotelView && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><Hotel size={16} /></span><div><h3>Places to stay</h3><span>{plan.hotels?.length ? "Verified listings and source-backed details" : "Hotel data from live sources"}</span></div></div>
      {plan.hotels?.length ? <>
        <p className="hotel-source-note">Nightly prices and guest details are shown only when supported by a live source; availability can change by date.</p>
        <div className="hotel-list">{plan.hotels.map((hotel) => <HotelBookingCard
          key={hotel.name}
          hotel={hotel}
          plan={plan}
          selected={plan.selected_hotel?.name === hotel.name}
          selecting={selectingHotel !== ""}
          onSelect={() => selectHotel(hotel)}
          onShowPhotos={onShowPhotos}
          onReserve={onReserveHotel}
        />)}</div>
      </> : <div className="empty-data">No hotel listing could be verified from live sources for this search.</div>}
      {hotelError && <div className="inline-error">{hotelError}</div>}
      {budget.hotel_estimate_pkr != null && <p className="source-note">Selected stay estimate: PKR {Number(budget.hotel_estimate_pkr).toLocaleString()} for {budget.hotel_estimate_nights} nights.</p>}
    </section>}
    {fullPlan && !plan.transport_mode && plan.needs_transport_mode && <TravelModeSelector onChoose={onChooseTransport} disabled={false} />}
    {transportView && (plan.transport_note || plan.transport_estimate) && <section className="result-section transport-result">
      <div className="section-heading"><span className="section-symbol"><Plane size={16} /></span><div><h3>{plan.transport_mode ? plan.transport_mode.replace("_", " ") : "Transport options"}</h3><span>Source-backed fares and route details</span></div></div>
      <p>{plan.transport_note || plan.transport_estimate?.summary}</p>
      {plan.transport_estimate?.estimated_cost_min != null && <p className="transport-cost">
        Estimated fare: {plan.transport_estimate.currency || ""} {Number(plan.transport_estimate.estimated_cost_min).toLocaleString()}
        {plan.transport_estimate.estimated_cost_max != null && `–${Number(plan.transport_estimate.estimated_cost_max).toLocaleString()}`}
        {plan.transport_estimate.source_url && <> · <a href={plan.transport_estimate.source_url} target="_blank" rel="noreferrer">Source</a></>}
      </p>}
      {plan.transport_estimate?.official_booking_url && <div className="bus-card-actions" style={{ marginTop: "10px" }}>
        <a className="bus-online-button" href={plan.transport_estimate.official_booking_url} target="_blank" rel="noreferrer">
          {plan.transport_estimate.booking_button_label || (plan.transport_estimate.operator ? `Book on ${plan.transport_estimate.operator}` : "Book Online")} <ArrowUpRight size={14} />
        </a>
      </div>}
    </section>}
    {busView && <section className="result-section bus-results">
      <div className="section-heading"><span className="section-symbol"><Bus size={16} /></span><div><h3>Pakistan bus options</h3><span>Verify the schedule and availability with the operator before travel</span></div></div>
      {plan.bus_options?.length
        ? <div className="bus-option-list">{plan.bus_options.map((option, index) => <BusOptionCard
          key={`${option.operator}-${option.route}-${index}`}
          option={option}
          travelers={plan.travelers}
          onReserve={onReserveBus}
        />)}</div>
        : <div className="empty-data">{plan.bus_message || "No verified bus options were returned for this route."}</div>}
    </section>}
    {transportView && plan.flight_quotes?.length > 0 && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><Plane size={16} /></span><div><h3>Live flight offers</h3><span>Current Duffel offers · verify before booking</span></div></div>
      <div className="hotel-list">{plan.flight_quotes.map((offer, index) => <div className="hotel-card" key={`${offer.airline}-${index}`}>
        <div className="hotel-avatar"><Plane size={16} /></div>
        <div className="hotel-info">
          <b>{offer.airline || "Airline offer"}</b>
          <small>Live offer · {offer.expires_at ? `expires ${new Date(offer.expires_at).toLocaleString()}` : "availability may change"}</small>
        </div>
        <div className="hotel-actions">
          <strong className="flight-price">{offer.currency} {offer.total_amount}</strong>
          {offer.official_booking_url && <a className="bus-online-button" href={offer.official_booking_url} target="_blank" rel="noreferrer">
            {offer.booking_button_label || (offer.airline ? `Book on ${offer.airline}` : "Book Flight")} <ArrowUpRight size={14} />
          </a>}
        </div>
      </div>)}</div>
    </section>}
    {researchView && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><Globe2 size={16} /></span><div><h3>{isAdvisory ? "Verified travel sources" : "Travel research"}</h3><span>Sources returned by Tavily</span></div></div>
      <div className="hotel-list">{plan.research.slice(0, 4).map((source) => <a className="research-source" key={source.url} href={source.url} target="_blank" rel="noreferrer"><span><b>{source.title || source.url}</b>{source.content && <small>{source.content}</small>}</span><ArrowUpRight size={13} /></a>)}</div>
    </section>}
    {plan.research_message && fullPlan && <p className="source-note">{plan.research_message}</p>}
    {photosView && <section className="result-section">
      <div className="section-heading"><span className="section-symbol"><Camera size={16} /></span><div><h3>Hotel & surroundings photos</h3><span>{plan.images?.length || 0} photos from live search</span></div></div>
      {plan.images?.length ? <PhotoGallery images={plan.images} /> : <div className="empty-data">No source photos were returned for this search.</div>}
      {plan.research_message && <p className="source-note">{plan.research_message}</p>}
    </section>}
  </div>;
}

function BookingReceiptModal({ receipt, passengerName, onClose }) {
  const booking = receipt.booking;
  const isBus = receipt.booking_type === "bus";
  const checkOutDate = isBus ? "" : (() => {
    const date = new Date(`${booking.check_in_date}T00:00:00`);
    date.setDate(date.getDate() + Number(booking.nights));
    return date.toLocaleDateString();
  })();
  const paidAt = booking.paid_at ? new Date(booking.paid_at).toLocaleString() : "Confirmed";
  const reference = booking.booking_reference;

  return <div className="modal-backdrop receipt-backdrop" onClick={onClose}>
    <section className="receipt-modal" role="dialog" aria-modal="true" aria-labelledby="receipt-title" onClick={(event) => event.stopPropagation()}>
      <header className="receipt-header">
        <div><Brand compact /><span>OFFICIAL {isBus ? "E-TICKET" : "HOTEL INVOICE"}</span></div>
        <button className="receipt-close no-print" aria-label="Close receipt" onClick={onClose}><X size={19} /></button>
      </header>
      <div className="receipt-confirmed"><span className="paid-badge">CONFIRMED &amp; PAID</span><span>{reference}</span></div>
      <h2 id="receipt-title">{isBus ? "Pakistan Bus E-Ticket" : "Hotel Stay Invoice"}</h2>
      <div className="receipt-meta">
        <span><b>Safepay tracker</b>{booking.safepay_tracker || "—"}</span>
        <span><b>Transaction ID</b>{booking.transaction_id || "—"}</span>
        <span><b>Paid timestamp</b>{paidAt}</span>
      </div>
      <div className="receipt-grid">
        <span><b>{isBus ? "Passenger" : "Guest"}</b>{passengerName || "Tripora traveler"}</span>
        {isBus ? <>
          <span><b>Operator &amp; class</b>{booking.operator}{booking.bus_class ? ` · ${booking.bus_class}` : ""}</span>
          <span className="receipt-span"><b>Route</b>{booking.route}</span>
          <span><b>Travel date</b>{new Date(`${booking.travel_date}T00:00:00`).toLocaleDateString()}</span>
          <span><b>Assigned seat labels</b>{booking.seat_numbers || "Not assigned"}</span>
          <span className="receipt-span"><b>Terminal</b>{booking.terminal_name || "Confirm with operator"}</span>
          <span><b>Reporting time</b>{booking.reporting_time || "30 minutes before departure"}</span>
          <span><b>Departure</b>{booking.departure_time || "Confirm with operator"}</span>
          <span><b>Estimated arrival</b>{booking.arrival_time || "Confirm with operator"}</span>
          <span><b>Seats</b>{booking.seats}</span>
          <span><b>Total PKR paid</b>PKR {Number(booking.total_fare_pkr).toLocaleString()}</span>
        </> : <>
          <span><b>Hotel</b>{booking.hotel_name}</span>
          <span><b>City</b>{booking.city}</span>
          <span className="receipt-span"><b>Full address</b>{booking.hotel_address}</span>
          <span><b>Room number(s)</b>{booking.room_numbers || "Not assigned"}</span>
          <span><b>Room type</b>{booking.room_type}</span>
          <span><b>Check-in</b>{new Date(`${booking.check_in_date}T00:00:00`).toLocaleDateString()} · {booking.check_in_time || "02:00 PM"}</span>
          <span><b>Check-out</b>{checkOutDate} · {booking.check_out_time || "12:00 PM"}</span>
          <span><b>Nights &amp; guests</b>{booking.nights} night(s) · {booking.guests} guest(s) · {booking.rooms} room(s)</span>
          <span><b>Total PKR paid</b>PKR {Number(booking.total_amount_pkr).toLocaleString()}</span>
        </>}
      </div>
      <p className="receipt-disclaimer">Seat and room labels are provisional Tripora assignments, not confirmation of supplier inventory. Please confirm your booking details with the operator or hotel before travel.</p>
      <footer className="receipt-actions no-print">
        <button className="receipt-print" onClick={() => window.print()}>Print / Save PDF</button>
        <button className="receipt-dismiss" onClick={onClose}>Close</button>
      </footer>
    </section>
  </div>;
}

function App() {
  const [auth, setAuth] = useState(() => {
    const saved = localStorage.getItem("tripora_token") || sessionStorage.getItem("tripora_token");
    return saved ? { token: saved, user: JSON.parse(localStorage.getItem("tripora_user") || sessionStorage.getItem("tripora_user") || "null") } : null;
  });
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [isMultiline, setIsMultiline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [trips, setTrips] = useState([]);
  const [busBookings, setBusBookings] = useState([]);
  const [hotelBookings, setHotelBookings] = useState([]);
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [deskCountry, setDeskCountry] = useState("");
  const [draftDestination, setDraftDestination] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showTrips, setShowTrips] = useState(false);
  const [activeBookingTab, setActiveBookingTab] = useState("bus");
  const [receipt, setReceipt] = useState(null);
  const [toast, setToast] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const chatScroll = useRef(null);
  const promptInput = useRef(null);
  const paymentReturnHandled = useRef(false);

  useEffect(() => {
    const container = chatScroll.current;
    if (container) container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    const textarea = promptInput.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const height = Math.min(textarea.scrollHeight, 180);
    textarea.style.height = `${height}px`;
    textarea.style.overflowY = textarea.scrollHeight > 180 ? "auto" : "hidden";
    const computedLineHeight = parseFloat(window.getComputedStyle(textarea).lineHeight) || 24;
    setIsMultiline(Boolean(prompt) && (prompt.includes("\n") || textarea.scrollHeight > computedLineHeight * 1.4));
  }, [prompt]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!auth?.token) return;
    api("/api/auth/me", { token: auth.token }).then((user) => {
      setAuth((current) => ({ ...current, user }));
      return api("/api/trips", { token: auth.token });
    }).then((savedTrips) => {
      setTrips(savedTrips);
    }).catch(() => signOut());
  }, [auth?.token]);

  useEffect(() => {
    if (!auth?.token) return;
    api("/api/bookings", { token: auth.token })
      .then(({ bus_bookings: buses = [], hotel_bookings: hotels = [] }) => {
        setBusBookings(buses);
        setHotelBookings(hotels);
      })
      .catch((reason) => setError(reason.message));
  }, [auth?.token]);

  useEffect(() => {
    if (!auth?.token || paymentReturnHandled.current) return;
    const url = new URL(window.location.href);
    const paymentStatus = url.searchParams.get("payment");
    if (!paymentStatus) return;
    paymentReturnHandled.current = true;
    const bookingType = url.searchParams.get("type");
    const bookingId = Number(url.searchParams.get("id"));
    const tracker = url.searchParams.get("tracker");
    const signature = url.searchParams.get("sig") || url.searchParams.get("signature");
    const cleanReturnUrl = () => {
      ["payment", "type", "id", "tracker", "sig", "signature"].forEach((key) => url.searchParams.delete(key));
      window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
    };

    if (paymentStatus === "cancelled") {
      setToast({ kind: "warning", text: "Checkout was not completed. Your reservation is still available in My booked trips." });
      cleanReturnUrl();
      return;
    }
    if (paymentStatus !== "success") {
      cleanReturnUrl();
      return;
    }
    if (!["bus", "hotel"].includes(bookingType) || !Number.isInteger(bookingId) || bookingId < 1 || !tracker || !signature) {
      setToast({ kind: "error", text: "Payment return details were incomplete. Open My booked trips to verify the reservation." });
      cleanReturnUrl();
      return;
    }

    api("/api/payments/safepay/verify", {
      method: "POST",
      token: auth.token,
      body: JSON.stringify({
        booking_type: bookingType,
        booking_id: bookingId,
        tracker,
        signature,
      }),
    }).then((result) => {
      if (result.booking_type === "bus") {
        setBusBookings((items) => [result.booking, ...items.filter((item) => item.id !== result.booking.id)]);
      } else {
        setHotelBookings((items) => [result.booking, ...items.filter((item) => item.id !== result.booking.id)]);
      }
      setReceipt(result);
      setToast({ kind: "success", text: "Payment confirmed. Your Tripora receipt is ready." });
      refreshBookings().catch((reason) => setError(reason.message));
    }).catch((reason) => {
      setError(reason.message);
      setToast({ kind: "error", text: `Could not verify payment: ${reason.message}` });
    }).finally(cleanReturnUrl);
  }, [auth?.token]);

  function signIn(result, remember) {
    const storage = remember ? localStorage : sessionStorage;
    storage.setItem("tripora_token", result.access_token);
    storage.setItem("tripora_user", JSON.stringify(result.user));
    setAuth({ token: result.access_token, user: result.user });
  }
  function signOut() {
    localStorage.removeItem("tripora_token");
    localStorage.removeItem("tripora_user");
    sessionStorage.removeItem("tripora_token");
    sessionStorage.removeItem("tripora_user");
    setAuth(null);
    setMessages([]);
    setTrips([]);
    setBusBookings([]);
    setHotelBookings([]);
    setSelectedTrip(null);
    setDeskCountry("");
    setShowTrips(false);
    setReceipt(null);
    setToast(null);
  }

  function loadTrip(trip) {
    const itinerary = trip.itinerary && typeof trip.itinerary === "object" ? trip.itinerary : {};
    const plan = { ...itinerary, trip_id: trip.id };
    const savedConversation = Array.isArray(trip.messages) && trip.messages.length
      ? trip.messages
      : Array.isArray(trip.conversation) && trip.conversation.length
        ? trip.conversation
        : Array.isArray(itinerary.conversation) ? itinerary.conversation : [];
    let restoredMessages;
    if (savedConversation.length) {
      const lastAssistant = savedConversation.reduce(
        (last, message, index) => message.role === "assistant" ? index : last,
        -1,
      );
      restoredMessages = savedConversation.map((message, index) => ({
        role: message.role,
        text: message.text,
        ...(index === lastAssistant ? { plan } : {}),
      }));
      if (lastAssistant < 0) restoredMessages.push({ role: "assistant", text: plan.reply_text, plan });
    } else {
      restoredMessages = [{
        role: "assistant",
        text: itinerary.reply_text || `Your saved ${trip.destination} itinerary.`,
        plan,
      }];
    }
    setMessages(restoredMessages);
    setSelectedTrip(trip.id);
    setDeskCountry("");
    setError("");
    setSidebarOpen(false);
  }

  function welcomeToDestination(country) {
    setSelectedTrip(null);
    setDeskCountry(country);
    setError("");
    setMessages([{
      role: "assistant",
      text: `Welcome to your ${country} travel desk! ✨ Where in ${country} would you like to explore, how many days are you planning, and who is traveling with you? Ask me anything in English or Roman Urdu!`,
    }]);
    setSidebarOpen(false);
  }

  function prefillDestination(destination) {
    const nextPrompt = `Plan a trip to ${destination.name}`;
    setDraftDestination(destination.name);
    setPrompt(nextPrompt);
    window.requestAnimationFrame(() => {
      const textarea = promptInput.current;
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(nextPrompt.length, nextPrompt.length);
      }
    });
  }

  function applyDurationPreset(days) {
    const target = draftDestination || "Pakistan";
    const nextPrompt = `Plan a ${days}-day trip to ${target}`;
    setPrompt(nextPrompt);
    window.requestAnimationFrame(() => {
      const textarea = promptInput.current;
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(nextPrompt.length, nextPrompt.length);
      }
    });
  }

  async function sendMessage(text = prompt) {
    const message = text.trim();
    if (!message || busy) return;
    setPrompt("");
    setDraftDestination("");
    setError("");
    const streamId = `${Date.now()}-${Math.random()}`;
    setMessages((items) => [
      ...items,
      { role: "user", text: message },
      { role: "assistant", text: "", status: "Connecting to Tripora…", streaming: true, streamId },
    ]);
    setBusy(true);
    let completedPlan = null;
    try {
      await streamApi(message, selectedTrip, auth.token, (event) => {
        if (event.type === "status") {
          setMessages((items) => items.map((item) =>
            item.streamId === streamId ? { ...item, status: event.text } : item,
          ));
        } else if (event.type === "text") {
          setMessages((items) => items.map((item) =>
            item.streamId === streamId ? { ...item, text: item.text + event.text } : item,
          ));
        } else if (event.type === "complete") {
          completedPlan = event.data;
          setMessages((items) => items.map((item) =>
            item.streamId === streamId
              ? { ...item, text: event.data.reply_text, plan: event.data, status: "", streaming: false }
              : item,
          ));
        } else if (event.type === "error") {
          throw new Error(event.message || "Trip planning failed. Please try again.");
        }
      });
      if (!completedPlan) throw new Error("The planning stream ended before returning a trip response.");
    } catch (reason) {
      setError(reason.message);
      setMessages((items) => items.map((item) =>
        item.streamId === streamId
          ? { ...item, text: "I couldn't complete that request. Please try again.", status: "", streaming: false }
          : item,
      ));
    } finally {
      setBusy(false);
    }
    if (completedPlan?.trip_id) {
      try {
        setTrips(await api("/api/trips", { token: auth.token }));
        setSelectedTrip(completedPlan.trip_id);
      } catch (reason) {
        setError(reason.message);
      }
    }
  }

  async function selectHotel(plan, hotel) {
    let selection = { selected_hotel: hotel, hotel_estimate_pkr: null };
    if (plan.trip_id) {
      selection = await api(`/api/trips/${plan.trip_id}/hotels/select`, {
        method: "POST",
        token: auth.token,
        body: JSON.stringify({ hotel_name: hotel.name }),
      });
      setTrips(await api("/api/trips", { token: auth.token }));
    }
    setMessages((items) => {
      const updated = [...items];
      for (let index = updated.length - 1; index >= 0; index -= 1) {
        if (updated[index].plan === plan) {
          updated[index] = {
            ...updated[index],
            plan: {
              ...plan,
              selected_hotel: selection.selected_hotel,
              budget: {
                ...(plan.budget || {}),
                hotel_estimate_pkr: selection.hotel_estimate_pkr,
                hotel_estimate_nights: selection.hotel_estimate_pkr == null ? null : plan.days,
              },
            },
          };
          break;
        }
      }
      return updated;
    });
  }

  async function refreshHistory() {
    setHistoryLoading(true);
    try {
      setTrips(await api("/api/trips", { token: auth.token }));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function refreshBookings() {
    const savedBookings = await api("/api/bookings", { token: auth.token });
    setBusBookings(savedBookings.bus_bookings || []);
    setHotelBookings(savedBookings.hotel_bookings || []);
    return savedBookings;
  }

  async function startCheckout(bookingType, bookingId) {
    const session = await api("/api/payments/safepay/create-session", {
      method: "POST",
      token: auth.token,
      body: JSON.stringify({ booking_type: bookingType, booking_id: bookingId }),
    });
    window.location.assign(session.checkout_url);
  }

  async function reserveBus(details) {
    const booking = await api("/api/bookings/bus", {
      method: "POST",
      token: auth.token,
      body: JSON.stringify(details),
    });
    setBusBookings((current) => [booking, ...current.filter((item) => item.id !== booking.id)]);
    await startCheckout("bus", booking.id);
    return booking;
  }

  async function reserveHotel(details) {
    const booking = await api("/api/bookings/hotel", {
      method: "POST",
      token: auth.token,
      body: JSON.stringify(details),
    });
    setHotelBookings((current) => [booking, ...current.filter((item) => item.id !== booking.id)]);
    await startCheckout("hotel", booking.id);
    return booking;
  }

  async function cancelBooking(bookingType, booking) {
    setError("");
    try {
      await api(`/api/bookings/${bookingType}/${booking.id}`, { method: "DELETE", token: auth.token });
      if (bookingType === "bus") {
        setBusBookings((current) => current.filter((item) => item.id !== booking.id));
      } else {
        setHotelBookings((current) => current.filter((item) => item.id !== booking.id));
      }
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function openBookings() {
    try {
      await refreshBookings();
    } catch (reason) {
      setError(reason.message);
    }
    setShowTrips(true);
  }

  function showReceipt(bookingType, booking) {
    setReceipt({ booking_type: bookingType, booking });
  }

  async function deleteTrip(trip) {
    const previousTrips = trips;
    const previousMessages = messages;
    const previousSelectedTrip = selectedTrip;
    const previousDeskCountry = deskCountry;
    const isActive = selectedTrip === trip.id;
    setTrips((current) => current.filter((item) => item.id !== trip.id));
    if (isActive) {
      setMessages([]);
      setSelectedTrip(null);
      setDeskCountry("");
    }
    setError("");
    try {
      await api(`/api/trips/${trip.id}`, { method: "DELETE", token: auth.token });
    } catch (reason) {
      setTrips(previousTrips);
      if (isActive) {
        setMessages(previousMessages);
        setSelectedTrip(previousSelectedTrip);
        setDeskCountry(previousDeskCountry);
      }
      setError(reason.message);
    }
  }

  if (!auth) return <AuthScreen onAuth={signIn} />;

  return <main className="workspace">
    <NetworkBackground />
    <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
      <div className="sidebar-brand"><Brand compact /><button className="mobile-close" onClick={() => setSidebarOpen(false)}><X size={18} /></button></div>
      <button className="new-plan-button" onClick={() => { setMessages([]); setSelectedTrip(null); setDeskCountry(""); setError(""); setSidebarOpen(false); }}><Plus size={17} /> New trip</button>
      <div className="sidebar-label">RECENT TRIPS &amp; CHATS</div>
      <div className="history-list">
        {historyLoading ? <p className="history-empty">Loading your saved trips…</p> : trips.length ? trips.map((trip) =>
          <div key={trip.id} className="history-row">
            <button className={`history-item ${selectedTrip === trip.id ? "history-item-active" : ""}`} onClick={() => loadTrip(trip)}>
              <span className="history-item-icon"><MapPin size={14} /></span>
              <span className="history-item-copy">
                <b>{trip.title || `${trip.destination} · ${trip.days} Days`}</b>
                <small>{new Date(trip.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small>
              </span>
            </button>
            <button
              className="history-delete"
              aria-label={`Delete ${trip.title || trip.destination} chat`}
              title="Delete chat"
              onClick={() => deleteTrip(trip)}
            ><Trash2 size={15} /></button>
          </div>,
        ) : <p className="history-empty">Your saved travel chats will appear here.</p>}
      </div>
      <button className="booked-link" onClick={openBookings}><span className="booked-icon"><Plane size={16} /></span><span><b>My booked trips</b><small>Past plans &amp; reservations</small></span><ChevronDown size={16} /></button>
      <div className="sidebar-bottom"><div className="profile-row"><span className="avatar">{(auth.user?.username || "T").slice(0, 1).toUpperCase()}</span><div className="profile-meta"><b>{auth.user?.username || "Traveler"}</b><small>{auth.user?.email}</small></div><button className="logout-button" aria-label="Log out" title="Log out" onClick={signOut}><LogOut size={17} /></button></div></div>
    </aside>
    <section className="main-column">
      <header className="topbar"><button className="mobile-menu" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button><div className="breadcrumb"><span>YOUR WORKSPACE</span><ArrowRight size={13} /><b>TRIP PLANNER</b></div><div className="topbar-status"><span className="online-dot" /> YOUR AI TRAVEL COMPANION</div></header>
      <div className="chat-scroll" ref={chatScroll}>
        {messages.length === 0 ? <div className="welcome">
          {error && <div className="inline-error planner-error" role="alert">{error}</div>}
          <div className="welcome-header">
            <span className="welcome-eyebrow">CURATED PAKISTAN TRAVEL PLANNER</span>
            <h1>Where would you<br />love to <em>go?</em></h1>
            <p>Explore Pakistan&apos;s valleys, heritage cities, and coastlines—or ask about weather, hotels, buses, and local tips in English, Roman Urdu, or Urdu.</p>
          </div>
          <DestinationShowcase
            onSelectDestination={prefillDestination}
            onSelectPrompt={(selectedPrompt) => sendMessage(selectedPrompt)}
            disabled={busy}
          />
        </div> : <div className="conversation">
          {messages.map((message, index) => <div className={`message-row ${message.role}`} key={message.streamId || index}>
            {message.role === "assistant" && <span className="assistant-avatar"><Sparkles size={15} /></span>}
            <div className="message-body"><div className="message-bubble"><FormattedReply text={message.text} /></div>{message.streaming && <div className="stream-status" role="status"><span className="stream-status-dot" />{message.status}</div>}{message.plan && <Itinerary
              plan={message.plan}
              onSelectHotel={selectHotel}
              onShowPhotos={(hotelName) => sendMessage(`Show photos of ${hotelName} and its surroundings`)}
              onChooseTransport={(mode) => sendMessage(`I choose ${mode.replace("_", " ")}`)}
              onReserveBus={reserveBus}
              onReserveHotel={reserveHotel}
            />}</div>
          </div>)}
          {error && <div className="inline-error planner-error">{error}</div>}
        </div>}
      </div>
      <form className="composer" onSubmit={(event) => { event.preventDefault(); sendMessage(); }}>
        {draftDestination && (
          <div className="duration-chips-bar" role="group" aria-label={`Choose trip duration for ${draftDestination}`}>
            <span className="duration-chips-label">Duration for {draftDestination}:</span>
            {durationPresets.map((days) => (
              <button
                key={days}
                type="button"
                className="duration-chip"
                onClick={() => applyDurationPreset(days)}
              >
                {days} Days
              </button>
            ))}
          </div>
        )}
        <div
          className={`max-w-[700px] mx-auto w-full flex items-center justify-between gap-3 px-6 py-3 bg-[#0b1324]/90 backdrop-blur-md border border-sky-400/25 focus-within:border-sky-400/60 shadow-[0_0_25px_rgba(14,165,233,0.12)] transition-[border-radius,border-color] duration-200 ${
            isMultiline ? "rounded-[28px]" : "rounded-full"
          }`}
        >
          <textarea
            ref={promptInput}
            rows="1"
            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none resize-none p-0 m-0 text-[15px] leading-[1.6] text-[#e2eaf2] placeholder:text-[#8297aa]"
            value={prompt}
            onChange={(event) => {
              const val = event.target.value;
              setPrompt(val);
              if (!val.trim()) setDraftDestination("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                sendMessage();
              }
            }}
            placeholder="Tell me where you're dreaming of..."
            maxLength={3000}
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!prompt.trim() || busy}
            className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center bg-sky-600 hover:bg-sky-500 text-sky-50 transition-colors disabled:opacity-45 disabled:hover:bg-sky-600"
          >
            <Send size={17} />
          </button>
        </div>
        <p className="composer-disclaimer">Tripora only shares live details when verified by its travel data sources.</p>
      </form>
    </section>
    {showTrips && <div className="modal-backdrop" onClick={() => setShowTrips(false)}>
      <section className="trips-modal bookings-drawer" role="dialog" aria-modal="true" aria-labelledby="bookings-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading"><div><span className="eyebrow-small">YOUR TRIPORA RESERVATIONS</span><h2 id="bookings-title">My booked trips</h2></div><button aria-label="Close bookings" onClick={() => setShowTrips(false)}><X size={19} /></button></div>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <div className="booking-tabs" role="tablist" aria-label="Booking type">
          <button role="tab" aria-selected={activeBookingTab === "bus"} className={activeBookingTab === "bus" ? "active" : ""} onClick={() => setActiveBookingTab("bus")}><Bus size={15} /> Bus Tickets <span>{busBookings.length}</span></button>
          <button role="tab" aria-selected={activeBookingTab === "hotel"} className={activeBookingTab === "hotel" ? "active" : ""} onClick={() => setActiveBookingTab("hotel")}><Hotel size={15} /> Hotel Stays <span>{hotelBookings.length}</span></button>
        </div>
        <div className="booking-drawer-list">
          {activeBookingTab === "bus" ? busBookings.length ? busBookings.map((booking) => {
            const paid = booking.status === "Confirmed & Paid";
            return <article className="saved-booking-card" key={`bus-${booking.id}`}>
              <div className="saved-booking-title"><span className="saved-trip-icon"><Bus size={17} /></span><div><b>{booking.operator}</b><small>{booking.booking_reference}</small></div><span className={`booking-status ${paid ? "paid" : "pending"}`}>{booking.status}</span></div>
              <p>{booking.route}</p>
              <div className="saved-booking-details"><span><b>Travel</b>{new Date(`${booking.travel_date}T00:00:00`).toLocaleDateString()}</span><span><b>Seats</b>{booking.seats}{booking.seat_numbers ? ` · ${booking.seat_numbers}` : ""}</span><span><b>Total</b>PKR {Number(booking.total_fare_pkr).toLocaleString()}</span></div>
              <div className="saved-booking-actions">
                {paid
                  ? <button className="receipt-action" onClick={() => showReceipt("bus", booking)}>View Ticket</button>
                  : <button className="receipt-action" onClick={() => startCheckout("bus", booking.id).catch((reason) => setError(reason.message))}>Pay Now via Safepay</button>}
                {!paid && <button className="cancel-booking-action" disabled={Boolean(booking.safepay_tracker)} title={booking.safepay_tracker ? "Cancel checkout with Safepay before removing this reservation." : "Cancel reservation"} onClick={() => cancelBooking("bus", booking)}><Trash2 size={14} /> Cancel</button>}
              </div>
            </article>;
          }) : <div className="trips-empty"><Bus size={24} /><b>No bus tickets yet</b><span>Your bus reservations will appear here.</span></div>
            : hotelBookings.length ? hotelBookings.map((booking) => {
              const paid = booking.status === "Confirmed & Paid";
              return <article className="saved-booking-card" key={`hotel-${booking.id}`}>
                <div className="saved-booking-title"><span className="saved-trip-icon"><Hotel size={17} /></span><div><b>{booking.hotel_name}</b><small>{booking.booking_reference}</small></div><span className={`booking-status ${paid ? "paid" : "pending"}`}>{booking.status}</span></div>
                <p>{booking.city} · {booking.hotel_address}</p>
                <div className="saved-booking-details"><span><b>Check-in</b>{new Date(`${booking.check_in_date}T00:00:00`).toLocaleDateString()}</span><span><b>Stay</b>{booking.nights} night(s) · {booking.rooms} room(s) · {booking.guests} guest(s)</span><span><b>Total</b>PKR {Number(booking.total_amount_pkr).toLocaleString()}</span></div>
                {booking.room_numbers && <small className="assigned-labels">{booking.room_numbers} · {booking.room_type}</small>}
                <div className="saved-booking-actions">
                  {paid
                    ? <button className="receipt-action" onClick={() => showReceipt("hotel", booking)}>View Invoice</button>
                    : <button className="receipt-action" onClick={() => startCheckout("hotel", booking.id).catch((reason) => setError(reason.message))}>Pay Now via Safepay</button>}
                  {!paid && <button className="cancel-booking-action" disabled={Boolean(booking.safepay_tracker)} title={booking.safepay_tracker ? "Cancel checkout with Safepay before removing this reservation." : "Cancel reservation"} onClick={() => cancelBooking("hotel", booking)}><Trash2 size={14} /> Cancel</button>}
                </div>
              </article>;
            }) : <div className="trips-empty"><Hotel size={24} /><b>No hotel stays yet</b><span>Your hotel reservations will appear here.</span></div>}
        </div>
      </section>
    </div>}
    {receipt && <BookingReceiptModal receipt={receipt} passengerName={auth.user?.username} onClose={() => setReceipt(null)} />}
    {toast && <div className={`payment-toast ${toast.kind}`} role="status">{toast.text}<button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={16} /></button></div>}
    <WhatsAppSupportWidget />
  </main>;
}

export default App;
