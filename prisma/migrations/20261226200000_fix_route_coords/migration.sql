-- Точки п'яти маршрутів стояли не на вершинах (звірено з OpenStreetMap і даними висот).
-- Seed наявні рядки не змінює, тому виправляємо тут. Рядок оновлюється, лише якщо в ньому досі стара точка:
-- те, що вже поправили в базі вручну, лишається.
UPDATE "Route" AS r
SET "peakLat" = f.lat,
    "peakLng" = f.lng,
    "peakName" = f.name,
    "endLat" = COALESCE(f.end_lat, r."endLat"),
    "endLng" = COALESCE(f.end_lng, r."endLng"),
    "updatedAt" = CURRENT_TIMESTAMP
FROM (VALUES
  ('khomiak', 48.4028::float8, 24.4617::float8, 48.3884::float8, 24.4574::float8, 'Синяк', 48.3675::float8, 24.4968::float8),
  ('stii', 48.6275, 23.264, 48.6214, 23.1911, 'Стій', NULL, NULL),
  ('parashka', 49.0739, 23.4206, 49.0698, 23.4156, 'Парашка', NULL, NULL),
  ('borzhava-traverse', 48.6519, 23.3081, 48.6214, 23.1911, 'Стій', NULL, NULL),
  ('kamianka', 48.975, 23.488, 49.0336, 23.5643, 'Водоспад Кам''янка', NULL, NULL)
) AS f(id, old_lat, old_lng, lat, lng, name, end_lat, end_lng)
WHERE r.id = f.id AND r."peakLat" = f.old_lat AND r."peakLng" = f.old_lng;
