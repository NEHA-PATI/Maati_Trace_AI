import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  FileUp,
  FlaskConical,
  Leaf,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import LandGridMap from "@/components/ui-custom/LandGridMap";
import SoilPitDepthProfile from "@/components/soil/SoilPitDepthProfile";
import { getFarm } from "@/lib/api/farm";
import {
  getSoilAnalysis,
  getSoilAnalysisGrid,
  materializeSoilAnalysis,
  uploadSoilReport,
} from "@/lib/api/analytics";
import {
  getLatestAnalysisStatus,
  runLatestAnalysis,
} from "@/lib/api/hotStream";

const LABELS = {
  phh2o: "pH",
  soc: "Organic carbon",
  nitrogen: "Nitrogen",
  cec: "CEC",
  clay: "Clay",
  sand: "Sand",
  silt: "Silt",
  bdod: "Bulk density",
};
const SERIES = [
  { key: "nitrogen", label: "Nitrogen", color: "#d97706" },
  { key: "soc", label: "Organic carbon", color: "#15803d" },
  { key: "cec", label: "CEC", color: "#2563eb" },
  { key: "phh2o", label: "pH", color: "#7c3aed" },
];

function Metric({ item }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
        {LABELS[item.key] || item.key}
      </p>
      <p className="mt-2 text-2xl font-black text-stone-900">
        {item.value ?? "—"}
      </p>
      <p className="text-xs text-stone-500">{item.unit || "mapped value"}</p>
    </div>
  );
}

function HistoricalChart({ rows }) {
  const points = useMemo(() => (rows || []).slice(-12), [rows]);
  const normalize = (key, value) => {
    const values = points
      .map((row) => Number(row[key]))
      .filter(Number.isFinite);
    if (!Number.isFinite(value) || !values.length) return null;
    const min = Math.min(...values);
    const max = Math.max(...values);
    return max === min ? 52 : 88 - ((value - min) / (max - min)) * 68;
  };
  return (
    <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[.16em] text-emerald-700">
            Historical soil profile
          </p>
          <h2 className="mt-1 text-xl font-black">
            Nutrient movement over one year
          </h2>
        </div>
        <span className="text-xs text-stone-500">{points.length} months</span>
      </div>
      <div className="mt-4 rounded-2xl bg-stone-50 p-3">
        <svg
          viewBox="0 0 640 270"
          className="h-[280px] w-full"
          role="img"
          aria-label="Monthly soil nutrient and nutrient stress history"
        >
          <text x="8" y="24" className="fill-stone-500 text-[11px]">
            100
          </text>
          <text x="15" y="145" className="fill-stone-500 text-[11px]">
            50
          </text>
          <text x="20" y="265" className="fill-stone-500 text-[11px]">
            0
          </text>
          {[0, 50, 100].map((y) => (
            <line
              key={y}
              x1="42"
              x2="625"
              y1={y === 0 ? 20 : y === 50 ? 142 : 264}
              y2={y === 0 ? 20 : y === 50 ? 142 : 264}
              stroke="#e7e5e4"
            />
          ))}
          <text x="46" y="14" className="fill-stone-500 text-[10px]">
            Normalized nutrient index / risk score
          </text>
          {SERIES.map((series) => {
            const line = points
              .map((row, index) => {
                const y = normalize(series.key, Number(row[series.key]));
                return y == null
                  ? null
                  : `${48 + index * (570 / Math.max(1, points.length - 1))},${y * 2.44}`;
              })
              .filter(Boolean)
              .join(" ");
            return (
              <polyline
                key={series.key}
                points={line}
                fill="none"
                stroke={series.color}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="transition-all duration-700"
              />
            );
          })}
          {points.map((row, index) => (
            <text
              key={row.month}
              x={48 + index * (570 / Math.max(1, points.length - 1))}
              y="268"
              textAnchor="middle"
              className="fill-stone-500 text-[9px]"
            >
              {String(row.month).slice(5, 7)}
            </text>
          ))}
        </svg>
        <div className="mt-1 flex flex-wrap gap-3 text-xs font-semibold text-stone-600">
          {SERIES.map((series) => (
            <span key={series.key} className="flex items-center gap-1">
              <i
                className="h-2 w-2 rounded-full"
                style={{ background: series.color }}
              />
              {series.label}
            </span>
          ))}
        </div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-stone-500">
        SoilGrids metrics remain stable between samples. Lines are plotted only
        from actual dated soil observations; months without a sample remain
        gaps.
      </p>
    </section>
  );
}

