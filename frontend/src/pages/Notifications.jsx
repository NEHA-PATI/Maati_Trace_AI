import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bell, AlertTriangle, Info, CheckCircle, ChevronRight,
  Leaf, Droplets, Satellite, MapPin, User
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "@/features/i18n";
import { getMyFarmerProfile, getFarmerFarms } from "@/lib/api/farmer";
import { getLatestFarmCalculations } from "@/lib/api/analytics";

void motion;

// Farm map snapshot thumbnail (real satellite/field imagery)
const FARM_THUMBNAILS = {
  "MF-0042": "https://res.cloudinary.com/dkst917dg/image/upload/v1780464229/31_h2wcys.jpg",
  "MF-0043": "https://res.cloudinary.com/dkst917dg/image/upload/v1780464229/34_sgalr8.jpg",
  "MF-0089": "https://res.cloudinary.com/dkst917dg/image/upload/v1780464057/33_eevoop.jpg",
};

// FPO vs individual farmer type
// type: "fpo" shows farm thumbnail + farmer icon; type: "farmer" shows only farm thumbnail
const ALL_NOTIFICATIONS = [
  {
    id: 1,
    priority: "high",
    icon: Droplets,
    title: "Moisture Stress Detected",
    detail: "Farm MF-0042 — Puri Sadar Block. NDMI dropped below 0.2 in 4 map cells.",
    time: "12 min ago",
    farmId: "MF-0042",
    notifType: "fpo",
    farmerName: "Ramesh Sahoo",
    farmerVillage: "Tangi Village",
  },
  {
    id: 2,
    priority: "high",
    icon: AlertTriangle,
    title: "Cloud Cover Warning",
    detail: "Latest Sentinel-2 scene for Nayagarh district — 78% cloud cover. Scene marked unusable.",
    time: "1 hr ago",
    farmId: null,
    notifType: "system",
  },
  {
    id: 3,
    priority: "high",
    icon: Leaf,
    title: "Vegetation Anomaly",
    detail: "Farm MF-0043 — NDVI deviation detected in cells 08–12. Decline of 0.15 from 14-day average.",
    time: "2 hrs ago",
    farmId: "MF-0043",
    notifType: "farmer",
  },
  {
    id: 4,
    priority: "medium",
    icon: MapPin,
    title: "New Farm Registered",
    detail: "Farm MF-0089 in Khurda Block — location verified, 14 map cells generated.",
    time: "3 hrs ago",
    farmId: "MF-0089",
    notifType: "fpo",
    farmerName: "Suresh Nayak",
    farmerVillage: "Bhubaneswar Block",
  },
  {
    id: 5,
    priority: "medium",
    icon: Satellite,
    title: "Raster Processing Complete",
    detail: "Batch B-0034 — 34 farms processed. 32 successful, 2 failed cloud validation.",
    time: "5 hrs ago",
    farmId: null,
    notifType: "system",
  },
  {
    id: 6,
    priority: "medium",
    icon: CheckCircle,
    title: "Bulk Upload Processed",
    detail: "CSV batch from FPO-PURI-001 — 6 rows. 4 registered successfully, 2 validation errors.",
    time: "6 hrs ago",
    farmId: null,
    notifType: "system",
  },
  {
    id: 7,
    priority: "low",
    icon: Satellite,
    title: "Satellite Scene Available",
    detail: "Sentinel-2B scene dated 2025-01-15 indexed for Puri district. Cloud cover: 12.4%.",
    time: "8 hrs ago",
    farmId: null,
    notifType: "system",
  },
  {
    id: 8,
    priority: "low",
    icon: Leaf,
    title: "Vegetation Growth Trend",
    detail: "Farm MF-0042 — NDVI trend +0.08 over 30 days. Growth trajectory normal for kharif season.",
    time: "12 hrs ago",
    farmId: "MF-0042",
    notifType: "farmer",
  },
];

const PRIORITY_CONFIG = {
  high:   { dot: "bg-red-400",    ring: "ring-red-100",    badge: "bg-red-50 text-red-600",    bar: "bg-red-300",   labelKey: "critical" },
  medium: { dot: "bg-amber-400",  ring: "ring-amber-100",  badge: "bg-amber-50 text-amber-700", bar: "bg-amber-300", labelKey: "warning" },
  low:    { dot: "bg-emerald-400",ring: "ring-emerald-100",badge: "bg-emerald-50 text-emerald-700", bar: "bg-emerald-300", labelKey: "info" },
};

