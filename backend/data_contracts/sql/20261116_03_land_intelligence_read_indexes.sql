BEGIN;

-- Read path indexes for the Land Intelligence first paint. The existing
-- source indexes are optimized for per-H3 processing; these are optimized for
-- selecting the newest farm snapshot and ordered display-grid rows.
CREATE INDEX IF NOT EXISTS ix_h3_sentinel2_farm_snapshot_latest
    ON public.h3_sentinel2_features (farm_id, snapshot_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS ix_farm_grid_cells_farm_display_order
    ON public.farm_grid_cells (farm_id, grid_row, grid_col);

CREATE INDEX IF NOT EXISTS ix_farm_grid_values_farm_snapshot_cell
    ON public.farm_grid_daily_values (farm_id, snapshot_date DESC, grid_cell_id);

CREATE INDEX IF NOT EXISTS ix_farm_grid_calcs_farm_date_cell_prediction
    ON public.farm_grid_calculated_values
        (farm_id, result_date DESC, grid_cell_id, prediction_key);

COMMIT;
