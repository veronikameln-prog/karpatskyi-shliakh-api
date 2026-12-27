-- 23–28 км і 1000–1450 м підйому — уже не «Легкий». Seed наявні рядки не змінює, тому правимо тут.
UPDATE "Route" SET "difficulty" = 'medium', "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" IN ('khomiak', 'stii', 'parashka') AND "difficulty" = 'easy';
