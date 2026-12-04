import React, { useMemo, useState } from "react";

const SERIES = [
  { key: "soc", label: "Organic carbon", unit: "g/kg", color: "#8a5a3b" },
  { key: "nitrogen", label: "Nitrogen", unit: "g/kg", color: "#1baf7a" },
  { key: "clay", label: "Clay", unit: "%", color: "#eb6834" },
  { key: "phh2o", label: "pH", unit: "pH", color: "#2a78d6" },
];

const DEPTH_ORDER = ["0-5", "5-15", "15-30", "30-60", "60-100", "100-200"];

function numericDomain(values, key) {
  const finite = values.map(Number).filter(Number.isFinite);
  if (!finite.length) return [0, 1];
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min === max) return [min - 1, max + 1];
  const pad = (max - min) * 0.12;
  return key === "phh2o"
    ? [Math.max(0, min - pad), max + pad]
    : [Math.max(0, min - pad), max + pad];
}

export default function SoilPitDepthProfile({ rows = [] }) {
  const [hovered, setHovered] = useState(null);
  const grouped = useMemo(() => {
    const byDepth = new Map();
    rows.forEach((row) => {
      if (row.depth_top_cm == null || row.depth_bottom_cm == null) return;
      const key = `${row.depth_top_cm}-${row.depth_bottom_cm}`;
      if (!byDepth.has(key))
        byDepth.set(key, {
          key,
          top: Number(row.depth_top_cm),
          bottom: Number(row.depth_bottom_cm),
        });
      byDepth.get(key)[row.property_key] = Number(row.value);
      byDepth.get(key)[`${row.property_key}_unit`] = row.unit;
      byDepth.get(key)[`${row.property_key}_source`] = row.source;
    });
    return [...byDepth.values()].sort((a, b) => a.top - b.top);
  }, [rows]);

  const depths = grouped.length
    ? grouped
    : DEPTH_ORDER.map((key) => {
        const [top, bottom] = key.split("-").map(Number);
        return { key, top, bottom };
      });
  const plottedSeries = SERIES.map((series) => ({
    ...series,
    domain: numericDomain(
      depths.map((row) => row[series.key]),
      series.key,
    ),
  }));
  const topThirty = depths.findIndex((row) => row.bottom >= 30);
  const chartTop = 56;
  const rowHeight = Math.max(
    42,
    Math.min(62, 300 / Math.max(depths.length, 1)),
  );
  const chartBottom = chartTop + rowHeight * depths.length;
  const pitX = 126;
  const pitWidth = 72;

  return (
    <section className="mt-5 rounded-3xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-[.16em] text-amber-700">
            Soil depth analysis
          </p>
          <h2 className="mt-1 text-xl font-black">Soil pit profile by depth</h2>
          <p className="mt-1 max-w-2xl text-sm text-stone-500">
            Mapped SoilGrids layers are shown first; the latest matching
            laboratory observation overrides them.
          </p>
        </div>
        <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-bold text-stone-600">
          {rows.length ? `${depths.length} layers` : "Awaiting profile"}
        </span>
      </div>

      <div className="mt-4 overflow-x-auto rounded-2xl bg-stone-50 p-3">
        <svg
          viewBox={`0 0 760 ${Math.max(390, chartBottom + 64)}`}
          className="min-w-[720px] w-full"
          role="img"
          aria-label="Soil pit depth profile showing organic carbon, nitrogen, clay and pH"
        >
          <rect
            x={pitX}
            y={chartTop - 8}
            width={pitWidth}
            height={8}
            fill="#5b9a3c"
            rx="3"
          />
          {depths.map((row, index) => {
            const y = chartTop + index * rowHeight;
            const shade = [
              "#4a2e1c",
              "#62402a",
              "#8c6440",
              "#a98560",
              "#c2a583",
              "#d6c3a6",
            ][index % 6];
            return (
              <g key={row.key}>
                <rect
                  x={pitX}
                  y={y}
                  width={pitWidth}
                  height={rowHeight - 2}
                  fill={shade}
                />
                <text
                  x={pitX - 10}
                  y={y + rowHeight / 2 + 4}
                  textAnchor="end"
                  className="fill-stone-500 text-[11px]"
                >
                  {row.top}-{row.bottom} cm
                </text>
              </g>
            );
          })}
          {topThirty >= 0 && (
            <>
              <line
                x1={pitX + pitWidth + 8}
                x2="744"
                y1={chartTop + (topThirty + 1) * rowHeight}
                y2={chartTop + (topThirty + 1) * rowHeight}
                stroke="#eda100"
                strokeDasharray="5 4"
              />
              <text
                x="744"
                y={chartTop + (topThirty + 1) * rowHeight + 14}
                textAnchor="end"
                className="fill-amber-700 text-[11px]"
              >
                30 cm transition
              </text>
            </>
          )}
          <text
            x={pitX + pitWidth / 2}
            y={chartBottom + 22}
            textAnchor="middle"
            className="fill-stone-500 text-[11px]"
          >
            Surface
          </text>
          {plottedSeries.map((series, seriesIndex) => {
            const x = 240 + seriesIndex * 126;
            const width = 88;
            const points = depths
              .map((row, index) => {
                const value = Number(row[series.key]);
                if (!Number.isFinite(value)) return null;
                const [min, max] = series.domain;
                return `${x + ((value - min) / (max - min)) * width},${chartTop + index * rowHeight + rowHeight / 2}`;
              })
              .filter(Boolean)
              .join(" ");
            return (
              <g key={series.key}>
                <text
                  x={x}
                  y="20"
                  className="fill-stone-900 text-[12px] font-semibold"
                >
                  {series.label}
                </text>
                <text x={x} y="36" className="fill-stone-500 text-[10px]">
                  {series.unit}
                </text>
                {depths.map((row, index) => (
                  <line
                    key={`${series.key}-${row.key}`}
                    x1={x}
                    x2={x + width}
                    y1={chartTop + index * rowHeight + rowHeight / 2}
                    y2={chartTop + index * rowHeight + rowHeight / 2}
                    stroke="#d6d3d1"
                    strokeWidth=".6"
                  />
                ))}
                <line
                  x1={x}
                  x2={x}
                  y1={chartTop}
                  y2={chartBottom - 2}
                  stroke="#a8a29e"
                  strokeWidth=".6"
                />
                <text
                  x={x}
                  y={chartBottom + 18}
                  className="fill-stone-500 text-[10px]"
                >
                  {series.domain[0].toFixed(series.key === "phh2o" ? 1 : 2)}
                </text>
                <text
                  x={x + width}
                  y={chartBottom + 18}
                  textAnchor="end"
                  className="fill-stone-500 text-[10px]"
                >
                  {series.domain[1].toFixed(series.key === "phh2o" ? 1 : 2)}
                </text>
                <text
                  x={x + width / 2}
                  y={chartBottom + 18}
                  textAnchor="middle"
                  className="fill-stone-400 text-[9px] opacity-0"
                >
                  value scale →
                </text>
                {points && (
                  <>
                    <polyline
                      points={points}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="18"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="stroke"
                    >
                      <title>
                        {series.label}: hover the line or point for details
                      </title>
                    </polyline>
                    <polyline
                      points={points}
                      fill="none"
                      stroke={series.color}
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="none"
                    />
                  </>
                )}
                {depths.map((row, index) => {
                  const value = Number(row[series.key]);
                  if (!Number.isFinite(value)) return null;
                  const [min, max] = series.domain;
                  const cx = x + ((value - min) / (max - min)) * width;
                  const cy = chartTop + index * rowHeight + rowHeight / 2;
                  return (
                    <circle
                      key={`${series.key}-point-${row.key}`}
                      cx={cx}
                      cy={cy}
                      r="4"
                      fill={series.color}
                      stroke="white"
                      strokeWidth="2"
                      onMouseEnter={() =>
                        setHovered({
                          x: cx,
                          y: cy,
                          label: series.label,
                          depth: `${row.top}-${row.bottom} cm`,
                          value: value.toFixed(2),
                          unit: row[`${series.key}_unit`] || series.unit,
                          source: row[`${series.key}_source`] || "mapped baseline",
                          color: series.color,
                        })
                      }
                      onMouseLeave={() => setHovered(null)}
                      style={{ cursor: "crosshair" }}
                    >
                      <title>
                        {series.label} · {row.top}-{row.bottom} cm:{" "}
                        {value.toFixed(2)}{" "}
                        {row[`${series.key}_unit`] || series.unit}
                        {row[`${series.key}_source`]
                          ? ` · ${row[`${series.key}_source`]}`
                          : ""}
                      </title>
                    </circle>
                  );
                })}
              </g>
            );
          })}
          {hovered && (
            <g pointerEvents="none">
              <rect
                x={Math.min(hovered.x + 12, 590)}
                y={Math.max(hovered.y - 54, 42)}
                width="150"
                height="48"
                rx="8"
                fill="#1c1917"
                opacity=".96"
              />
              <circle
                cx={Math.min(hovered.x + 25, 603)}
                cy={Math.max(hovered.y - 40, 56)}
                r="4"
                fill={hovered.color}
              />
              <text
                x={Math.min(hovered.x + 36, 614)}
                y={Math.max(hovered.y - 37, 59)}
                fill="white"
                fontSize="10"
                fontWeight="700"
              >
                {hovered.label}
              </text>
              <text
                x={Math.min(hovered.x + 18, 596)}
                y={Math.max(hovered.y - 21, 75)}
                fill="#e7e5e4"
                fontSize="10"
              >
                {hovered.depth} · {hovered.value} {hovered.unit}
              </text>
              <text
                x={Math.min(hovered.x + 18, 596)}
                y={Math.max(hovered.y - 8, 88)}
                fill="#a8a29e"
                fontSize="9"
              >
                Source: {hovered.source}
              </text>
            </g>
          )}
          <text
            x="126"
            y={chartBottom + 46}
            className="fill-stone-500 text-[10px]"
          >
            Darker layers indicate the visual soil-depth sequence, not a
            measured colour value.
          </text>
        </svg>
      </div>
      {!rows.length && (
        <p className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
          No depth observations are available yet. Run the soil acquisition or
          upload a structured soil report.
        </p>
      )}
    </section>
  );
}
