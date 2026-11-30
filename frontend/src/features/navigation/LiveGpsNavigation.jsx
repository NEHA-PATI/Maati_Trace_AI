import { useEffect, useMemo, useRef, useState } from "react";
import { Circle, Marker, Polyline, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import { LocateFixed, Mic, MicOff, Pause, Play, Square, Volume2, VolumeX, X } from "lucide-react";

function Camera({ position, follow, onUserMove }) {
  const map = useMap();
  useEffect(() => { const onDrag = () => onUserMove?.(); map.on("dragstart", onDrag); return () => map.off("dragstart", onDrag); }, [map, onUserMove]);
  useEffect(() => { if (position && follow) map.panTo(position, { animate: true, duration: 0.5 }); }, [map, position, follow]);
  return null;
}
function distanceMeters(a, b) { return a && b ? L.latLng(a).distanceTo(L.latLng(b)) : 0; }
function bearing(a, b) {
  if (!a || !b) return null;
  const lat1 = a[0] * Math.PI / 180, lat2 = b[0] * Math.PI / 180, dLon = (b[1] - a[1]) * Math.PI / 180;
  return (Math.atan2(Math.sin(dLon) * Math.cos(lat2), Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)) * 180 / Math.PI + 360) % 360;
}
function direction(degrees) { return degrees == null ? "—" : ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(degrees / 45) % 8]; }
function formatDistance(meters) { return meters == null ? "—" : meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`; }
function speak(text) { if (typeof window !== "undefined" && window.speechSynthesis) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(text)); } }
function markerIcon(type, rotation = 0) {
  const html = type === "current" ? `<div class="mt-current-arrow" style="transform:rotate(${rotation}deg)"><span></span></div>` : `<div class="mt-target-marker"><span>⌖</span></div>`;
  return L.divIcon({ className: `mt-navigation-marker mt-navigation-marker-${type}`, html, iconSize: [42, 42], iconAnchor: [21, 21] });
}

export default function LiveGpsNavigation({ destination, onClear }) {
  const [status, setStatus] = useState("ready");
  const [position, setPosition] = useState(null);
  const [points, setPoints] = useState([]);
  const [route, setRoute] = useState([]);
  const [follow, setFollow] = useState(true);
  const [voice, setVoice] = useState(true);
  const [error, setError] = useState("");
  const watchRef = useRef(null);
  const lastRouteRequestRef = useRef(null);
  const lastVoiceRef = useRef("");
  const stop = () => { if (watchRef.current !== null) navigator.geolocation?.clearWatch(watchRef.current); watchRef.current = null; setStatus("paused"); };
  const start = () => {
    if (!navigator.geolocation) { setError("This device does not support GPS."); setStatus("weak"); return; }
    if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current);
    setError(""); setStatus("acquiring"); if (voice) speak(`Navigation started. Target ${destination.label}.`);
    watchRef.current = navigator.geolocation.watchPosition((event) => {
      const next = [event.coords.latitude, event.coords.longitude];
      const arrived = distanceMeters(next, destination.point) <= Math.max(25, event.coords.accuracy || 25);
      setPosition({ point: next, accuracy: event.coords.accuracy, speed: event.coords.speed, heading: event.coords.heading });
      setPoints((current) => current.length && distanceMeters(current[current.length - 1], next) < 3 ? current : [...current, next]);
      setStatus(arrived ? "arrived" : "navigating");
      if (voice && arrived && lastVoiceRef.current !== "arrived") { speak(`You have arrived at ${destination.label}.`); lastVoiceRef.current = "arrived"; }
    }, (gpsError) => { setError(gpsError.message || "GPS is unavailable."); setStatus("weak"); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 });
  };
  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (!position?.point || !destination?.point) return;
    const routingBase = import.meta.env.VITE_ROUTING_URL || "";
    if (!routingBase) { setRoute([position.point, destination.point]); return; }
    const previous = lastRouteRequestRef.current;
    if (previous && distanceMeters(previous.point, position.point) < 20 && Date.now() - previous.at < 10000) return;
    lastRouteRequestRef.current = { point: position.point, at: Date.now() };
    const controller = new AbortController(); const [fromLat, fromLon] = position.point; const [toLat, toLon] = destination.point;
    fetch(`${routingBase.replace(/\/$/, "")}/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`, { signal: controller.signal }).then((response) => response.ok ? response.json() : null).then((payload) => { const coordinates = payload?.routes?.[0]?.geometry?.coordinates || []; setRoute(coordinates.map(([lon, lat]) => [lat, lon])); }).catch(() => setRoute([position.point, destination.point]));
    return () => controller.abort();
  }, [position?.point?.[0], position?.point?.[1], destination?.point?.[0], destination?.point?.[1]]);
  const distance = useMemo(() => position ? distanceMeters(position.point, destination?.point) : null, [position, destination]);
  const course = position?.heading ?? bearing(position?.point, destination?.point);
  const speedKmh = position?.speed ? position.speed * 3.6 : 0;
  const etaMinutes = speedKmh > 2 && distance ? Math.max(1, Math.round((distance / 1000) / speedKmh * 60)) : null;
  const currentIcon = useMemo(() => markerIcon("current", course || 0), [course]);
  const targetIcon = useMemo(() => markerIcon("target"), []);
  if (!destination) return null;
  const statusLabel = { ready: "Ready to navigate", acquiring: "Finding your location", navigating: "Live navigation", paused: "Navigation paused", arrived: "Arrived", weak: "GPS needs attention" }[status] || status;
  return <>
    <Camera position={position?.point} follow={follow} onUserMove={() => setFollow(false)} />
    {position ? <><Marker position={position.point} icon={currentIcon}><Popup>Current GPS location<br />Accuracy: {Math.round(position.accuracy || 0)} m</Popup></Marker><Circle center={position.point} radius={Math.max(5, position.accuracy || 5)} pathOptions={{ color: "#2563eb", fillColor: "#60a5fa", fillOpacity: 0.16, weight: 2 }} /></> : null}
    <Marker position={destination.point} icon={targetIcon}><Popup>Target: {destination.label}</Popup></Marker>
    {route.length > 1 ? <Polyline positions={route} pathOptions={{ color: "#f97316", weight: 5, opacity: 0.9, dashArray: "2 10", lineCap: "round" }} /> : null}
    {points.length > 1 ? <Polyline positions={points} pathOptions={{ color: "#2563eb", weight: 3, opacity: 0.55 }} /> : null}
    <div className="absolute bottom-4 left-4 right-4 z-[700] rounded-3xl border border-white/70 bg-white/95 p-4 shadow-2xl backdrop-blur md:left-auto md:w-[350px]">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${status === "navigating" ? "bg-emerald-500 animate-pulse" : status === "arrived" ? "bg-orange-500" : "bg-slate-400"}`} /><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{statusLabel}</p></div><p className="mt-1 truncate text-base font-bold text-slate-950">{destination.label}</p></div><button type="button" onClick={onClear} aria-label="Clear destination" className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
      <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 p-2 text-center"><div><p className="text-lg font-bold text-slate-900">{formatDistance(distance)}</p><p className="text-[10px] font-semibold uppercase text-slate-500">remaining</p></div><div><p className="text-lg font-bold text-slate-900">{direction(course)}</p><p className="text-[10px] font-semibold uppercase text-slate-500">direction</p></div><div><p className="text-lg font-bold text-slate-900">{etaMinutes ? `${etaMinutes}m` : "—"}</p><p className="text-[10px] font-semibold uppercase text-slate-500">ETA</p></div></div>
      {error ? <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p> : null}
      <div className="mt-3 flex gap-2"><button type="button" onClick={status === "navigating" || status === "acquiring" ? stop : start} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700">{status === "navigating" || status === "acquiring" ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{status === "navigating" || status === "acquiring" ? "Pause" : status === "arrived" ? "Restart GPS" : "Start GPS"}</button><button type="button" onClick={() => setFollow(true)} className={`rounded-xl border px-3 ${follow ? "border-blue-200 bg-blue-50 text-blue-700" : "border-slate-200"}`} title="Follow GPS"><LocateFixed className="h-4 w-4" /></button><button type="button" onClick={() => setVoice((value) => { const next = !value; if (next) speak("Voice guidance on."); return next; })} className="rounded-xl border border-slate-200 px-3" title="Voice guidance">{voice ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button><button type="button" onClick={stop} className="rounded-xl border border-slate-200 px-3" title="Stop GPS"><Square className="h-4 w-4" /></button></div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500"><span>{position?.accuracy ? `GPS accuracy ±${Math.round(position.accuracy)} m` : "GPS not active"}{speedKmh > 2 ? ` · ${Math.round(speedKmh)} km/h` : ""}</span><span className="inline-flex items-center gap-1">{voice ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}{voice ? "Voice on" : "Muted"}</span></div>
    </div>
  </>;
}
