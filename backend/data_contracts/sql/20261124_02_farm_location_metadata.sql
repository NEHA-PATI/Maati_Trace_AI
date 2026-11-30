BEGIN;

ALTER TABLE public.farms
    ADD COLUMN IF NOT EXISTS location_latitude numeric(9,6),
    ADD COLUMN IF NOT EXISTS location_longitude numeric(9,6),
    ADD COLUMN IF NOT EXISTS location_accuracy_m numeric(10,2),
    ADD COLUMN IF NOT EXISTS location_source text,
    ADD COLUMN IF NOT EXISTS location_captured_at timestamptz;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farms_location_latitude_range') THEN
        ALTER TABLE public.farms ADD CONSTRAINT farms_location_latitude_range CHECK (location_latitude IS NULL OR location_latitude BETWEEN -90 AND 90);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'farms_location_longitude_range') THEN
        ALTER TABLE public.farms ADD CONSTRAINT farms_location_longitude_range CHECK (location_longitude IS NULL OR location_longitude BETWEEN -180 AND 180);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_farms_location_coordinates
    ON public.farms (location_latitude, location_longitude)
    WHERE location_latitude IS NOT NULL AND location_longitude IS NOT NULL;

COMMIT;
