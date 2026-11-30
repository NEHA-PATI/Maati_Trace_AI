import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useCallback } from "react";
import {
  MapPin,
  User,
  Hexagon,
  FileText,
  Check,
  ChevronRight,
  ChevronLeft,
  Search,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import FarmCard from "@/components/ui-custom/FarmCard";
import { getMyFarmerProfile } from "@/lib/api/farmer";
import { previewH3, registerFarm } from "@/lib/api/farm";
import { getCropProfiles } from "@/lib/api/analytics";
import {
  getBlocks,
  getDistricts,
  getStates,
  normalizeBlocks,
  normalizeDistricts,
  normalizeStates,
  validateLocation,
} from "@/lib/api/location";
import { runLatestAnalysis } from "@/lib/api/hotStream";
import { getStoredUser } from "@/features/auth/session";
import FarmBoundaryStep from "@/features/farm-registration/boundary/FarmBoundaryStep";
import { resolveFarmLocation, resolveLocationInput } from "@/features/farm-registration/boundary/locationGeocoder";
import { calculateBoundarySummary } from "@/features/farm-registration/boundary/boundaryUtils";
import {
  getFarmerImportedOnboardingRecord,
  linkFarmerImportedFarm,
} from "@/lib/api/fpo";
import { useTranslation } from "@/features/i18n";
import { locationDisplayName } from "@/features/i18n/locationTranslations";

const STEPS = [
  { num: "01", labelKey: "locationStep", icon: MapPin },
  { num: "02", labelKey: "farmerStep", icon: User },
  { num: "03", labelKey: "boundaryStep", icon: Hexagon },
  { num: "04", labelKey: "reviewStep", icon: FileText },
  { num: "05", labelKey: "doneStep", icon: Check },
];

const EMPTY_FORM = {
  state_name: "Odisha",
  district_name: "",
  block_code: "",
  block_name: "",
  village_name: "",
  survey_number: "",
  farmer_id: "",
  farmer_name: "",
  farm_name: "",
  crop_code: "",
  crop_variety: "",
  crop_stage: "",
  planting_date: "",
  runNow: true,
};
const FARM_DRAFT_KEY = "maatitrace:farm-registration:draft:v1";
const MotionDiv = motion.div;
function isValidLocationName(value) {
  return Boolean(
    value &&
    String(value).trim() &&
    String(value).trim().toLowerCase() !== "unassigned",
  );
}

export default function FarmRegister() {
  const navigate = useNavigate();
  const { t, locale } = useTranslation();
  const [searchParams] = useSearchParams();
  const stagedRecordId = searchParams.get("staged_record_id");
  const user = getStoredUser();
  const pageRef = useRef(null);

  const [step, setStep] = useState(0);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [states, setStates] = useState([]);
  const [districts, setDistricts] = useState([]);
  const [blocks, setBlocks] = useState([]);
  const [cropProfiles, setCropProfiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [error, setError] = useState("");
  const [pipelineStatus, setPipelineStatus] = useState("");
  const [registeredFarm, setRegisteredFarm] = useState(null);
  const [linkedFarmer, setLinkedFarmer] = useState(null);
  const [farmGeometry, setFarmGeometry] = useState(null);
  const [resolvedMapLocation, setResolvedMapLocation] = useState(null);
  const [locationResolving, setLocationResolving] = useState(false);
  const [locationResolutionError, setLocationResolutionError] = useState("");
  const [boundaryConfirmed, setBoundaryConfirmed] = useState(false);
  const [, setH3Preview] = useState(null);
  const [validationWarning, setValidationWarning] = useState("");
  const [backendErrorDetail, setBackendErrorDetail] = useState("");
  const [locationInput, setLocationInput] = useState("");

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: "auto" }));
  }, []);

  const update = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (
      [
        "state_name",
        "district_name",
        "block_code",
        "block_name",
        "village_name",
      ].includes(field)
    ) {
      setResolvedMapLocation(null);
      setLocationResolutionError("");
    }
  };

  useEffect(() => {
    try {
      const stored = localStorage.getItem(FARM_DRAFT_KEY);
      if (!stored) return;
      const draft = JSON.parse(stored);
      if (draft.formData)
        setFormData((current) => ({ ...current, ...draft.formData }));
      if (draft.farmGeometry) setFarmGeometry(draft.farmGeometry);
      if (draft.resolvedMapLocation)
        setResolvedMapLocation(draft.resolvedMapLocation);
    } catch {
      localStorage.removeItem(FARM_DRAFT_KEY);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        FARM_DRAFT_KEY,
        JSON.stringify({
          formData,
          farmGeometry,
          resolvedMapLocation,
          savedAt: new Date().toISOString(),
        }),
      );
    } catch {
      // Draft recovery is best-effort and must never block registration.
    }
  }, [farmGeometry, formData, resolvedMapLocation]);

  useEffect(() => {
    let cancelled = false;
    async function loadLookups() {
      setPageLoading(true);
      try {
        const [statesPayload, cropPayload] = await Promise.all([
          getStates().catch(() => []),
          getCropProfiles().catch(() => []),
        ]);
        if (cancelled) return;
        setStates(normalizeStates(statesPayload));
        setCropProfiles(
          Array.isArray(cropPayload) ? cropPayload : cropPayload?.items || [],
        );
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    }
    loadLookups();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (states.length && !formData.state_name) {
      update("state_name", "Odisha");
    }
  }, [states, formData.state_name]);

  useEffect(() => {
    let cancelled = false;
    if (!formData.state_name) return;
    getDistricts(formData.state_name)
      .then((payload) => {
        if (cancelled) return;
        setDistricts(normalizeDistricts(payload));
      })
      .catch(() => setDistricts([]));
    return () => {
      cancelled = true;
    };
  }, [formData.state_name]);

  useEffect(() => {
    let cancelled = false;
    if (!formData.state_name || !formData.district_name) return;
    if (!isValidLocationName(formData.district_name)) {
      setBlocks([]);
      return () => {
        cancelled = true;
      };
    }
    getBlocks(formData.state_name, formData.district_name)
      .then((payload) => {
        if (cancelled) return;
        setBlocks(normalizeBlocks(payload));
      })
      .catch(() => setBlocks([]));
    return () => {
      cancelled = true;
    };
  }, [formData.state_name, formData.district_name]);

  useEffect(() => {
    let cancelled = false;
    if (user?.role !== "farmer") return;
    getMyFarmerProfile()
      .then((profile) => {
        if (cancelled) return;
        setLinkedFarmer(profile);
        setFormData((prev) => ({
          ...prev,
          farmer_id: profile.farmer_id,
          farmer_name: profile.full_name || prev.farmer_name,
          district_name: isValidLocationName(profile.district_name)
            ? profile.district_name
            : prev.district_name,
          block_name: isValidLocationName(profile.block_name)
            ? profile.block_name
            : prev.block_name,
          state_name: isValidLocationName(profile.state_name)
            ? profile.state_name
            : prev.state_name,
          village_name: profile.village_name || prev.village_name,
        }));
      })
      .catch(() => {
        if (cancelled) return;
        setLinkedFarmer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.role]);

  useEffect(() => {
    if (user?.role !== "farmer" || !stagedRecordId) return;
    getFarmerImportedOnboardingRecord(stagedRecordId)
      .then((record) => {
        const payload = record.payload || {};
        setFormData((prev) => ({
          ...prev,
          farm_name: payload.farm_name || prev.farm_name,
          state_name: payload.state_name || prev.state_name,
          district_name: payload.district_name || prev.district_name,
          block_name: payload.block_name || prev.block_name,
          village_name: payload.village_name || prev.village_name,
          survey_number: payload.land_record_reference || prev.survey_number,
          crop_code: payload.crop_code || prev.crop_code,
        }));
        setPipelineStatus(
          "Imported farm details loaded. Confirm the boundary before saving.",
        );
      })
      .catch(() =>
        setValidationWarning(
          "The imported record could not be loaded. You can still register the farm manually.",
        ),
      );
  }, [user?.role, stagedRecordId]);

  const selectedBlock = useMemo(
    () =>
      blocks.find(
        (block) => String(block.block_code) === String(formData.block_code),
      ) || null,
    [blocks, formData.block_code],
  );

  const boundarySummary = useMemo(
    () => calculateBoundarySummary(farmGeometry),
    [farmGeometry],
  );

  const canNext = useMemo(() => {
    if (step === 0)
      return Boolean(formData.district_name && formData.block_code);
    if (step === 1) {
      if (!formData.crop_code) return false;
      if (user?.role === "farmer") {
        return Boolean(
          linkedFarmer?.farmer_id &&
          linkedFarmer?.onboarding_status === "completed",
        );
      }
      return Boolean(formData.farmer_id);
    }
    if (step === 2) return boundarySummary.valid && boundaryConfirmed;
    if (step === 3) return true;
    return true;
  }, [
    formData,
    step,
    boundarySummary.valid,
    boundaryConfirmed,
    user?.role,
    linkedFarmer,
  ]);

  const successFarmCard = useMemo(() => {
    if (!registeredFarm) return null;
    return {
      id: registeredFarm.farm_id,
      surveyNumber:
        registeredFarm.survey_number || formData.survey_number || "Pending",
      village: formData.village_name || "Registered village",
      block: formData.block_name || "Block",
      district: formData.district_name || "District",
      area: Number(registeredFarm.area_acres || 2.4),
      crop: "Registered parcel",
      lastSatelliteDate: "Analysis queued",
      ndvi: 0.62,
      moisture: 0.44,
      status: "verified",
      h3Count: registeredFarm.h3_cell_count || boundarySummary.pointCount || 0,
    };
  }, [registeredFarm, formData, boundarySummary.pointCount]);

  async function handleResolveSelectedLocation() {
    setLocationResolving(true);
    setLocationResolutionError("");
    try {
      const result = await resolveFarmLocation({
        state_name: formData.state_name,
        district_name: formData.district_name,
        block_name: selectedBlock?.block_name || formData.block_name,
        village_name: formData.village_name,
      });
      setResolvedMapLocation(result);
      return result;
    } catch (error) {
      setLocationResolutionError(
        error.message || "The selected location could not be found.",
      );
      return null;
    } finally {
      setLocationResolving(false);
    }
  }

  async function handleResolveLocationInput() {
    setLocationResolving(true);
    setLocationResolutionError("");
    try {
      const result = await resolveLocationInput(locationInput);
      setResolvedMapLocation({ ...result, capturedAt: new Date().toISOString() });
      setLocationInput("");
    } catch (error) {
      setLocationResolutionError(error.message || "Location could not be found.");
    } finally {
      setLocationResolving(false);
    }
  }

  async function handleNextStep() {
    if (step === 0) {
      const resolved = await handleResolveSelectedLocation();
      if (!resolved) {
        setError(
          "We could not find the exact village. Continue and use your current location?",
        );
      }
    }
    setStep((current) => Math.min(current + 1, 4));
  }

  const handleBoundaryGeometryChange = useCallback((geometry) => {
    setFarmGeometry(geometry);
    setBoundaryConfirmed(false);
    setH3Preview(null);
    setValidationWarning("");
  }, []);

  async function handleRegister() {
    let keepPipelineOpen = false;
    setLoading(true);
    setError("");
    setBackendErrorDetail("");
    setValidationWarning("");
    setPipelineStatus("Validating location...");
    try {
      if (!boundarySummary.valid || !farmGeometry || !boundaryConfirmed) {
        throw new Error(
          "Complete and confirm the farm boundary before registration.",
        );
      }
      setPipelineStatus("Validating farm location...");
      const validated = await validateLocation({
        state_name: formData.state_name,
        district_name: formData.district_name,
        block_name: selectedBlock?.block_name || formData.block_name,
        block_code: Number(formData.block_code),
      });

      let farmerId = formData.farmer_id || linkedFarmer?.farmer_id;
      if (!farmerId) {
        if (user?.role === "farmer") {
          throw new Error("Complete your farmer profile first");
        }
        throw new Error(
          "Select an existing farmer profile before registering a farm.",
        );
      }

      if (
        user?.role === "farmer" &&
        linkedFarmer?.onboarding_status !== "completed"
      ) {
        throw new Error(
          "Complete your farmer profile before registering a farm.",
        );
      }

      setPipelineStatus("Checking farm details...");
      try {
        const preview = await previewH3({
          polygon: farmGeometry,
          include_cells: false,
          resolution: 12,
          max_cells: 20000,
        });
        setH3Preview(preview);
      } catch (previewErr) {
        setValidationWarning(
          previewErr?.message ||
            "Farm detail check pending, continuing with farm registration.",
        );
      }

      const registerPayload = {
        farmer_id: farmerId,
        farm_name:
          formData.farm_name || `${formData.farmer_name || "Farm"} parcel`,
        survey_number: formData.survey_number || null,
        crop_code: formData.crop_code,
        crop_variety: formData.crop_variety || null,
        crop_stage: formData.crop_stage || null,
        planting_date: formData.planting_date || null,
        state_name: validated.state_name,
        district_name: validated.district_name,
        block_name: validated.block_name,
        block_code: validated.block_code,
        village_name: formData.village_name || null,
        polygon: farmGeometry,
        h3_resolution: 12,
        location_latitude: resolvedMapLocation?.latitude ?? null,
        location_longitude: resolvedMapLocation?.longitude ?? null,
        location_accuracy_m: resolvedMapLocation?.accuracy ?? null,
        location_source: resolvedMapLocation?.source || "mapped",
        location_captured_at: resolvedMapLocation?.capturedAt || null,
      };

      setPipelineStatus("Saving farm record and polygon...");
      const farmPayload = await registerFarm(registerPayload);
      setRegisteredFarm(farmPayload);
      if (stagedRecordId) {
        try {
          await linkFarmerImportedFarm(stagedRecordId, farmPayload.farm_id);
        } catch (linkError) {
          setValidationWarning(
            linkError?.message ||
              "Farm registered, but the imported onboarding record still needs linking.",
          );
        }
      }

      // Registration is complete once the farm row exists and the canonical
      // analysis job has been queued.  Analysis continues on Land Intelligence
      // so a slow/unavailable provider cannot make registration appear stuck.
      setPipelineStatus("Preparing farm intelligence...");
      const endDate = new Date();
      const startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 365);
      await runLatestAnalysis(farmPayload.farm_id, {
        analysis_mode: "bootstrap",
        start_date: startDate.toISOString().slice(0, 10),
        end_date: endDate.toISOString().slice(0, 10),
        max_cloud_cover: 40,
        provider: "planetary_computer",
        collection_id: "sentinel-2-l2a",
      });
      setPipelineStatus("Farm registered. Opening Land Intelligence...");
      localStorage.removeItem(FARM_DRAFT_KEY);
      navigate(`/land/${farmPayload.farm_id}`, {
        replace: true,
        state: { pipelineMode: "bootstrap" },
      });
    } catch (err) {
      setBackendErrorDetail(
        JSON.stringify(
          {
            status: err?.response?.status || null,
            data: err?.response?.data || null,
            detail: err?.response?.data?.detail || null,
          },
          null,
          2,
        ),
      );
      const detail = err?.response?.data?.detail;
      const backendMessage =
        typeof detail === "string"
          ? detail
          : detail?.message || err?.response?.data?.message || err?.message;
      setError(backendMessage || "Unable to register farm.");
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "rounded-xl border-gray-200 bg-white text-sm transition-all focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/30";
  const labelClass =
    "text-[10px] font-bold uppercase tracking-widest text-gray-400";

  return (
    <div
      ref={pageRef}
      className="flex min-h-screen bg-gradient-to-br from-gray-50 to-gray-100"
      style={{ fontFamily: "'Poppins', sans-serif" }}
    >
      <div
        className={`mx-auto flex w-full flex-1 flex-col justify-start px-6 py-10 lg:px-12 ${step === 2 ? "max-w-[1600px]" : "max-w-2xl"}`}
      >
        <MotionDiv
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-emerald-500">
            {t("farmRegistration")}
          </span>
          <h1 className="mt-1 text-3xl font-black text-gray-900">
            {t("registerFarmTitle")}
          </h1>
          <p className="mt-1 text-sm text-gray-400">
            {t("satellitePipeline")}
          </p>
        </MotionDiv>

        <div className="mb-8 flex gap-2 overflow-x-auto pb-1">
          {STEPS.map((item, index) => {
            const Icon = item.icon;
            const isActive = index === step;
            const isDone = index < step;
            return (
              <button
                key={item.num}
                onClick={() => index <= step && setStep(index)}
                className={`whitespace-nowrap rounded-2xl px-3 py-2 text-xs font-semibold transition-all ${
                  isActive
                    ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"
                    : isDone
                      ? "border border-emerald-200 bg-emerald-50 text-emerald-600"
                      : "border border-gray-200 bg-white text-gray-400"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  {isDone ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Icon className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">{t(item.labelKey)}</span>
                </span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-600">
            {error}
          </div>
        )}
        {locationResolutionError && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-700">
            <span>
              {locationResolutionError} {t("continueCurrentLocation")}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError("");
                setStep(1);
              }}
              className="h-9 rounded-xl border-amber-300 text-amber-800"
            >
              {t("continueManually")}
            </Button>
          </div>
        )}
        {validationWarning && (
          <div className="mb-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-700">
            {validationWarning}
          </div>
        )}
        {pipelineStatus && (
          <div className="mb-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-700">
            {pipelineStatus}
          </div>
        )}
        {pageLoading ? (
          <div
            className="space-y-5 rounded-3xl border border-gray-100 bg-white p-6 shadow-sm"
            aria-live="polite"
            aria-busy="true"
          >
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 animate-pulse rounded-2xl bg-emerald-100" />
              <div className="h-5 w-40 animate-pulse rounded-lg bg-gray-200" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="space-y-1.5">
                  <div className="h-3 w-16 animate-pulse rounded bg-gray-200" />
                  <div className="h-11 w-full animate-pulse rounded-xl border border-gray-100 bg-gray-50" />
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-500">
              Loading registration lookup data...
            </p>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <MotionDiv
              key={step}
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              {step === 0 && (
                <div className="space-y-5 rounded-3xl border border-gray-100 bg-white p-6 shadow-sm">
                  <div className="mb-1 flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 shadow-md">
                      <MapPin
                        className="h-4 w-4 text-white"
                        strokeWidth={2.5}
                      />
                    </div>
                    <span className="font-bold text-gray-800">
                      {t("locationSelection")}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className={labelClass}>{t("state")}</Label>
                      <Select
                        value={formData.state_name}
                        onValueChange={(value) => update("state_name", value)}
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue placeholder={t("selectState")} />
                        </SelectTrigger>
                        <SelectContent
                          side="bottom"
                          sideOffset={6}
                          collisionPadding={12}
                          className="max-h-[min(60vh,22rem)]"
                        >
                          {(states.length
                            ? states
                            : [{ state_name: "Odisha" }]
                          ).map((state) => (
                            <SelectItem
                              key={state.state_name}
                              value={state.state_name}
                            >
                              {state.state_name === "Odisha" && locale === "or-IN" ? "ଓଡ଼ିଶା" : state.state_name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className={labelClass}>{t("district")}</Label>
                      <Select
                        value={formData.district_name}
                        onValueChange={(value) =>
                          update("district_name", value)
                        }
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue placeholder={t("selectDistrict")} />
                        </SelectTrigger>
                        <SelectContent
                          side="bottom"
                          sideOffset={6}
                          collisionPadding={12}
                          avoidCollisions={false}
                          className="w-[min(320px,calc(100vw-1.5rem))] max-h-[calc(var(--radix-select-content-available-height)-12px)]"
                        >
                          {districts.map((district) => (
                            <SelectItem
                              key={`${district.district_code}-${district.district_name}`}
                              value={district.district_name}
                            >
                              {locationDisplayName(district.district_name, locale)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className={labelClass}>{t("block")}</Label>
                      <Select
                        value={String(formData.block_code || "")}
                        onValueChange={(value) => {
                          const selected = blocks.find(
                            (block) =>
                              String(block.block_code) === String(value),
                          );
                          update("block_code", selected?.block_code ?? value);
                          update("block_name", selected?.block_name ?? "");
                        }}
                      >
                        <SelectTrigger className={inputClass}>
                          <SelectValue placeholder={t("selectBlock")}>
                            {formData.block_name
                              ? `${locationDisplayName(formData.block_name, locale)} (${formData.block_code})`
                              : t("selectBlock")}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent
                          side="bottom"
                          sideOffset={6}
                          collisionPadding={12}
                          avoidCollisions={false}
                          className="w-[min(320px,calc(100vw-1.5rem))] max-h-[calc(var(--radix-select-content-available-height)-12px)]"
                        >
                          {blocks.map((block) => (
                            <SelectItem
                              key={block.block_code}
                              value={String(block.block_code)}
                            >
                              {locationDisplayName(block.block_name, locale)} ({block.block_code})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className={labelClass}>{t("village")}</Label>
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                        <Input
                          placeholder={t("villageName")}
                          value={formData.village_name}
                          onChange={(e) =>
                            update("village_name", e.target.value)
                          }
                          className={`${inputClass} pl-9`}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
                    <div className="flex w-full flex-col gap-2 sm:flex-row">
                      <Input placeholder="Paste Google Maps link, coordinates, or place name" value={locationInput} onChange={(e) => setLocationInput(e.target.value)} className={`${inputClass} flex-1`} />
                      <Button type="button" variant="outline" onClick={handleResolveLocationInput} disabled={locationResolving || !locationInput.trim()} className="h-10 rounded-xl border-blue-200 text-sm font-semibold text-blue-700">
                        {locationResolving ? "Locating..." : "Use location"}
                      </Button>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleResolveSelectedLocation}
                      disabled={locationResolving}
                      className="h-10 rounded-xl border-emerald-200 text-sm font-semibold text-emerald-700"
                    >
                      {locationResolving
                        ? t("findingLocation")
                        : t("findVillageOnMap")}
                    </Button>
                    {resolvedMapLocation ? (
                      <span className="text-sm font-semibold text-emerald-700">
                        {t("locationFoundVillage")} ({resolvedMapLocation.precision})
                      </span>
                    ) : null}
                  </div>
                </div>
              )}

              {step === 1 && (
                <div className="space-y-5 rounded-3xl border border-gray-100 bg-white p-6 shadow-sm">
                  <div className="mb-1 flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-400 to-indigo-500 shadow-md">
                      <User className="h-4 w-4 text-white" strokeWidth={2.5} />
                    </div>
                    <span className="font-bold text-gray-800">
                      {t("farmerLinkage")}
                    </span>
                  </div>
                  {user?.role === "farmer" && !linkedFarmer ? (
                    <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-700">
                      {t("completeFarmerProfile")}
                      <div className="mt-3">
                        <Link to="/farmer/me" className="inline-flex">
                          <Button
                            size="sm"
                            className="h-9 rounded-xl bg-amber-500 text-white hover:bg-amber-600"
                          >
                            {t("goToFarmerProfile")}
                          </Button>
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className={labelClass}>{t("farmerName")}</Label>
                        <Input
                          placeholder={t("enterFullName")}
                          value={formData.farmer_name}
                          onChange={(e) =>
                            update("farmer_name", e.target.value)
                          }
                          className={inputClass}
                          disabled={user?.role === "farmer"}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className={labelClass}>{t("farmerId")}</Label>
                        <Input
                          placeholder={t("pasteFarmerId")}
                          value={formData.farmer_id}
                          onChange={(e) => update("farmer_id", e.target.value)}
                          className={inputClass}
                          disabled={user?.role === "farmer"}
                        />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className={labelClass}>{t("farmName")}</Label>
                        <Input
                          placeholder={t("farmName")}
                          value={formData.farm_name}
                          onChange={(e) => update("farm_name", e.target.value)}
                          className={inputClass}
                        />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className={labelClass}>
                          {t("cropGrown")}{" "}
                          <span className="text-rose-500">*</span>
                        </Label>
                        <Select
                          value={formData.crop_code}
                          onValueChange={(value) => update("crop_code", value)}
                        >
                          <SelectTrigger className={inputClass}>
                            <SelectValue
                              placeholder={
                                cropProfiles.length
                                  ? "Select configured crop"
                                  : "No active crop profiles"
                              }
                            />
                          </SelectTrigger>
                          <SelectContent
                            side="bottom"
                            sideOffset={6}
                            collisionPadding={12}
                            avoidCollisions={false}
                            className="w-[min(320px,calc(100vw-1.5rem))] max-h-[calc(var(--radix-select-content-available-height)-12px)]"
                          >
                            {cropProfiles.map((crop) => (
                              <SelectItem
                                key={`${crop.crop_code}-${crop.profile_version}`}
                                value={crop.crop_code}
                              >
                                {crop.crop_name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-[10px] leading-4 text-slate-500">
                          {t("cropProfileDescription")}
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <Label className={labelClass}>
                          {t("variety")} {" "}
                          <span className="text-slate-400">{t("optional")}</span>
                        </Label>
                        <Input
                          placeholder={t("localCultivar")}
                          value={formData.crop_variety}
                          onChange={(e) =>
                            update("crop_variety", e.target.value)
                          }
                          className={inputClass}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className={labelClass}>
                          {t("growthStageLabel")} {" "}
                          <span className="text-slate-400">{t("optional")}</span>
                        </Label>
                        <Input
                          placeholder={t("growthStage")}
                          value={formData.crop_stage}
                          onChange={(e) => update("crop_stage", e.target.value)}
                          className={inputClass}
                        />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label className={labelClass}>
                          {t("plantingDate")} {" "}
                          <span className="text-slate-400">{t("optional")}</span>
                        </Label>
                        <Input
                          type="date"
                          value={formData.planting_date}
                          onChange={(e) =>
                            update("planting_date", e.target.value)
                          }
                          className={inputClass}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5 rounded-3xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
                  <div className="mb-1 flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 shadow-md">
                      <Hexagon
                        className="h-4 w-4 text-white"
                        strokeWidth={2.5}
                      />
                    </div>
                    <span className="font-bold text-gray-800">
                      {t("drawBoundary")}
                    </span>
                  </div>
                  {resolvedMapLocation?.precision &&
                  resolvedMapLocation.precision !== "village" ? (
                    <p className="rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">
                      We found the {resolvedMapLocation.precision} location.
                      Zoom in or use your current location to find the farm.
                    </p>
                  ) : null}
                  <FarmBoundaryStep
                    geometry={farmGeometry}
                    onGeometryChange={handleBoundaryGeometryChange}
                    resolvedLocation={resolvedMapLocation}
                    onLocationChange={(location) => setResolvedMapLocation(location)}
                    locationLabel={[
                      formData.village_name,
                      formData.block_name,
                      formData.district_name,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    onChangeLocation={() => setStep(0)}
                    onConfirm={() => {
                      if (!boundarySummary.valid) {
                        setError(boundarySummary.message);
                        return;
                      }
                      setBoundaryConfirmed(true);
                      setStep(3);
                    }}
                  />
                  {backendErrorDetail ? (
                    <pre className="whitespace-pre-wrap rounded-2xl border border-rose-100 bg-rose-50 p-3 text-[11px] text-rose-600">
                      {backendErrorDetail}
                    </pre>
                  ) : null}
                </div>
              )}

              {step === 3 && (
                <div className="space-y-5 rounded-3xl border border-gray-100 bg-white p-6 shadow-sm">
                  <div className="mb-1 flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 shadow-md">
                      <FileText
                        className="h-4 w-4 text-white"
                        strokeWidth={2.5}
                      />
                    </div>
                    <span className="font-bold text-gray-800">
                      {t("reviewConfirm")}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { labelKey: "state", value: formData.state_name },
                      {
                        labelKey: "district",
                        value: formData.district_name || "-",
                      },
                      { labelKey: "block", value: formData.block_name || "-" },
                      {
                        labelKey: "farmerStep",
                        value:
                          formData.farmer_name ||
                          linkedFarmer?.full_name ||
                          "-",
                      },
                      {
                        labelKey: "farmerId",
                        value:
                          formData.farmer_id ||
                          linkedFarmer?.farmer_id ||
                          "New",
                      },
                      {
                        labelKey: "surveyNo",
                        value: formData.survey_number || "-",
                      },
                      { labelKey: "village", value: formData.village_name || "-" },
                      {
                        labelKey: "boundaryStep",
                        value: boundarySummary.valid
                          ? `${boundarySummary.acres.toFixed(2)} acre · ${boundarySummary.pointCount} corners`
                          : "Pending",
                      },
                    ].map((item) => (
                      <div
                        key={item.labelKey}
                        className="rounded-2xl border border-gray-100 bg-gray-50 p-3"
                      >
                        <span className="mb-1 block text-[9px] font-bold uppercase tracking-widest text-gray-400">
                          {t(item.labelKey)}
                        </span>
                        <span className="text-sm font-bold text-gray-800">
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
                    Complete analysis is automatically included with every new
                    farm registration. The results will open after processing
                    finishes.
                  </div>
                  <Button
                    onClick={handleRegister}
                    disabled={loading}
                    className="h-12 w-full rounded-2xl bg-emerald-500 text-sm font-bold text-white shadow-lg shadow-emerald-500/30 transition-all hover:-translate-y-0.5 hover:bg-emerald-600"
                  >
                    <Check className="mr-2 h-4 w-4" />
                    {loading ? "Registering..." : "Confirm & Register Farm"}
                  </Button>
                </div>
              )}

              {step === 4 && registeredFarm && (
                <MotionDiv
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5 }}
                  className="space-y-5 rounded-3xl border border-gray-100 bg-white p-8 text-center shadow-sm"
                >
                  <MotionDiv
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{
                      delay: 0.2,
                      type: "spring",
                      stiffness: 200,
                      damping: 15,
                    }}
                    className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 shadow-xl shadow-emerald-500/30"
                  >
                    <Check className="h-10 w-10 text-white" strokeWidth={3} />
                  </MotionDiv>
                  <div>
                    <h2 className="text-2xl font-black text-gray-900">
                      {t("farmRegistered")}
                    </h2>
                    <p className="mt-1 text-sm text-gray-400">
                      {t("landRegistered")}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-left">
                    {[
                      { labelKey: "farmId", value: registeredFarm.farm_id },
                      { labelKey: "status", value: t("analysisCompleted") },
                      {
                        labelKey: "surveyNumber",
                        value: registeredFarm.survey_number || t("pending"),
                      },
                    ].map((item) => (
                      <div
                        key={item.labelKey}
                        className="rounded-2xl border border-emerald-100 bg-emerald-50 p-3"
                      >
                        <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-widest text-emerald-400">
                          {t(item.labelKey)}
                        </span>
                        <span className="text-sm font-bold text-gray-800">
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mx-auto max-w-md">
                    {successFarmCard && <FarmCard farm={successFarmCard} />}
                  </div>
                  <div className="flex gap-3">
                    <Button
                      onClick={() =>
                        navigate(`/land/${registeredFarm.farm_id}`)
                      }
                      className="h-11 flex-1 rounded-2xl bg-emerald-500 text-sm font-semibold text-white shadow-lg shadow-emerald-500/30 hover:bg-emerald-600"
                    >
                      {t("viewIntelligence")}
                      <ChevronRight className="ml-1 h-4 w-4" />
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setStep(0);
                        setRegisteredFarm(null);
                        setError("");
                        setPipelineStatus("");
                        setValidationWarning("");
                        setFarmGeometry(null);
                        setBoundaryConfirmed(false);
                        setResolvedMapLocation(null);
                        setH3Preview(null);
                        setFormData(EMPTY_FORM);
                        localStorage.removeItem(FARM_DRAFT_KEY);
                      }}
                      className="h-11 flex-1 rounded-2xl border-gray-200 text-sm font-semibold"
                    >
                      {t("registerAnother")}
                    </Button>
                  </div>
                </MotionDiv>
              )}
            </MotionDiv>
          </AnimatePresence>
        )}

        {step < 4 && (
          <MotionDiv
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="mt-6 flex items-center justify-between"
          >
            <Button
              variant="ghost"
              onClick={() => setStep((current) => Math.max(0, current - 1))}
              disabled={step === 0 || loading}
              className="h-10 rounded-2xl px-5 text-sm font-semibold text-gray-500 hover:text-gray-800"
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              {t("back")}
            </Button>
            {step < 3 && (
              <Button
                onClick={handleNextStep}
                disabled={!canNext || loading || locationResolving}
                className="h-10 rounded-2xl bg-emerald-500 px-6 text-sm font-semibold text-white shadow-md shadow-emerald-500/20 transition-all hover:-translate-y-0.5 hover:bg-emerald-600 disabled:opacity-40"
              >
                {t("continue")}
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            )}
          </MotionDiv>
        )}
      </div>
    </div>
  );
}
