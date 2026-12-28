-- «Як дістатися» бралося з регіону й вело не до старту: у Яремче замість Синевиру й Осмолоди,
-- у Пилипець і Ворохту замість Воловця й Лазещини. Рядки, змінені вручну, не чіпаємо.
UPDATE "Route" SET "access" = ARRAY['Потяг до Лазещини', 'Пішки від станції до початку стежки', 'Вхід до Карпатського НПП, екозбір'], "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'chornohora-traverse' AND cardinality("access") = 0;

UPDATE "Route" SET "access" = ARRAY['Потяг або автобус до Калуша', 'Автобус чи таксі до Осмолоди', 'Реєстрація в рятувальників перед виходом'], "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'syvulia' AND cardinality("access") = 0;

UPDATE "Route" SET "access" = ARRAY['Потяг до Воловця', 'Автобус або таксі до Синевирської Поляни', 'Вхід до НПП «Синевир», екозбір'], "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'synevyr' AND cardinality("access") = 0;

UPDATE "Route" SET "access" = ARRAY['Потяг до Воловця', 'Пішки від станції до початку стежки', 'Реєстрація в рятувальників перед виходом'], "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'borzhava-traverse' AND cardinality("access") = 0;

-- Порядок вершин уздовж стежки
UPDATE "Route" SET "description" = 'Два дні полонинами Боржави: Великий Верх, Стій, Ґимба. Відкритий хребет, тому важливо стежити за прогнозом гроз.', "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'borzhava-traverse' AND "description" = 'Два дні полонинами Боржави: Великий Верх, Гимба, Стій. Відкритий хребет, тому важливо стежити за прогнозом гроз.';
