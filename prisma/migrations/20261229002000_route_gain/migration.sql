-- Набір висоти за весь похід перераховано однаково для всіх маршрутів: за профілем стежки, без коливань до 20 м.
-- Попередні числа були занижені на 5–15 %. Змінене в базі вручну лишається.
UPDATE "Route" AS r
SET "gainM" = f.gain, "updatedAt" = CURRENT_TIMESTAMP
FROM (VALUES
  ('hoverla', 760, 800),
  ('pip-ivan', 1450, 1500),
  ('chornohora-traverse', 2750, 3000),
  ('khomiak', 1450, 1600),
  ('syvulia', 1200, 1250),
  ('gereshaska', 1050, 1200),
  ('stii', 1350, 1500),
  ('parashka', 1000, 1150),
  ('synevyr', 450, 500),
  ('svydovets-traverse', 1950, 2150),
  ('borzhava-traverse', 1600, 1700)
) AS f(id, old_gain, gain)
WHERE r.id = f.id AND r."gainM" = f.old_gain;
