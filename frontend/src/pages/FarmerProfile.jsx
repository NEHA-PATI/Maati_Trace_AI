import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  User, MapPin, Phone, Hexagon, Plus, Calendar,
  Leaf, Droplets, Camera, X, Upload, CheckCircle2,
  BadgeCheck, Pencil, Map as MapIcon,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import StatStrip from "@/components/ui-custom/StatStrip";
import FarmCard from "@/components/ui-custom/FarmCard";
import FarmerLandMap from "@/components/ui-custom/FarmerLandMap";
import FarmPointerMap from "@/components/ui-custom/FarmPointerMap";
import {
  getFarmer,
  getFarmerFarms,
  getFarmerSummary,
  getMyFarmerProfile,
} from "@/lib/api/farmer";
import { getStoredUser } from "@/features/auth/session";
import { deleteFarm, restoreFarm } from "@/lib/api/farm";
import { useTranslation } from "@/features/i18n";

const DEFAULT_FARMER = {
  id: "FR-000",
  name: "Farmer profile",
  village: "Not available",
  block: "Not available",
  district: "Not available",
  state: "Odisha",
  phone: "Not available",
  email: "Not available",
  fpoName: "Independent farmer",
  fpoId: null,
  aadhaarLast4: "----",
  registeredDate: "Active profile",
  photo: null,
};

function PhotoModal({ onClose, onSave }) {
  const { t } = useTranslation();
  const fileRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = (e) => setPreview(e.target.result);
    reader.readAsDataURL(file);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files[0]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 20 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative z-10 w-full max-w-sm rounded-3xl bg-white p-7 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onClose} className="absolute right-4 top-4 rounded-xl p-1.5 text-gray-400 transition-colors hover:bg-gray-100">
          <X className="h-4 w-4" strokeWidth={2.5} />
        </button>

        <div className="mb-5 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50">
            <Camera className="h-6 w-6 text-emerald-500" strokeWidth={2.5} />
          </div>
          <h3 className="text-base font-bold text-gray-800">{t("uploadProfilePhoto")}</h3>
          <p className="mt-1 text-xs text-gray-400">JPG, PNG or WEBP · Max 5 MB</p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => fileRef.current?.click()}
          className={`relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed py-8 transition-all ${
            dragging ? "border-emerald-400 bg-emerald-50" : "border-gray-200 hover:border-emerald-300 hover:bg-gray-50"
          }`}
        >
          {preview ? (
            <img src={preview} alt="Preview" className="h-24 w-24 rounded-full border-4 border-emerald-100 object-cover shadow" />
          ) : (
            <>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100">
                <Upload className="h-5 w-5 text-gray-400" strokeWidth={2.5} />
              </div>
              <span className="text-center text-xs text-gray-400">
                {t("dragAndDrop")} <span className="font-semibold text-emerald-500">{t("browse")}</span>
              </span>
            </>
          )}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFile(e.target.files[0])} />
        </div>

        <div className="mt-5 flex gap-3">
          <button onClick={onClose} className="flex-1 rounded-2xl border border-gray-200 py-2.5 text-xs font-medium text-gray-500 transition-colors hover:bg-gray-50">
            {t("cancel")}
          </button>
          <button
            onClick={() => preview && onSave(preview)}
            disabled={!preview}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-emerald-500 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.5} />
            {t("savePhoto")}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function SkeletonBlock({ className = "" }) {
  return <div className={`animate-[pulse_0.9s_ease-in-out_infinite] rounded-xl bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 bg-[length:200%_100%] shadow-inner ${className}`} aria-hidden="true" />;
}

function FarmerDashboardSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="mt-surface mt-skeleton-enter w-full space-y-4 p-4 md:p-6" role="status" aria-label="Loading dashboard">
      <span className="sr-only">Loading your dashboard</span>

      <div className="space-y-2">
        <SkeletonBlock className="h-7 w-64 rounded-lg" />
        <SkeletonBlock className="h-4 w-80 rounded-lg" />
      </div>

      <section className="flex flex-col gap-5 rounded-[var(--mt-radius-lg)] border border-slate-200 bg-white p-4 shadow-sm sm:p-5 md:flex-row md:items-center md:justify-between md:p-6">
        <div className="flex items-center gap-4">
          <SkeletonBlock className="h-16 w-16 shrink-0 rounded-full sm:h-[68px] sm:w-[68px]" />
          <div className="space-y-2.5">
            <SkeletonBlock className="h-5 w-44 rounded-lg" />
            <SkeletonBlock className="h-3.5 w-56 rounded-lg" />
            <SkeletonBlock className="h-6 w-32 rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-5 sm:flex sm:gap-8">
          <div className="space-y-2"><SkeletonBlock className="h-3 w-12" /><SkeletonBlock className="h-5 w-24" /></div>
          <div className="space-y-2"><SkeletonBlock className="h-3 w-12" /><SkeletonBlock className="h-5 w-20" /></div>
        </div>
        <div className="flex gap-2.5"><SkeletonBlock className="h-11 w-28 rounded-full" /><SkeletonBlock className="h-11 w-32 rounded-full" /></div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {["a", "b", "c", "d"].map((key) => (
          <div key={key} className="rounded-[var(--mt-radius-md)] border border-slate-200 bg-white p-4 shadow-sm">
            <SkeletonBlock className="h-3 w-20" /><SkeletonBlock className="mt-3 h-7 w-24 rounded-lg" />
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-[var(--mt-radius-md)] border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between"><SkeletonBlock className="h-5 w-36" /><SkeletonBlock className="h-4 w-16" /></div>
        <div className="relative mt-4 h-[280px] overflow-hidden rounded-2xl bg-slate-100 p-4 md:h-[420px]">
          <SkeletonBlock className="absolute left-5 top-5 h-8 w-28 rounded-lg" />
          <SkeletonBlock className="absolute right-5 top-5 h-8 w-24 rounded-lg" />
          <SkeletonBlock className="absolute left-[18%] top-[28%] h-5 w-5 rounded-full" />
          <SkeletonBlock className="absolute left-[55%] top-[42%] h-6 w-6 rounded-full" />
          <SkeletonBlock className="absolute right-[18%] bottom-[24%] h-5 w-5 rounded-full" />
          <SkeletonBlock className="absolute bottom-5 left-5 h-3 w-44" />
          <SkeletonBlock className="absolute bottom-5 right-5 h-3 w-28" />
          <div className="absolute inset-0 opacity-30 [background-image:linear-gradient(45deg,transparent_48%,#cbd5e1_49%,#cbd5e1_51%,transparent_52%),linear-gradient(-45deg,transparent_48%,#cbd5e1_49%,#cbd5e1_51%,transparent_52%)] [background-size:42px_42px]" />
        </div>
      </section>

      <div className="flex items-center justify-between"><SkeletonBlock className="h-6 w-32" /><SkeletonBlock className="h-11 w-28 rounded-full" /></div>
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
        {["a", "b", "c"].map((key) => (
          <div key={key} className="rounded-[var(--mt-radius-md)] bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-center justify-between"><SkeletonBlock className="h-5 w-32" /><SkeletonBlock className="h-7 w-7 rounded-full" /></div>
            <SkeletonBlock className="mt-4 h-3 w-4/5" /><SkeletonBlock className="mt-2 h-3 w-3/5" />
            <div className="mt-6 grid grid-cols-2 gap-3"><SkeletonBlock className="h-10" /><SkeletonBlock className="h-10" /></div>
            <SkeletonBlock className="mt-4 h-3 w-full" />
          </div>
        ))}
      </div>
      <section className="rounded-[var(--mt-radius-md)] border border-slate-200 bg-white p-5 shadow-sm"><SkeletonBlock className="h-4 w-36" /><SkeletonBlock className="mt-5 h-3 w-full" /><SkeletonBlock className="mt-6 h-3 w-4/5" /></section>
      <section className="rounded-[var(--mt-radius-md)] border border-slate-200 bg-white p-5 shadow-sm"><SkeletonBlock className="h-5 w-40" /><SkeletonBlock className="mt-4 h-16 w-full" /></section>
    </div>
  );
}

export default function FarmerProfile() {
  const { t } = useTranslation();
  const { farmerId } = useParams();
  const location = useLocation();
  const user = getStoredUser();
  const isSelfRoute = location.pathname === "/farmer/me";

  const [farmer, setFarmer] = useState(DEFAULT_FARMER);
  const [farms, setFarms] = useState([]);
  const [summary, setSummary] = useState(null);
  // A self-dashboard can show its shell immediately after login. Profile,
  // summary, and farm data hydrate into it without blocking the first paint.
  const [loading, setLoading] = useState(() => !isSelfRoute);
  const [dashboardDataLoading, setDashboardDataLoading] = useState(true);
  const [error, setError] = useState("");
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [farmAction, setFarmAction] = useState(null);
  const [farmNameConfirmation, setFarmNameConfirmation] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const activeFarms = useMemo(() => farms.filter((farm) => !farm.isDeleted), [farms]);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      if (!isSelfRoute) setLoading(true);
      setDashboardDataLoading(true);
      setError("");

      try {
        const farmerPayload = isSelfRoute
          ? await getMyFarmerProfile()
          : await getFarmer(farmerId);

        if (!cancelled) {
          setFarmer((prev) => ({
            ...prev,
            id: farmerPayload.farmer_id,
            name: farmerPayload.full_name || prev.name,
            village: farmerPayload.village_name || prev.village,
            block: farmerPayload.block_name || prev.block,
            district: farmerPayload.district_name || prev.district,
            state: farmerPayload.state_name || prev.state,
            phone: farmerPayload.phone_number || user?.phone_number || prev.phone,
            email: user?.email || prev.email,
            fpoId: farmerPayload.fpo_id || null,
          }));
          setLoading(false);
        }

        const [summaryPayload, farmsPayload] = await Promise.all([
          getFarmerSummary(farmerPayload.farmer_id).catch(() => null),
          getFarmerFarms(farmerPayload.farmer_id).catch(() => []),
        ]);

        if (cancelled) return;

        setSummary(summaryPayload);
        setFarmer((prev) => ({
          ...prev,
          id: farmerPayload.farmer_id,
          name: farmerPayload.full_name || "Unnamed farmer",
          village: farmerPayload.village_name || "Village unavailable",
          block: farmerPayload.block_name || "Block unavailable",
          district: farmerPayload.district_name || "District unavailable",
          state: farmerPayload.state_name || "Odisha",
          phone: farmerPayload.phone_number || user?.phone_number || "Not available",
          email: user?.email || "Not available",
          fpoName: summaryPayload?.fpo_name || "Independent farmer",
          fpoId: farmerPayload.fpo_id || null,
        }));

        setFarms(
          (farmsPayload || []).map((farmItem) => {
            const polygon = farmItem.polygon_geojson?.coordinates?.[0] || [];
            const center =
              farmItem.bbox?.length === 4
                ? [
                    (farmItem.bbox[1] + farmItem.bbox[3]) / 2,
                    (farmItem.bbox[0] + farmItem.bbox[2]) / 2,
                  ]
                : polygon[0]
                  ? [polygon[0][1], polygon[0][0]]
                  : [20.2961, 85.8245];

            return {
              id: farmItem.farm_id,
              surveyNumber: farmItem.survey_number || "Survey pending",
              village: farmItem.village_name || farmerPayload.village_name || "Village unavailable",
              block: farmItem.block_name || farmerPayload.block_name || "Block unavailable",
              district: farmItem.district_name || farmerPayload.district_name || "District unavailable",
              area: Number(farmItem.area_acres || 0),
              crop: "Crop data pending",
              lastSatelliteDate: summaryPayload?.latest_observation_date || "Pending",
              ndvi: Number(summaryPayload?.avg_ndvi || 0),
              moisture: Number(summaryPayload?.avg_ndmi || 0),
              status: farmItem.is_active ? "verified" : "pending",
              h3Count: farmItem.h3_cell_count || 0,
              center,
              polygon: polygon.map(([lng, lat]) => [lat, lng]),
              farmName: farmItem.farm_name || "Registered farm",
              isDeleted: !farmItem.is_active,
            };
          }),
        );
        setDashboardDataLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(typeof err?.message === "string" ? err.message : "Unable to load farmer profile.");
        setDashboardDataLoading(false);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [farmerId, isSelfRoute, user?.email, user?.phone_number]);

  const totalArea = useMemo(
    () => farms.reduce((sum, item) => sum + Number(item.area || 0), 0),
    [farms],
  );

  const avgNdvi = useMemo(() => {
    if (!farms.length) return Number(summary?.avg_ndvi || 0);
    const total = farms.reduce((sum, item) => sum + Number(item.ndvi || 0), 0);
    return total / farms.length;
  }, [farms, summary]);

  const avgMoisture = useMemo(() => {
    if (!farms.length) return Number(summary?.avg_ndmi || 0);
    const total = farms.reduce((sum, item) => sum + Number(item.moisture || 0), 0);
    return total / farms.length;
  }, [farms, summary]);

  const handleSavePhoto = (dataUrl) => {
    setFarmer((prev) => ({ ...prev, photo: dataUrl }));
    setShowPhotoModal(false);
  };

  const firstName = (farmer.name || "").trim().split(/\s+/)[0] || "there";
  const healthLabel =
    !avgNdvi || avgNdvi <= 0
      ? t("checking")
      : avgNdvi > 0.5
        ? t("healthy")
        : avgNdvi > 0.3
          ? t("okay")
          : t("needsCare");
  const lastCheck = summary?.latest_observation_date || t("waiting");

  const callablePhoneHref = useMemo(() => {
    const raw = farmer.phone;
    if (!raw || raw === "Not available") return null;
    const digitsAndPlus = String(raw).replace(/(?!^\+)[^\d]/g, "");
    const normalised = digitsAndPlus.startsWith("+")
      ? digitsAndPlus
      : digitsAndPlus.length === 10
        ? `+91${digitsAndPlus}`
        : digitsAndPlus;
    return normalised ? `tel:${normalised}` : null;
  }, [farmer.phone]);

  // Keep this after every hook so the hook order is identical on every
  // render, including the initial loading render.
  if (loading) {
    return <FarmerDashboardSkeleton />;
  }

  async function confirmFarmAction() {
    if (!farmAction || (farmAction.type === "delete" && farmNameConfirmation.trim() !== farmAction.farm.farmName)) return;
    setActionBusy(true);
    try {
      const updated = farmAction.type === "delete" ? await deleteFarm(farmAction.farm.id) : await restoreFarm(farmAction.farm.id);
      setFarms((items) => items.map((item) => item.id === farmAction.farm.id ? { ...item, isDeleted: !updated.is_active } : item));
      setFarmAction(null); setFarmNameConfirmation("");
    } finally { setActionBusy(false); }
  }

  return (
    <div className="mt-surface w-full space-y-4 p-4 md:p-6">
      <AnimatePresence>
        {showPhotoModal && (
          <PhotoModal onClose={() => setShowPhotoModal(false)} onSave={handleSavePhoto} />
        )}
      </AnimatePresence>

      <div>
        <h1 className="text-[22px] font-extrabold text-[var(--mt-ink)]">{t("welcomeBack")}, {firstName}</h1>
        <p className="mt-0.5 text-[13px] font-semibold text-[var(--mt-ink-soft)]">
          {t("farmsDoingToday")}
        </p>
      </div>

      {!loading && error && (
        <div className="rounded-[var(--mt-radius-md)] border border-[var(--mt-clay)]/30 bg-[var(--mt-clay-tint)] p-6 text-sm font-semibold text-[var(--mt-clay-text)]">
          {error}
        </div>
      )}

      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="flex flex-col gap-5 rounded-[var(--mt-radius-lg)] border border-[var(--mt-line)] bg-white p-4 sm:p-5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-5 md:p-6"
      >
        <div className="flex items-start gap-3.5 sm:items-center sm:gap-4">
          <div className="relative shrink-0">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full bg-[var(--mt-leaf-tint)] text-[var(--mt-leaf-deep)] sm:h-[68px] sm:w-[68px]">
              {farmer.photo ? (
                <img src={farmer.photo} alt={farmer.name} className="h-full w-full object-cover" />
              ) : (
                <User className="h-8 w-8" strokeWidth={2} />
              )}
            </div>
            <button
              onClick={() => setShowPhotoModal(true)}
              className="absolute -bottom-0.5 -right-0.5 flex h-[26px] w-[26px] items-center justify-center rounded-full border-2 border-white bg-[var(--mt-leaf)] text-white"
              aria-label={t("changeProfilePhoto")}
              title={t("changeProfilePhoto")}
            >
              {farmer.photo ? <Camera className="h-3.5 w-3.5" strokeWidth={2.6} /> : <Plus className="h-3.5 w-3.5" strokeWidth={3} />}
            </button>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[18px] font-extrabold leading-tight text-[var(--mt-ink)] sm:text-[21px]">{farmer.name}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--mt-leaf)] px-2.5 py-1 text-[11.5px] font-bold text-white">
                <BadgeCheck className="h-3.5 w-3.5" strokeWidth={2.6} />
                {t("registered")}
              </span>
            </div>
            <div className="mt-2 flex items-start gap-1.5 text-[13px] font-semibold leading-5 text-[var(--mt-ink-soft)]">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--mt-clay)]" strokeWidth={2.2} />
              <span className="line-clamp-2">{[farmer.village, farmer.block, farmer.district].filter(Boolean).join(", ")}</span>
            </div>
            <span className="mt-2 inline-block rounded-full bg-[var(--mt-leaf-tint)] px-3 py-1 text-[12px] font-bold text-[var(--mt-leaf-deep)]">
              {farmer.fpoName}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 border-t border-[var(--mt-line)] pt-4 md:flex md:w-auto md:gap-8 md:border-0 md:px-1 md:pt-0">
          <div>
            <div className="text-[11px] font-bold text-[var(--mt-ink-faint)]">{t("phone")}</div>
            <div className="mt-1 flex items-center gap-1.5 text-[14px] font-bold text-[var(--mt-ink)]">
              <Phone className="h-3.5 w-3.5 shrink-0 text-[var(--mt-leaf)]" strokeWidth={2.4} />
              <span className="truncate">{farmer.phone}</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold text-[var(--mt-ink-faint)]">{t("idCard")}</div>
            <div className="mt-1 flex items-center gap-1.5 text-[14px] font-bold text-[var(--mt-ink)]">
              <BadgeCheck className="h-3.5 w-3.5 text-[var(--mt-leaf)]" strokeWidth={2.6} />
              {t("verified")}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 border-t border-[var(--mt-line)] pt-4 md:flex md:w-auto md:border-0 md:pt-0">
          {callablePhoneHref ? (
            <a
              href={callablePhoneHref}
              className="flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--mt-leaf)] px-4 text-[13.5px] font-bold text-white"
            >
              <Phone className="h-4 w-4" strokeWidth={2.4} />
              {t("callMe")}
            </a>
          ) : (
            <span className="flex h-11 items-center justify-center gap-2 rounded-full bg-[var(--mt-paper-warm)] px-4 text-[13.5px] font-bold text-[var(--mt-ink-faint)]">
              <Phone className="h-4 w-4" strokeWidth={2.4} />
              {t("noNumber")}
            </span>
          )}
          <Link
            to="/settings"
            className="flex h-11 items-center justify-center gap-2 rounded-full border-[1.5px] border-[var(--mt-leaf)]/25 bg-white px-4 text-[13.5px] font-bold text-[var(--mt-leaf-deep)]"
          >
            <Pencil className="h-4 w-4" strokeWidth={2.4} />
            {t("editProfile")}
          </Link>
          <Link
            to="/farmer/fpo"
            className="flex h-11 items-center justify-center gap-2 rounded-full border-[1.5px] border-[var(--mt-leaf)]/25 bg-[var(--mt-paper-warm)] px-4 text-[13.5px] font-bold text-[var(--mt-leaf-deep)]"
          >
            {farmer.fpoName === "Independent farmer" ? t("findFpo") : t("manageFpo")}
          </Link>
        </div>
      </motion.section>

      <StatStrip
        desktopColumnsClass="lg:grid-cols-4"
        items={[
          { label: t("yourFarms"), value: dashboardDataLoading ? "—" : activeFarms.length, icon: MapPin },
          { label: t("totalLand"), value: dashboardDataLoading ? "—" : totalArea.toFixed(1), unit: dashboardDataLoading ? "" : "ac", icon: Hexagon },
          { label: t("plantHealth"), value: dashboardDataLoading ? "Loading…" : healthLabel, icon: Leaf },
          { label: t("lastCheck"), value: dashboardDataLoading ? "Loading…" : lastCheck, icon: Calendar },
        ]}
      />

      {/* <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="overflow-hidden rounded-[var(--mt-radius-md)] border border-[var(--mt-line)] bg-white"
      >
        <div className="flex items-center justify-between px-5 py-4">
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[var(--mt-ink)]">
            <MapIcon className="h-[18px] w-[18px]" strokeWidth={2.1} />
            Farm Land Map
          </span>
          <span className="text-[12.5px] font-semibold text-[var(--mt-ink-soft)]">
            {farms.length === 1 ? "1 farm" : `${farms.length} farms`} &middot; Tap a pin to open
          </span>
        </div>
        <FarmerLandMap farms={farms} />
      </motion.div> */}

      <div className="overflow-hidden rounded-[var(--mt-radius-md)] border border-[var(--mt-line)] bg-white">
        <div className="flex items-center justify-between px-5 py-4">
          <span className="flex items-center gap-2 text-[16px] font-extrabold text-[var(--mt-ink)]">
            <MapPin className="h-[18px] w-[18px]" strokeWidth={2.1} />
            {t("farmPointers")}
          </span>
          <span className="text-[12.5px] font-semibold text-[var(--mt-ink-soft)]">
            {farms.length === 1 ? "1 farm" : `${farms.length} farms`}
          </span>
        </div>
        <div className="p-3">
          {dashboardDataLoading ? (
            <div className="relative h-[420px] overflow-hidden rounded-2xl bg-slate-100">
              <SkeletonBlock className="absolute left-5 top-5 h-8 w-28 rounded-lg" />
              <SkeletonBlock className="absolute right-5 top-5 h-8 w-24 rounded-lg" />
              <SkeletonBlock className="absolute left-[18%] top-[28%] h-5 w-5 rounded-full" />
              <SkeletonBlock className="absolute left-[55%] top-[42%] h-6 w-6 rounded-full" />
              <SkeletonBlock className="absolute right-[18%] bottom-[24%] h-5 w-5 rounded-full" />
              <div className="absolute inset-0 opacity-30 [background-image:linear-gradient(45deg,transparent_48%,#cbd5e1_49%,#cbd5e1_51%,transparent_52%),linear-gradient(-45deg,transparent_48%,#cbd5e1_49%,#cbd5e1_51%,transparent_52%)] [background-size:42px_42px]" />
            </div>
          ) : (
            <FarmPointerMap
              farms={activeFarms.map((farmItem) => ({
                farm_id: farmItem.id,
                farm_name: farmItem.farmName || farmItem.surveyNumber || t("registeredFarm"),
                farmer_id: farmer.id,
                fpo_id: farmer.fpoId,
                village_name: farmItem.village,
                district_name: farmItem.district,
                block_name: farmItem.block,
                area_acres: farmItem.area,
                bbox: farmItem.bbox,
                polygon_geojson: farmItem.polygon?.length
                  ? { type: "Polygon", coordinates: [[...farmItem.polygon.map(([lat, lon]) => [lon, lat]), [farmItem.polygon[0][1], farmItem.polygon[0][0]]]] }
                  : null,
                h3_cell_count: farmItem.h3Count,
                latest_ndvi: farmItem.ndvi,
                latest_ndmi: farmItem.moisture,
                health_status: farmItem.status === "verified" ? "stable" : "unknown",
              }))}
              onFarmClick={(farmItem) => window.location.assign(`/land/${farmItem.farm_id}`)}
              showBoundaries
              height={420}
              userRole={user?.role}
              emptyMessage={t("noLinkedFarms")}
            />
          )}
        </div>
      </div>

      <div className="flex items-center justify-between pt-2">
        <h2 className="flex items-center gap-2 text-[17px] font-extrabold text-[var(--mt-ink)]">
          <MapPin className="h-[18px] w-[18px]" strokeWidth={2.1} />
          {t("yourFarms")}
          <span className="rounded-full bg-[var(--mt-leaf-tint)] px-2.5 py-0.5 text-[12px] font-extrabold text-[var(--mt-leaf-deep)]">
            {farms.length}
          </span>
        </h2>
        <Link
          to="/farm-register"
          className="flex h-11 items-center gap-1.5 rounded-full bg-[var(--mt-leaf)] px-4 text-[13.5px] font-bold text-white"
        >
          <Plus className="h-4 w-4" strokeWidth={2.6} />
          {t("addFarm")}
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
        {dashboardDataLoading
          ? ["a", "b", "c"].map((key) => (
              <div key={key} className="rounded-[var(--mt-radius-md)] bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="flex items-center justify-between"><SkeletonBlock className="h-5 w-32" /><SkeletonBlock className="h-7 w-7 rounded-full" /></div>
                <SkeletonBlock className="mt-4 h-3 w-4/5" /><SkeletonBlock className="mt-2 h-3 w-3/5" />
                <div className="mt-6 grid grid-cols-2 gap-3"><SkeletonBlock className="h-10" /><SkeletonBlock className="h-10" /></div>
                <SkeletonBlock className="mt-4 h-3 w-full" />
              </div>
            ))
          : farms.filter((farm) => !farm.isDeleted).map((farmItem, index) => (
              <motion.div key={farmItem.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.08 }}>
                <FarmCard farm={farmItem} onDelete={(farm) => setFarmAction({ type: "delete", farm })} onRestore={(farm) => setFarmAction({ type: "restore", farm })} />
              </motion.div>
            ))}
      </div>
      {farms.some((farm) => farm.isDeleted) && <section className="space-y-3 pt-4"><h2 className="text-[17px] font-extrabold text-slate-500">Deleted farms</h2><div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">{farms.filter((farm) => farm.isDeleted).map((farm) => <FarmCard key={farm.id} farm={farm} onRestore={(item) => setFarmAction({ type: "restore", farm: item })} />)}</div></section>}
      {!loading && !dashboardDataLoading && !error && farms.length === 0 && (
        <div className="rounded-[var(--mt-radius-md)] border border-dashed border-[var(--mt-line)] bg-white p-6 text-sm font-semibold text-[var(--mt-ink-soft)]">
          {t("noFarmsYet")}
        </div>
      )}
      {farmAction && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><h3 className="text-lg font-extrabold text-slate-900">{farmAction.type === "delete" ? "Delete farm?" : "Restore farm?"}</h3><p className="mt-2 text-sm text-slate-600">Are you sure you want to {farmAction.type} <strong>{farmAction.farm.farmName}</strong>? Your farm data will not be deleted.</p>{farmAction.type === "delete" && <input autoFocus value={farmNameConfirmation} onChange={(e) => setFarmNameConfirmation(e.target.value)} placeholder={`Type ${farmAction.farm.farmName} to confirm`} className="mt-4 w-full rounded-xl border p-3 text-sm" />}<div className="mt-5 flex justify-end gap-2"><button onClick={() => setFarmAction(null)} className="rounded-xl border px-4 py-2 text-sm">No</button><button disabled={actionBusy || (farmAction.type === "delete" && farmNameConfirmation.trim() !== farmAction.farm.farmName)} onClick={confirmFarmAction} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{farmAction.type === "delete" ? "Delete" : "Restore"}</button></div></div></div>}

      <div className="rounded-[var(--mt-radius-md)] border border-[var(--mt-line)] bg-white p-5">
        <span className="mb-4 block text-[13px] font-extrabold text-[var(--mt-ink)]">{t("averageFarmHealth")}</span>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-1.5 font-bold text-[var(--mt-ink-soft)]">
                <Leaf className="h-4 w-4 text-[var(--mt-leaf)]" strokeWidth={2.4} />
                {t("greenCover")}
              </span>
              <span className="font-extrabold text-[var(--mt-leaf-deep)]">{avgNdvi.toFixed(2)}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-[var(--mt-paper-warm)]">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(0, Math.min(100, avgNdvi * 100))}%` }}
                transition={{ duration: 1, delay: 0.3 }}
                className="h-full rounded-full bg-[var(--mt-leaf)]"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="flex items-center gap-1.5 font-bold text-[var(--mt-ink-soft)]">
                <Droplets className="h-4 w-4 text-[var(--mt-sky-text)]" strokeWidth={2.4} />
                {t("soilWater")}
              </span>
              <span className="font-extrabold text-[var(--mt-sky-text)]">{avgMoisture.toFixed(2)}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-[var(--mt-paper-warm)]">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(0, Math.min(100, avgMoisture * 100))}%` }}
                transition={{ duration: 1, delay: 0.5 }}
                className="h-full rounded-full bg-[var(--mt-sky)]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Updates For You is temporarily hidden from the dashboard. */}
    </div>
  );
}

