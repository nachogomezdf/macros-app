// Armar o editar un plato preparado: nombre, cuántas porciones rinde y los ingredientes
// con la cantidad del plato entero (p. ej. para 10 burritos). Después se carga una
// porción en un toque y los ingredientes entran escalados (ver shared/dish.ts).

import { ChevronRight, Plus, Trash } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { FoodDTO, MealTemplateDTO } from "../../shared/api";
import { type GenericFood, searchGenericFoods } from "../../shared/generic-foods";
import {
  availableUnits,
  defaultQuantity,
  type Macros,
  macrosFor,
  type NutritionFacts,
  type QuantityUnit,
  scaleMacros,
  sumMacros,
} from "../../shared/nutrition";
import { MacroLine, MacroSplit } from "../charts/MacroMeter";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { Button, Chip, EmptyState, Field, IconButton, Roll, SearchField, Segmented, Spinner } from "../components/ui";
import { errorMessage } from "../lib/api";
import { searchName } from "../lib/dataNames";
import { fmtKcal, fmtNum, fmtQuantity, normalizeText, parseDecimal, pluralize, toInputValue } from "../lib/format";
import { getLang, locale, tr } from "../lib/i18n";
import { useCreateTemplate, useFoods, useSaveFood, useUpdateTemplate } from "../lib/queries";
import { GenericRow, genericToInput, useGenericFoods } from "./foodDatabase";

interface Row {
  key: string;
  /** Id del ingrediente si ya estaba guardado en el plato. */
  itemId?: string;
  food: FoodDTO | null;
  name: string;
  quantity: number;
  unit: "g" | "serving" | "quick";
  macros: Macros;
}

const GRAM_CHIPS = [100, 250, 500, 1000];
const SERVING_CHIPS = [1, 2, 5, 10];

function rowFromTemplate(item: MealTemplateDTO["items"][number], foods: FoodDTO[]): Row {
  const food = item.foodId ? (foods.find((f) => f.id === item.foodId) ?? null) : null;
  const live = food && item.unit !== "quick" ? macrosFor(food, item.quantity, item.unit) : null;
  return {
    key: item.id,
    itemId: item.id,
    food,
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    macros: live ?? { kcal: item.kcal, proteinG: item.proteinG, fatG: item.fatG, carbsG: item.carbsG },
  };
}