export default function Notifications() {
  const [filter, setFilter] = useState("all");
  const { t } = useTranslation();

  const analyticsAlerts = useQuery({
    queryKey: ["farmer-analytics-alerts"],
    queryFn: async () => {
      const profile = await getMyFarmerProfile();
      const farmsPayload = await getFarmerFarms(profile.farmer_id);
      const farms = Array.isArray(farmsPayload) ? farmsPayload : farmsPayload?.items || farmsPayload?.farms || [];
      const results = await Promise.all(farms.map(async (farm) => {
        const calculations = await getLatestFarmCalculations(farm.farm_id, "farm").catch(() => []);
        return { farm, calculations };
      }));
      return results.flatMap(({ farm, calculations }) => calculations.filter((row) => ["critical", "high", "attention", "poor"].includes(String(row.status_label || "").toLowerCase())).map((row) => ({
        id: `analytics-${farm.farm_id}-${row.prediction_key}`,
        priority: ["critical", "high"].includes(String(row.status_label || "").toLowerCase()) ? "high" : "medium",
        icon: row.prediction_key.includes("water") ? Droplets : AlertTriangle,
        title: `${row.display_name || row.prediction_key} alert`,
        detail: `${farm.farm_name || "Your farm"} is showing ${String(row.status_label || "needs attention").toLowerCase()} (${Math.round(Number(row.score || 0))}/100).`,
        time: row.result_date || "Latest analysis",
        farmId: farm.farm_id,
        notifType: "farmer",
      })));
    },
    staleTime: 60_000,
  });

  const notifications = useMemo(() => [...(analyticsAlerts.data || []), ...ALL_NOTIFICATIONS], [analyticsAlerts.data]);

  const filtered = filter === "all"
    ? notifications
    : notifications.filter(n => n.priority === filter);

  return (
    <div className="p-4 md:p-6 max-w-3xl mx-auto space-y-5" style={{ fontFamily: "'Poppins', sans-serif" }}>

      {/* Header */}
      <div className="flex flex-col items-start gap-3">
        <div className="w-full text-center">
          <h1 className="text-lg font-semibold text-gray-900 tracking-tight">Notifications</h1>
          <p className="mt-0.5 whitespace-nowrap text-xs leading-4 text-gray-400">{t("notificationSummary")}</p>
        </div>
        <div className="flex w-full items-center gap-1 rounded-2xl border border-gray-200/80 bg-gray-100/80 p-1.5" role="tablist" aria-label="Notification priority">
          {["all", "high", "medium", "low"].map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              role="tab"
              aria-selected={filter === f}
              className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold capitalize transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
                filter === f
                  ? "text-gray-900"
                  : "text-gray-500 hover:bg-white/60 hover:text-gray-800"
              }`}
            >
              {t(f === "all" ? "all" : PRIORITY_CONFIG[f].labelKey)}
              {filter === f && <motion.span layoutId="notification-tab" className="absolute inset-0 -z-0 rounded-xl bg-white shadow-sm" transition={{ type: "spring", stiffness: 420, damping: 32 }} />}
              <span className="relative z-10">{f}</span>
              {f === "high" && (
                <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-red-400" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Notification cards */}
      <AnimatePresence mode="wait">
        <motion.div key={filter} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }} className="space-y-3" role="tabpanel">
          {filtered.map((n, i) => {
          const Icon = n.icon;
          const cfg = PRIORITY_CONFIG[n.priority];
          const thumb = n.farmId ? FARM_THUMBNAILS[n.farmId] : null;
          const showFarmerIcon = n.notifType === "fpo";

            return (
            <motion.div
              key={n.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow overflow-hidden"
            >
              {/* Priority accent bar top */}
              <div className={`h-0.5 w-full ${cfg.bar} opacity-60`} />

              <div className="p-4 flex gap-3">
                {/* Icon bubble */}
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ring-4 ${cfg.badge} ${cfg.ring}`}>
                  <Icon className="w-4 h-4" />
                </div>

                {/* Main content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <h3 className="text-sm font-semibold text-gray-900 leading-snug">{n.title}</h3>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {n.priority === "high" && (
                        <span className="w-1.5 h-1.5 rounded-full bg-red-400 pulse-live flex-shrink-0" />
                      )}
                      <span className={`text-[9px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${cfg.badge}`}>
                        {t(cfg.labelKey)}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-gray-500 leading-relaxed mb-2">{n.detail}</p>

                  {/* Thumbnails row — farm map + farmer icon */}
                  {(thumb || showFarmerIcon) && (
                    <div className="flex items-center gap-2 mb-2">
                      {/* Farm map snapshot — always shown if farmId exists */}
                      {thumb && (
                        <div className="w-14 h-10 rounded-lg overflow-hidden border border-gray-200 flex-shrink-0">
                          <img src={thumb} alt="Farm map" className="w-full h-full object-cover" />
                        </div>
                      )}
                      {/* Farmer identity chip — only for FPO notifications */}
                      {showFarmerIcon && n.farmerName && (
                        <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-100 rounded-lg px-2 py-1">
                          <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                            <User className="w-3 h-3 text-emerald-600" />
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold text-gray-700 leading-none">{n.farmerName}</p>
                            <p className="text-[9px] text-gray-400 leading-none mt-0.5">{n.farmerVillage}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Footer row */}
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] text-gray-300">{n.time}</span>
                    {n.farmId && (
                      <Link
                        to={`/land/${n.farmId}`}
                        className="text-[10px] font-semibold text-emerald-600 hover:text-emerald-700 flex items-center gap-0.5 ml-auto"
                      >
                        View Farm <ChevronRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
            );
          })}
          {!filtered.length && <p className="rounded-2xl border border-dashed border-gray-200 bg-white p-8 text-center text-sm text-gray-500">No notifications in this priority.</p>}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
