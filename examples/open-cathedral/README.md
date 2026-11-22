# Собор пустоты

Скульптура **303,3 × 156,2 × 399,5 мм**. Четыре продольных ребра образуют пространственный венец вокруг сквозного окна. Снизу его поддерживают три дерева Arbor с 12 развилками. В верхней части шаг решётки постепенно уменьшается. Нижнюю дугу связывают 19 диагоналей, отобранных обученной моделью из 1 920 графов с повторным стержневым расчётом 40 кандидатов.

![Собор пустоты с трёх ракурсов](../../docs/open-cathedral.png)

## Сборка и просмотр

Выполните команды из корня репозитория с установленными зависимостями из `requirements-audit.txt`.

```sh
dir=output/generative-gallery/open-cathedral
.venv/bin/python examples/open-cathedral/cathedral.py --output "$dir"
node examples/generative/mesh.mjs "$dir/design.json"
python3 -m http.server 8765 --bind 127.0.0.1
```

Откройте [вращаемую модель](http://127.0.0.1:8765/examples/open-cathedral/). Генератор записывает оси рёбер, радиусы и параметры отбора графов в `design.json`. Экспортёр сохраняет `model.stl` и индексированную сетку `preview.bin`. Ось высоты экспортированного STL — +Z, единицы — миллиметры.

## Проверка

```sh
dir=output/generative-gallery/open-cathedral
.venv/bin/python scripts/audit_stl.py "$dir/model.stl" --self-intersections --report "$dir/audit.json"
.venv/bin/python scripts/check_print_layers.py "$dir/model.stl" --layer .5 --angle 45 --min-width .8 --report "$dir/print-audit.json"
```

Архив релиза содержит готовый STL, параметры, отчёты и локальный просмотрщик. В сеточном аудите получена одна замкнутая компонента без обнаруженных самопересечений. При слое 0,5 мм и ограничении 45° обнаружены неподдержанные зоны. Для FFF в сохранённой ориентации нужны поддержки. Механическая модель графа учитывает осевые усилия и малые перемещения.
