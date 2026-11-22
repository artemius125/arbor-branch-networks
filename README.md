# Arbor

**Древовидные опоры и открытые каркасы из рёбер для 3D-печати.**

Arbor строит пространственные связи между заданными поверхностями и превращает граф рёбер в цельную STL-модель. Входные данные можно задать контактными зонами CAD-детали или своими кривыми с переменной толщиной.

![Два новых каркаса Arbor. Слева градиентная решётка, справа ферма обратного дизайна](docs/gradient-and-graphs.png)

*Градиентная решётка с переменным шагом · ферма с машинным отбором связей.*

[Скачать модели и отчёты](https://github.com/artemius125/arbor-branch-networks/releases/latest) · [Навык Codex](skills/arbor-design/SKILL.md) · [Справочник JS API](docs/api.md)

## Два способа построения

| Метод | Входные данные | Результат |
| --- | --- | --- |
| **Древовидные опоры** | Корни, контактные зоны детали, направление роста и предельный наклон | Ветви с переменным сечением и плавными сопряжениями с деталью |
| **Открытые каркасы из рёбер** | Оси главных рёбер и перемычек, радиусы вдоль осей, опоры по необходимости | Пространственная решётка с просветами, заданными графом |

## Быстрый старт

Нужны Node.js и Python 3.12. Команды выполняются из корня репозитория.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements-audit.txt
.venv/bin/python examples/generative/generate.py
python3.12 -m http.server 8765 --bind 127.0.0.1
```

Откройте [галерею каркасов](http://127.0.0.1:8765/examples/generative/). Модели можно вращать, смотреть оси рёбер и скачивать STL. [Команды для отдельных образцов и проверок](examples/generative/README.md)

### Собрать градиентную решётку и ферму

```sh
.venv/bin/python examples/generative/generate.py graded-lattice inverse-truss
```

- **Градиентная решётка.** Десять смещённых сечений сближаются к вершине. Шаг ячеек и сечение стержней уменьшаются вдоль формы.
- **Ферма обратного дизайна.** Модель обучается на результатах упрощённого стержневого расчёта под двумя нагрузками. Из 2 100 новых графов она отбирает кандидатов, и 40 лучших снова проходят расчёт перед выбором STL.

### Построить древовидную опору

```sh
.venv/bin/python skills/arbor-design/scripts/arbor.py \
  examples/agent/tilted-platform.json --output output/agent-tilted --audit
```

Укажите новый или пустой каталог для вывода. Модель откроется в [STL-просмотрщике](http://127.0.0.1:8765/design-preview.html?model=output/agent-tilted/model.stl). Для собственной детали используйте [схему дизайна](skills/arbor-design/references/design-schema.md). Она описывает импорт STL и OBJ, контактные области, единицы, вычитание свободных объёмов и настройки ветвления.

### Собрать «Кромку прилива»

```sh
dir=output/generative-gallery/guest-sculpture
node examples/generative/tidal-edge.mjs "$dir"
node examples/generative/mesh.mjs "$dir/design.json"
```

[Открыть собранную скульптуру в 3D](http://127.0.0.1:8765/design-preview.html?model=output/generative-gallery/guest-sculpture/model.stl)

## Навык для Codex

Из корня репозитория установите ссылку на навык и вызовите `$arbor-design` в новом чате. Передайте файл детали и зоны контакта для опоры или опишите форму будущего каркаса.

```sh
mkdir -p ~/.codex/skills
ln -s "$(pwd)/skills/arbor-design" ~/.codex/skills/arbor-design
```

## Геометрия и печать

Размеры задаются в миллиметрах. В проекте ось высоты +Y, в экспортированном STL — +Z. Аудит STL проверяет замкнутость, связность и самопересечения. Послойный отчёт оценивает опору материала и узкие участки под заданный профиль. Для демонстрационных скульптур в сохранённой ориентации нужны поддержки. [Проверка печатных слоёв](skills/arbor-design/references/printable-branch-design.md)

```sh
node --test test/*.test.js
.venv/bin/python -m unittest discover -s test -p test_design.py
```
