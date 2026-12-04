BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.soil_analysis_runs (
    analysis_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    farm_id uuid NOT NULL REFERENCES public.farms(farm_id) ON DELETE CASCADE,
    scope text NOT NULL DEFAULT 'LAND' CHECK (scope IN ('LAND', 'CROP')),
    crop_code text,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status text NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('RUNNING','COMPLETED','FAILED')),
    formula_version text NOT NULL DEFAULT 'soil-analysis-v1',
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_soil_analysis_runs_farm_date
    ON public.soil_analysis_runs (farm_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.soil_analysis_observations (
    observation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    farm_id uuid NOT NULL REFERENCES public.farms(farm_id) ON DELETE CASCADE,
    observed_at date NOT NULL,
    property_key text NOT NULL,
    depth_top_cm numeric,
    depth_bottom_cm numeric,
    value double precision NOT NULL,
    unit text,
    source text NOT NULL DEFAULT 'SOILGRIDS',
    confidence numeric NOT NULL DEFAULT 0.6 CHECK (confidence >= 0 AND confidence <= 1),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (farm_id, observed_at, property_key, depth_top_cm, depth_bottom_cm, source)
);
CREATE INDEX IF NOT EXISTS ix_soil_analysis_observations_farm_date
    ON public.soil_analysis_observations (farm_id, observed_at DESC, property_key);

CREATE TABLE IF NOT EXISTS public.soil_analysis_reports (
    report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    farm_id uuid NOT NULL REFERENCES public.farms(farm_id) ON DELETE CASCADE,
    uploaded_by uuid REFERENCES public.users(user_id) ON DELETE SET NULL,
    filename text NOT NULL,
    mime_type text,
    report_date date,
    status text NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','PARSED','PENDING_REVIEW','FAILED')),
    extracted_values jsonb NOT NULL DEFAULT '[]'::jsonb,
    parse_error text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_soil_analysis_reports_farm_date
    ON public.soil_analysis_reports (farm_id, report_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS public.soil_crop_suitability_profiles (
    crop_code text PRIMARY KEY,
    crop_name text NOT NULL,
    ph_range jsonb NOT NULL,
    nutrient_targets jsonb NOT NULL DEFAULT '{}'::jsonb,
    texture_targets jsonb NOT NULL DEFAULT '{}'::jsonb,
    weights jsonb NOT NULL DEFAULT '{"ph":0.25,"nutrients":0.35,"organic_carbon":0.2,"cec":0.1,"texture":0.1}'::jsonb,
    is_active boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.soil_crop_suitability_profiles
    (crop_code, crop_name, ph_range, nutrient_targets, texture_targets)
VALUES
    ('rice', 'Rice', '[5.5, 7.2]'::jsonb, '{"nitrogen":1.2,"soc":10,"cec":12}'::jsonb, '{"clay_min":15,"clay_max":45}'::jsonb),
    ('maize', 'Maize', '[5.8, 7.0]'::jsonb, '{"nitrogen":1.5,"soc":12,"cec":15}'::jsonb, '{"clay_min":15,"clay_max":35}'::jsonb),
    ('groundnut', 'Groundnut', '[5.5, 7.0]'::jsonb, '{"nitrogen":1.0,"soc":8,"cec":10}'::jsonb, '{"clay_min":8,"clay_max":30}'::jsonb),
    ('pigeon_pea', 'Pigeon pea', '[5.5, 7.5]'::jsonb, '{"nitrogen":1.0,"soc":8,"cec":12}'::jsonb, '{"clay_min":10,"clay_max":40}'::jsonb),
    ('mango', 'Mango', '[5.5, 7.5]'::jsonb, '{"nitrogen":1.2,"soc":15,"cec":15}'::jsonb, '{"clay_min":10,"clay_max":40}'::jsonb),
    ('coconut', 'Coconut', '[5.5, 7.5]'::jsonb, '{"nitrogen":1.0,"soc":15,"cec":15}'::jsonb, '{"clay_min":10,"clay_max":45}'::jsonb)
ON CONFLICT (crop_code) DO NOTHING;

COMMIT;