function EnvironmentChart({ rows }) {
  const points = (rows || []).slice(-12);
  const maxRain = Math.max(
    1,
    ...points.map((row) => Number(row.rainfall_mm || 0)),
  );
  const temps = points
    .map((row) => Number(row.temperature_mean_c))
    .filter(Number.isFinite);
  const minTemp = temps.length ? Math.min(...temps) : 0;
  const maxTemp = temps.length ? Math.max(...temps) : 1;
  return (
    <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[.16em] text-sky-700">
            Environmental context
          </p>
          <h2 className="mt-1 text-xl font-black">Rainfall and temperature</h2>
        </div>
        <span className="text-xs text-stone-500">Monthly overlay</span>
      </div>
      <div className="mt-4 rounded-2xl bg-sky-50/60 p-3">
        <svg
          viewBox="0 0 640 270"
          className="h-[280px] w-full"
          role="img"
          aria-label="Monthly rainfall bars and temperature line"
        >
          <text x="8" y="24" className="fill-sky-700 text-[11px]">
            {Math.round(maxRain)} mm
          </text>
          <text x="8" y="264" className="fill-sky-700 text-[11px]">
            0 mm
          </text>
          <line x1="42" x2="625" y1="264" y2="264" stroke="#bae6fd" />
          {points.map((row, index) => {
            const x = 48 + index * (570 / Math.max(1, points.length - 1));
            const height = (Number(row.rainfall_mm || 0) / maxRain) * 220;
            return (
              <rect
                key={row.month}
                x={x - 12}
                y={264 - height}
                width="24"
                height={height}
                rx="6"
                fill="#38bdf8"
                opacity=".65"
                className="transition-all duration-700"
              />
            );
          })}
          {temps.length > 0 && (
            <polyline
              points={points
                .map((row, index) => {
                  const value = Number(row.temperature_mean_c);
                  if (!Number.isFinite(value)) return null;
                  const x = 48 + index * (570 / Math.max(1, points.length - 1));
                  const y =
                    236 - ((value - minTemp) / (maxTemp - minTemp || 1)) * 160;
                  return `${x},${y}`;
                })
                .filter(Boolean)
                .join(" ")}
              fill="none"
              stroke="#f97316"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {points.map((row, index) => (
            <text
              key={row.month}
              x={48 + index * (570 / Math.max(1, points.length - 1))}
              y="268"
              textAnchor="middle"
              className="fill-sky-700 text-[9px]"
            >
              {String(row.month).slice(5, 7)}
            </text>
          ))}
        </svg>
        <div className="mt-1 flex gap-4 text-xs font-semibold text-stone-600">
          <span>
            <i className="mr-1 inline-block h-2 w-2 rounded-full bg-sky-400" />
            Rainfall
          </span>
          <span>
            <i className="mr-1 inline-block h-2 w-2 rounded-full bg-orange-500" />
            Temperature
          </span>
        </div>
      </div>
    </section>
  );
}

function DepthProfile({ rows }) {
  const groups = useMemo(() => {
    const map = {};
    (rows || []).forEach((row) => {
      map[row.property_key] ||= [];
      map[row.property_key].push(row);
    });
    return Object.entries(map);
  }, [rows]);
  return (
    <section className="mt-5 rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-black uppercase tracking-[.16em] text-amber-700">
        Soil depth analysis
      </p>
      <h2 className="mt-1 text-xl font-black">
        How the profile changes below the surface
      </h2>
      <p className="mt-1 text-sm text-stone-500">
        Latest mapped depth layers, overridden by the latest lab report where
        the same depth is available.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {groups.map(([key, values]) => (
          <div key={key} className="rounded-2xl bg-stone-50 p-4">
            <p className="font-black">{LABELS[key] || key}</p>
            <div className="mt-3 space-y-2">
              {values.map((row) => (
                <div
                  key={`${key}-${row.depth_top_cm}-${row.depth_bottom_cm}`}
                  className="flex items-center justify-between text-xs"
                >
                  <span className="text-stone-500">
                    {row.depth_top_cm}–{row.depth_bottom_cm} cm
                  </span>
                  <strong>
                    {Number(row.value).toFixed(2)} {row.unit || ""}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      {!groups.length && (
        <p className="mt-4 rounded-2xl bg-stone-50 p-4 text-sm text-stone-600">
          Depth layers will appear after the first mapped soil acquisition.
        </p>
      )}
    </section>
  );
}
function AcquisitionWorkflow({ status }) {
  const steps = [
    "Reuse existing land boundary",
    "Acquire historical source data",
    "Calculate nutrient risk",
    "Prepare recommendations",
  ];
  return (
    <div className="mt-5 rounded-3xl border border-emerald-200 bg-emerald-50 p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-wider text-emerald-800">
            Historical analysis workflow
          </p>
          <h2 className="mt-1 text-xl font-black">
            Building a deeper soil view
          </h2>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-emerald-800">
          {status}
        </span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        {steps.map((step, index) => (
          <div
            key={step}
            className="rounded-2xl bg-white/80 p-3 text-sm font-bold text-stone-700"
          >
            <span className="mr-2 inline-grid h-6 w-6 place-items-center rounded-full bg-emerald-700 text-xs text-white">
              {index + 1}
            </span>
            {step}
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-emerald-900">
        The existing cached land-analysis pipeline is reused. No duplicate
        boundary or display-grid processing is created.
      </p>
    </div>
  );
}

export default function SoilAnalysisPage() {
  const { farmId } = useParams();
  const [farm, setFarm] = useState(null);
  const [cells, setCells] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [workflow, setWorkflow] = useState("idle");
  const load = async (startAcquisition = true) => {
    setLoading(true);
    try {
      const [farmData, result] = await Promise.all([
        getFarm(farmId),
        getSoilAnalysis(farmId),
      ]);
      const grid = result?.soil_grid?.length
        ? result.soil_grid
        : await getSoilAnalysisGrid(farmId);
      const observedMonths = (result?.historical || []).filter(
        (row) =>
          Number(row.observation_days || 0) > 0 ||
          Number(row.rainfall_mm || 0) > 0 ||
          row.temperature_mean_c != null,
      ).length;
      setFarm(farmData);
      setAnalysis(result);
      setCells(grid || []);
      if (
        startAcquisition &&
        (!grid?.length ||
          !result?.data_quality?.soilgrids_rows ||
          observedMonths < 3)
      ) {
        setWorkflow("queued");
        await runLatestAnalysis(farmId, {
          analysis_mode: "incremental_latest",
          max_items_per_dataset: 365,
          sentinel2_history_min_dates: 6,
          sentinel2_history_max_scenes: 20,
        });
        setMessage(
          "The existing land-analysis pipeline is acquiring the one-year historical sources. This page will update when it completes.",
        );
      }
    } catch (error) {
      setMessage(error?.message || "Unable to load soil analysis");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, [farmId]);
  useEffect(() => {
    if (workflow !== "queued") return undefined;
    const timer = window.setInterval(async () => {
      try {
        const status = await getLatestAnalysisStatus(farmId);
        if (
          [
            "completed",
            "succeeded",
            "completed_with_warnings",
            "failed",
          ].includes(status?.status)
        ) {
          window.clearInterval(timer);
          setWorkflow(status.status);
          if (status.status !== "failed") load(false);
        }
      } catch {
        /* status is eventually consistent */
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [farmId, workflow]);
  const onReport = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      let values = [];
      if (file.name.endsWith(".json"))
        values = JSON.parse(text).values || JSON.parse(text);
      else if (file.name.endsWith(".csv"))
        values = text
          .split(/\r?\n/)
          .slice(1)
          .filter(Boolean)
          .map((line) => {
            const [property_key, value, unit, depth_top_cm, depth_bottom_cm] =
              line.split(",");
            return {
              property_key,
              value: Number(value),
              unit,
              depth_top_cm: Number(depth_top_cm) || null,
              depth_bottom_cm: Number(depth_bottom_cm) || null,
            };
          });
      const result = await uploadSoilReport(farmId, {
        filename: file.name,
        mime_type: file.type,
        values,
      });
      setAnalysis(result.analysis);
      setMessage(
        result.status === "PARSED"
          ? "Report values merged into the analysis."
          : "Report received. Structured CSV/JSON values are required for immediate calculation.",
      );
    } catch (error) {
      setMessage(error?.message || "Report could not be read");
    }
    event.target.value = "";
  };
  if (loading)
    return (
      <div className="grid min-h-screen place-items-center bg-[#f7f5ef] text-stone-600">
        Loading soil analysis…
      </div>
    );
  const metrics = analysis?.metrics || [];
  return (
    <main className="min-h-screen bg-[#f7f5ef] px-4 py-8 text-stone-900 sm:px-8">
      <div className="mx-auto max-w-7xl">
        <Link
          to={`/land/${farmId}`}
          className="inline-flex items-center gap-2 text-sm font-bold text-emerald-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to land intelligence
        </Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[.2em] text-emerald-700">
              Soil analysis
            </p>
            <h1 className="mt-2 text-4xl font-black tracking-tight">
              {farm?.farm_name || "Your land"}
            </h1>
            <p className="mt-2 max-w-2xl text-stone-600">
              Historical land and soil analysis with current conditions,
              nutrient stress mapping and progressively personalized
              recommendations.
            </p>
          </div>
          <div className="flex gap-2">
            <span className="rounded-full bg-emerald-100 px-3 py-2 text-xs font-black text-emerald-800">
              {analysis?.scope === "LAND"
                ? "Land-level analysis"
                : `Crop-aware · ${analysis?.crop_name || analysis?.crop_code}`}
            </span>
            <button
              onClick={async () => {
                await materializeSoilAnalysis(farmId, {});
                load(false);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-2 text-sm font-bold text-white"
            >
              <RefreshCw className="h-4 w-4" />
              Refresh
            </button>
          </div>
        </div>
        {message && (
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {message}
          </div>
        )}
        {workflow === "queued" && <AcquisitionWorkflow status={workflow} />}
        <section className="mt-8 grid gap-5 lg:grid-cols-2">
          <div className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-3">
              <FlaskConical className="h-5 w-5 text-emerald-700" />
              <div>
                <h2 className="font-black">Current nutrient-risk map</h2>
                <p className="text-xs text-stone-500">
                  Existing land grid colored by calculated SoilGrids nutrient
                  stress risk
                </p>
              </div>
            </div>
            <LandGridMap
              farm={farm}
              gridCells={cells}
              selectedParameter="nutrient_stress_risk"
              maxZoom={18}
            />
            <div className="mt-3 flex flex-wrap gap-3 text-xs font-bold text-stone-600">
              <span className="text-emerald-700">● low</span>
              <span className="text-yellow-600">● medium</span>
              <span className="text-orange-600">● high</span>
              <span className="text-red-600">● critical</span>
            </div>
          </div>
          <HistoricalChart rows={analysis?.historical} />
        </section>
        <section className="mt-5">
          <EnvironmentChart rows={analysis?.environmental_history} />
        </section>
        <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metrics.map((item) => (
            <Metric key={item.key} item={item} />
          ))}
        </section>
        <SoilPitDepthProfile rows={analysis?.depth_profile} />
        <section className="mt-5 grid gap-5 lg:grid-cols-2">
          <div className="rounded-3xl border border-stone-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <TriangleAlert className="h-5 w-5 text-amber-600" />
              <h2 className="text-xl font-black">Issues in this land</h2>
            </div>
            <div className="mt-4 space-y-3">
              {(analysis?.issues || []).map((issue) => (
                <div key={issue.key} className="rounded-2xl bg-amber-50 p-4">
                  <p className="font-bold">{issue.title}</p>
                  <p className="mt-1 text-sm text-stone-700">{issue.action}</p>
                </div>
              ))}
              {!(analysis?.issues || []).length && (
                <p className="text-sm text-stone-600">
                  No high-priority issue was detected from the available values.
                </p>
              )}
            </div>
          </div>
          <div className="rounded-3xl border border-stone-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <Leaf className="h-5 w-5 text-emerald-700" />
              <h2 className="text-xl font-black">Top crop fits</h2>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Deterministic soil suitability, not probability of success.
            </p>
            <div className="mt-4 space-y-3">
              {(analysis?.crop_recommendations || []).map((crop, index) => (
                <div
                  key={crop.crop_code}
                  className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-700 text-sm font-black text-white">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-black">{crop.crop_name}</p>
                    <p className="text-xs text-stone-600">{crop.basis}</p>
                  </div>
                  <strong className="text-xl text-emerald-800">
                    {crop.suitability_percent}%
                  </strong>
                </div>
              ))}
            </div>
          </div>
        </section>
        <section className="mt-5 rounded-3xl border border-dashed border-emerald-300 bg-emerald-50/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-emerald-800">
                Improve the analysis
              </p>
              <h2 className="mt-1 text-xl font-black">Upload a soil report</h2>
              <p className="mt-1 text-sm text-stone-700">
                Upload a report to override mapped baseline values and generate
                more personalized recommendations. CSV columns:
                property_key,value,unit,depth_top_cm,depth_bottom_cm.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-emerald-800 px-4 py-3 text-sm font-black text-white">
              <FileUp className="h-4 w-4" />
              Choose report
              <input
                type="file"
                accept=".csv,.json,.pdf,image/*"
                className="hidden"
                onChange={onReport}
              />
            </label>
          </div>
        </section>
      </div>
    </main>
  );
}
