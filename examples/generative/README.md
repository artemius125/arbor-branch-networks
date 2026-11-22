# Открытые каркасы Arbor

Каркасы состоят из пространственных рёбер, перемычек и, при необходимости, посадочных деталей. В примерах ромбическая решётка задаётся последовательностью сечений. Соседние сечения повёрнуты на половину углового шага, каждый узел соединяется с двумя ближайшими по углу соседями в следующем сечении.

Для древовидных опор используйте [основной генератор Arbor](../../README.md#агентское-построение).

## Сборка и просмотр

```sh
.venv/bin/python examples/generative/generate.py
python3 -m http.server 8765 --bind 127.0.0.1
```

Откройте [галерею](http://127.0.0.1:8765/examples/generative/). Поддерживаемые идентификаторы для отдельной сборки:

| Модель | Идентификатор |
| --- | --- |
| Встречные ленты | `sculpture-double-frame` |
| Дуга-прилив | `sculpture-arch-frame` |
| Ромбическая решётка | `lattice` |
| Между фланцами | `bridge`, `bridge-organic`, `bridge-branched`, `bridge-print` |

В каталоге `output/generative-gallery` сохраняются дизайн, STL и данные просмотрщика. STL экспортируется в миллиметрах с осью высоты +Z.

### Кромка прилива

Генератор задаёт наружную кромку, центральное ребро, 13 перемычек и три опоры.

```sh
dir=output/generative-gallery/guest-sculpture
node examples/generative/tidal-edge.mjs "$dir"
node examples/generative/mesh.mjs "$dir/design.json"
```

[Откройте STL](http://127.0.0.1:8765/design-preview.html?model=output/generative-gallery/guest-sculpture/model.stl), запустив сервер из корня проекта.

## Проверка

```sh
for model in sculpture-double-frame sculpture-arch-frame lattice bridge-print; do
  dir="output/generative-gallery/$model"
  .venv/bin/python scripts/audit_stl.py "$dir/model.stl" --self-intersections --report "$dir/audit.json"
  .venv/bin/python scripts/check_print_layers.py "$dir/model.stl" --layer .2 --angle 45 --min-width .8 --report "$dir/print-audit.json"
done
.venv/bin/python examples/generative/check_clearance.py output/generative-gallery --print
```

Для обычных фланцев `check_clearance.py` также принимает `--organic` и `--branched`. Перед печатью проверьте необходимость поддержек в слайсере.