export function DishEditorSheet({ open, onClose, template }: { open: boolean; onClose: () => void; template: MealTemplateDTO | null }) {
  const toast = useToast();
  const foods = useFoods();
  const create = useCreateTemplate();
  const update = useUpdateTemplate();

  const [name, setName] = useState("");
  const [servingsText, setServingsText] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [picker, setPicker] = useState(false);
  const [ingredient, setIngredient] = useState<{ food: FoodDTO; rowKey: string | null; quantity?: number; unit?: QuantityUnit } | null>(null);

  // Al abrir se parte de cero (plato nuevo) o de lo guardado (editar).
  useEffect(() => {
    if (!open) return;
    setName(template?.name ?? "");
    setServingsText(template ? toInputValue(template.servings) : "");
    setRows(template ? template.items.map((i) => rowFromTemplate(i, foods.data ?? [])) : []);
    setPicker(false);
    setIngredient(null);
    // Solo al abrir: los alimentos que lleguen después no pisan lo que se esté editando.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, template?.id]);

  const servings = parseDecimal(servingsText);
  const servingsOk = servings != null && servings > 0 && servings <= 200;
  const total = sumMacros(rows.map((r) => r.macros));
  const perPortion = servingsOk ? scaleMacros(total, 1 / servings) : null;
  const valid = name.trim() !== "" && servingsOk && rows.length > 0;
  const saving = create.isPending || update.isPending;

  function save() {
    if (!valid || servings == null) return;
    const done = {
      onSuccess: () => {
        toast({ message: tr(`Guardaste “${name.trim()}”`, `Saved “${name.trim()}”`) });
        onClose();
      },
      onError: (e: unknown) => toast({ message: errorMessage(e), tone: "error" }),
    };
    if (template) {
      update.mutate(
        {
          id: template.id,
          name: name.trim(),
          servings,
          items: rows.map((r) =>
            r.itemId
              ? r.food && r.unit !== "quick"
                ? { id: r.itemId, quantity: r.quantity, unit: r.unit }
                : { id: r.itemId }
              : { foodId: r.food!.id, quantity: r.quantity, unit: r.unit as QuantityUnit },
          ),
        },
        done,
      );
    } else {
      create.mutate(
        { name: name.trim(), servings, items: rows.map((r) => ({ foodId: r.food!.id, quantity: r.quantity, unit: r.unit as QuantityUnit })) },
        done,
      );
    }
  }

  function confirmIngredient(food: FoodDTO, rowKey: string | null, quantity: number, unit: QuantityUnit) {
    const macros = macrosFor(food, quantity, unit);
    if (!macros) return;
    setRows((list) =>
      rowKey
        ? list.map((r) => (r.key === rowKey ? { ...r, quantity, unit, macros } : r))
        : [...list, { key: crypto.randomUUID(), food, name: food.name, quantity, unit, macros }],
    );
    setIngredient(null);
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={template ? tr("Editar plato", "Edit dish") : tr("Armar plato", "Build a dish")}
        full
        footer={
          <Button className="w-full" disabled={!valid} loading={saving} onClick={save}>
            {tr("Guardar plato", "Save dish")}
          </Button>
        }
      >
        <div className="space-y-5">
          <Field
            label={tr("Nombre", "Name")}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("Ej.: Burritos de pollo", "E.g.: Chicken burritos")}
          />
          <Field
            label={tr("Rinde", "Makes")}
            inputMode="decimal"
            autoComplete="off"
            suffix={tr("porciones", "servings")}
            value={servingsText}
            onChange={(e) => setServingsText(e.target.value)}
            placeholder="10"
            hint={tr("Cuántas porciones salen en total: 10 si hacés 10 burritos.", "How many servings it makes in total: 10 if you make 10 burritos.")}
            error={servingsText && !servingsOk ? tr("Poné un número entre 1 y 200", "Enter a number between 1 and 200") : null}
          />

          <section>
            <h3 className="pb-1.5 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">
              {tr("Ingredientes del plato entero", "Ingredients for the whole dish")}
            </h3>
            {rows.length === 0 ? (
              <p className="rounded-2xl bg-raised/60 px-4 py-3 text-sm text-ink-2">
                {tr("Sumá cada ingrediente con la cantidad total que usás: 2 kg de pollo, 10 tortillas…", "Add each ingredient with the total amount you use: 2 kg of chicken, 10 tortillas…")}
              </p>
            ) : (
              <ul className="-mx-4 divide-y divide-line">
                {rows.map((r) => {
                  const editable = r.food != null && r.unit !== "quick";
                  return (
                    <li key={r.key} className="flex items-center gap-1 pr-2 pl-4">
                      <button
                        type="button"
                        disabled={!editable}
                        onClick={() => r.food && r.unit !== "quick" && setIngredient({ food: r.food, rowKey: r.key, quantity: r.quantity, unit: r.unit })}
                        className="min-w-0 flex-1 py-3 text-left"
                      >
                        <span className="block truncate font-semibold">{r.name}</span>
                        <span className="block truncate text-sm text-ink-2">
                          {fmtQuantity(r.quantity, r.unit, r.food?.servingLabel)} · <span className="font-semibold text-ink tabular">{fmtKcal(r.macros.kcal)} kcal</span>
                        </span>
                      </button>
                      <IconButton label={tr(`Quitar ${r.name}`, `Remove ${r.name}`)} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
                        <Trash size={19} />
                      </IconButton>
                    </li>
                  );
                })}
              </ul>
            )}
            <Button variant="secondary" className="mt-3 w-full" onClick={() => setPicker(true)}>
              <Plus size={20} strokeWidth={2.5} /> {tr("Agregar ingrediente", "Add ingredient")}
            </Button>
          </section>

          {rows.length > 0 && (
            <div className="rounded-3xl bg-raised/80 p-4">
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Por porción", "Per serving")}</span>
                <span className="flex items-baseline gap-1.5 font-display text-4xl leading-none font-extrabold tracking-tight">
                  {perPortion ? <Roll value={fmtKcal(perPortion.kcal)} /> : "–"} <span className="text-base font-semibold text-ink-2">kcal</span>
                </span>
              </div>
              <MacroSplit macros={perPortion ?? { proteinG: 0, fatG: 0, carbsG: 0 }} className="mt-3.5" />
              {perPortion && <MacroLine macros={perPortion} className="mt-2.5 text-sm" />}
              <p className="mt-2.5 text-sm text-ink-2">
                {tr("Plato entero", "Whole dish")}: {fmtKcal(total.kcal)} kcal · {pluralize(rows.length, tr("ingrediente", "ingredient"), tr("ingredientes", "ingredients"))}
              </p>
            </div>
          )}
        </div>
      </Sheet>

      <IngredientPicker
        open={open && picker}
        onClose={() => setPicker(false)}
        added={rows.length}
        onPick={(food) => setIngredient({ food, rowKey: null })}
      />

      <IngredientSheet
        target={open ? ingredient : null}
        onClose={() => setIngredient(null)}
        onConfirm={(quantity, unit) => ingredient && confirmIngredient(ingredient.food, ingredient.rowKey, quantity, unit)}
      />
    </>
  );
}

/** Elegir un alimento (los propios o la base): queda abierto para sumar varios seguidos. */
function IngredientPicker({ open, onClose, added, onPick }: { open: boolean; onClose: () => void; added: number; onPick: (food: FoodDTO) => void }) {
  const toast = useToast();
  const foods = useFoods();
  const saveFood = useSaveFood();
  const generic = useGenericFoods(open);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const matches = (text: string) => {
    const haystack = searchName(text);
    return tokens.every((t) => haystack.includes(t));
  };
  const list = useMemo(
    () =>
      [...(foods.data ?? [])]
        .filter((f) => tokens.length === 0 || matches(`${f.name} ${f.brand ?? ""}`))
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.useCount - a.useCount || a.name.localeCompare(b.name, locale())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [foods.data, query],
  );
  const genericList = useMemo(
    () => (generic && tokens.length > 0 ? searchGenericFoods(generic, query, getLang(), { exclude: (foods.data ?? []).map((f) => f.name) }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [generic, query, foods.data],
  );

  async function pickGeneric(g: GenericFood) {
    setBusy(g.id);
    try {
      onPick(await saveFood.mutateAsync({ input: genericToInput(g) }));
    } catch (e) {
      toast({ message: errorMessage(e), tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("Agregar ingrediente", "Add ingredient")}
      full
      footer={
        added > 0 ? (
          <Button className="w-full" onClick={onClose}>
            {tr("Listo", "Done")} · {pluralize(added, tr("ingrediente", "ingredient"), tr("ingredientes", "ingredients"))}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <SearchField placeholder={tr("Buscar alimento", "Search foods")} aria-label={tr("Buscar", "Search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        {foods.isPending ? (
          <Spinner />
        ) : list.length === 0 && genericList.length === 0 ? (
          <EmptyState title={tokens.length ? tr("No encontré ese alimento", "No matching food") : tr("Todavía no guardaste alimentos", "No saved foods yet")}>
            {tr("Escribí para buscar en la base de alimentos, o creá uno desde Agregar.", "Type to search the food database, or create one from Add.")}
          </EmptyState>
        ) : (
          <>
            <ul className="-mx-4">
              {list.map((food) => (
                <li key={food.id} className="border-b border-line last:border-b-0">
                  <button type="button" onClick={() => onPick(food)} className="flex w-full items-center gap-2 py-3 pr-3 pl-4 text-left transition-colors active:bg-raised/60">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{food.name}</span>
                      <span className="block truncate text-sm text-ink-2 tabular">
                        {food.brand ? `${food.brand} · ` : ""}
                        {fmtKcal(food.kcal)} kcal {food.basis === "100g" ? "/100 g" : tr("/porción", "/serving")}
                      </span>
                    </span>
                    <ChevronRight size={20} className="text-muted" />
                  </button>
                </li>
              ))}
            </ul>
            {genericList.length > 0 && (
              <section>
                <h3 className="pb-1 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Base de alimentos", "Food database")}</h3>
                <ul className="-mx-4">
                  {genericList.map((g) => (
                    <GenericRow key={g.id} food={g} busy={busy === g.id} onOpen={() => pickGeneric(g)} onAdd={() => pickGeneric(g)} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Cantidad de un ingrediente para el plato entero. */
function IngredientSheet({
  target,
  onClose,
  onConfirm,
}: {
  target: { food: FoodDTO; rowKey: string | null; quantity?: number; unit?: QuantityUnit } | null;
  onClose: () => void;
  onConfirm: (quantity: number, unit: QuantityUnit) => void;
}) {
  return (
    <Sheet open={target != null} onClose={onClose} title={target?.food.name ?? ""}>
      {target && <IngredientForm key={`${target.food.id}-${target.rowKey}`} target={target} onConfirm={onConfirm} />}
    </Sheet>
  );
}

function IngredientForm({
  target,
  onConfirm,
}: {
  target: { food: FoodDTO; rowKey: string | null; quantity?: number; unit?: QuantityUnit };
  onConfirm: (quantity: number, unit: QuantityUnit) => void;
}) {
  const { food } = target;
  const units = availableUnits(food);
  const start = target.quantity != null && target.unit && units.includes(target.unit) ? { quantity: target.quantity, unit: target.unit } : defaultQuantity(food as NutritionFacts);
  const [text, setText] = useState(toInputValue(start.quantity));
  const [unit, setUnit] = useState<QuantityUnit>(start.unit);

  const quantity = parseDecimal(text);
  const valid = quantity != null && quantity > 0 && quantity <= 10000;
  const macros = valid ? macrosFor(food, quantity, unit) : null;
  const servingG = food.servingSizeG;

  function switchUnit(next: QuantityUnit) {
    if (next === unit) return;
    // Convertir la cantidad para que los macros no salten.
    if (quantity != null && servingG) setText(toInputValue(next === "g" ? quantity * servingG : Math.round((quantity / servingG) * 100) / 100));
    else setText(next === "g" ? "100" : "1");
    setUnit(next);
  }

  return (
    <form
      className="space-y-5 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && macros) onConfirm(quantity, unit);
      }}
    >
      <Field
        label={unit === "g" ? tr("Cantidad total (gramos)", "Total amount (grams)") : tr("Cantidad total (porciones)", "Total amount (servings)")}
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        large
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        suffix={unit === "g" ? "g" : tr("porc.", "serv.")}
        error={text && !valid ? tr("Poné una cantidad válida", "Enter a valid amount") : null}
      />
      {units.length > 1 && (
        <Segmented
          label={tr("Unidad", "Unit")}
          value={unit}
          onChange={switchUnit}
          options={units.map((u) => ({
            value: u,
            label: u === "g" ? tr("Gramos", "Grams") : servingG ? tr(`Porciones (${fmtNum(servingG)} g)`, `Servings (${fmtNum(servingG)} g)`) : tr("Porciones", "Servings"),
          }))}
        />
      )}
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {(unit === "g" ? GRAM_CHIPS : SERVING_CHIPS).map((c) => (
          <Chip key={c} active={quantity === c} onClick={() => setText(toInputValue(c))}>
            {unit === "g" ? `${c} g` : fmtNum(c)}
          </Chip>
        ))}
      </div>
      <div className="rounded-3xl bg-raised/80 p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{tr("Aporta al plato", "Adds to the dish")}</span>
          <span className="font-display text-3xl leading-none font-extrabold tracking-tight">
            {macros ? fmtKcal(macros.kcal) : "–"} <span className="text-base font-semibold text-ink-2">kcal</span>
          </span>
        </div>
        {macros && <MacroLine macros={macros} className="mt-2.5 text-sm" />}
      </div>
      <Button type="submit" disabled={!valid} className="w-full">
        {target.rowKey ? tr("Guardar cantidad", "Save amount") : tr("Agregar al plato", "Add to dish")}
      </Button>
    </form>
  );
}
