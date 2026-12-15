// Agregar comida: buscar entre los alimentos guardados (un toque con la última
// cantidad usada), comidas guardadas, escanear código, foto de etiqueta, alimento
// nuevo o carga rápida.

import { Camera, Globe, LoaderCircle, Pencil, Plus, ScanBarcode, Sparkles, Star, Trash, Zap } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { FoodDraft, FoodDTO, MealTemplateDTO } from "../../shared/api";
import type { ISODate } from "../../shared/dates";
import { portionFactor, scaleQuantity } from "../../shared/dish";
import { defaultQuantity, type Meal, macrosFor, type QuantityUnit, scaleMacros, sumMacros } from "../../shared/nutrition";
import { MacroLine } from "../charts/MacroMeter";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { AddButton, Button, Chip, EmptyState, Field, IconTile, Roll, SearchField, Segmented, Spinner } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { fmtKcal, fmtNum, fmtQuantity, normalizeText, parseDecimal, pluralize, toInputValue } from "../lib/format";
import {
  useAddEntry,
  useDeleteEntries,
  useDeleteTemplate,
  useFoods,
  useLogTemplate,
  useSaveFood,
  useTemplates,
} from "../lib/queries";
import { type GenericFood, searchGenericFoods } from "../../shared/generic-foods";
import { GenericRow, genericDefault, genericToInput, OffSearchSheet, useGenericFoods } from "./foodDatabase";
import { DishEditorSheet } from "./DishEditor";
import { FoodEditorSheet, type FoodEditorInitial, Notice } from "./FoodEditor";
import { useLabelReader } from "./labelPhoto";
import { MealPicker } from "./MealPicker";
import { QuantitySheet } from "./QuantitySheet";
import { QuickSheet } from "./QuickSheet";
import { ScannerSheet } from "./Scanner";
import { searchName } from "../lib/dataNames";
import { getLang, locale, mealLabel, tr } from "../lib/i18n";
import { useLabelScanAvailable, useMealAiAvailable } from "../lib/aiKey";
import { DescribeSheet } from "./DescribeSheet";

type Sub =
  | { kind: "quantity"; food: FoodDTO }
  | { kind: "editor"; initial: FoodEditorInitial }
  | { kind: "quick" }
  | { kind: "describe" }
  | { kind: "scanner" }
  | { kind: "lookup"; barcode: string }
  | { kind: "notFound"; barcode: string; error?: string }
  | { kind: "template"; template: MealTemplateDTO }
  | { kind: "dish"; template: MealTemplateDTO | null }
  | { kind: "offSearch"; query: string }
  | null;

function emptyDraft(barcode: string | null): FoodDraft {
  return {
    name: "",
    brand: null,
    barcode,
    basis: "100g",
    servingSizeG: null,
    servingLabel: null,
    kcal: null,
    proteinG: null,
    fatG: null,
    carbsG: null,
    source: "manual",
    complete: false,
  };
}

/** Cantidad para el "+" de un toque: la última usada o 100 g / 1 porción. */
export function lastQuantity(food: FoodDTO): { quantity: number; unit: QuantityUnit } {
  if (food.defaultQuantity && food.defaultUnit && macrosFor(food, food.defaultQuantity, food.defaultUnit)) {
    return { quantity: food.defaultQuantity, unit: food.defaultUnit };
  }
  return defaultQuantity(food);
}

export function AddFlow({
  open,
  onClose,
  date,
  initialMeal,
}: {
  open: boolean;
  onClose: () => void;
  date: ISODate;
  initialMeal: Meal;
}) {
  const toast = useToast();
  const labelScanEnabled = useLabelScanAvailable();
  const describeEnabled = useMealAiAvailable();
  const foods = useFoods();
  const templates = useTemplates();
  const addEntry = useAddEntry();
  const logTemplate = useLogTemplate();
  const deleteEntries = useDeleteEntries();
  const saveFood = useSaveFood();
  const genericFoods = useGenericFoods(open);
  const [savingGeneric, setSavingGeneric] = useState<string | null>(null);

  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"foods" | "templates">("foods");
  const [added, setAdded] = useState({ count: 0, kcal: 0 });
  const [sub, setSub] = useState<Sub>(null);
  const [order, setOrder] = useState<Map<string, { favorite: boolean; lastUsedAt: number }>>(new Map());

  useEffect(() => {
    if (open) {
      setMeal(initialMeal);
      setQuery("");
      setTab("foods");
      setAdded({ count: 0, kcal: 0 });
      setSub(null);
    }
  }, [open, initialMeal]);

  // El orden se congela al abrir: así la lista no se mueve bajo el dedo al agregar.
  const foodsLoaded = foods.data != null;
  useEffect(() => {
    if (open && foodsLoaded) {
      setOrder(new Map((foods.data ?? []).map((f) => [f.id, { favorite: f.favorite, lastUsedAt: f.lastUsedAt ?? 0 }])));
    }
  }, [open, foodsLoaded]);

  const label = useLabelReader(
    (result) => setSub({ kind: "editor", initial: { draft: result.draft, notes: result.notes } }),
    (message) => toast({ message, tone: "error", durationMs: 6000 }),
  );

  const bump = (kcal: number, sign = 1) =>
    setAdded((a) => ({ count: Math.max(0, a.count + sign), kcal: Math.max(0, a.kcal + sign * kcal) }));

  const q = normalizeText(query);
  const tokens = q.split(/\s+/).filter(Boolean);
  // Busca en los dos idiomas: "egg" encuentra "Huevo" y "pollo" encuentra "Chicken breast".
  const matches = (text: string) => {
    const haystack = searchName(text);
    return tokens.every((t) => haystack.includes(t));
  };
  const isBarcodeQuery = /^\d{6,14}$/.test(query.trim());

  const foodList = useMemo(() => {
    const list = (foods.data ?? []).filter(
      (f) => tokens.length === 0 || matches(`${f.name} ${f.brand ?? ""}`) || matches(f.name),
    );
    const rank = (f: FoodDTO) => order.get(f.id) ?? { favorite: f.favorite, lastUsedAt: Number.MAX_SAFE_INTEGER };
    return list.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra.favorite !== rb.favorite) return ra.favorite ? -1 : 1;
      if (ra.lastUsedAt !== rb.lastUsedAt) return rb.lastUsedAt - ra.lastUsedAt;
      return a.name.localeCompare(b.name, locale());
    });
  }, [foods.data, order, q]);

  const templateList = (templates.data ?? []).filter((t) => tokens.length === 0 || matches(t.name));

  // Genéricos que coinciden y que el usuario todavía no tiene guardados.
  const genericList = useMemo(
    () =>
      genericFoods && !isBarcodeQuery
        ? searchGenericFoods(genericFoods, query, getLang(), { exclude: (foods.data ?? []).map((f) => f.name) })
        : [],
    [genericFoods, q, foods.data, isBarcodeQuery],
  );

  /** Guarda el genérico como alimento propio (queda arriba la próxima vez). */
  async function saveGeneric(generic: GenericFood): Promise<FoodDTO | null> {
    setSavingGeneric(generic.id);
    try {
      return await saveFood.mutateAsync({ input: genericToInput(generic) });
    } catch (e) {
      toast({ message: errorMessage(e), tone: "error" });
      return null;
    } finally {
      setSavingGeneric(null);
    }
  }

  async function openGeneric(generic: GenericFood) {
    const food = await saveGeneric(generic);
    if (food) setSub({ kind: "quantity", food });
  }

  async function addGeneric(generic: GenericFood) {
    const food = await saveGeneric(generic);
    if (food) quickAdd(food, genericDefault(generic));
  }

  function quickAdd(food: FoodDTO, amount?: { quantity: number; unit: QuantityUnit }) {
    const { quantity, unit } = amount ?? lastQuantity(food);
    const kcal = macrosFor(food, quantity, unit)?.kcal ?? 0;
    const promise = addEntry.mutateAsync({ kind: "food", id: crypto.randomUUID(), date, meal, food, quantity, unit });
    promise.catch((e) => {
      bump(kcal, -1);
      toast({ message: errorMessage(e), tone: "error" });
    });
    bump(kcal);
    toast({
      message: `${food.name} · ${fmtQuantity(quantity, unit, food.servingLabel)} → ${mealLabel(meal)}`,
      action: {
        label: tr("Deshacer", "Undo"),
        onClick: () => {
          bump(kcal, -1);
          promise.then((entry) => deleteEntries.mutate([entry])).catch(() => {});
        },
      },
    });
  }

  /** Carga la comida guardada; en un plato, `portions` porciones (una por defecto). */
  function addTemplate(template: MealTemplateDTO, portions = 1) {
    const kcal = sumMacros(template.items).kcal * portionFactor(template.servings, portions);
    const promise = logTemplate.mutateAsync({ template, date, meal, portions });
    promise.catch((e) => {
      bump(kcal, -1);
      toast({ message: errorMessage(e), tone: "error" });
    });
    bump(kcal);
    toast({
      message: `${template.name}${template.servings > 1 ? ` · ${portionsText(portions)}` : ""} → ${mealLabel(meal)}`,
      action: {
        label: tr("Deshacer", "Undo"),
        onClick: () => {
          bump(kcal, -1);
          promise.then((entries) => deleteEntries.mutate(entries)).catch(() => {});
        },
      },
    });
  }

  async function handleCode(code: string) {
    const local = foods.data?.find((f) => f.barcode === code);
    if (local) {
      setSub({ kind: "quantity", food: local });
      return;
    }
    setSub({ kind: "lookup", barcode: code });
    try {
      const res = await api.get<{ found: boolean; draft: FoodDraft | null }>(`/off/${code}`);
      if (res.found && res.draft) {
        setSub({
          kind: "editor",
          initial: {
            draft: res.draft,
            notes: res.draft.complete
              ? null
              : tr("Faltan valores: completalos a mano o con la foto de la etiqueta.", "Some values are missing: fill them in by hand or with a photo of the label."),
          },
        });
      } else {
        setSub({ kind: "notFound", barcode: code });
      }
    } catch (error) {
      setSub({ kind: "notFound", barcode: code, error: errorMessage(error) });
    }
  }

  const closeSub = () => setSub(null);

  return (
    <>
      <Sheet
        open={open}
        onClose={onClose}
        title={tr("Agregar", "Add")}
        full
        footer={
          added.count > 0 ? (
            <Button className="pop-in w-full" onClick={onClose}>
              {tr("Listo", "Done")} · {pluralize(added.count, tr("agregado", "added"), tr("agregados", "added"))} ·{" "}
              <Roll value={fmtKcal(added.kcal)} /> kcal
            </Button>
          ) : undefined
        }
      >
        {label.element}
        <div className="space-y-4">
          <MealPicker value={meal} onChange={setMeal} />

          <div className="grid grid-cols-5 gap-2">
            <ActionTile color="var(--protein)" icon={<ScanBarcode size={22} />} label={tr("Código", "Barcode")} onClick={() => setSub({ kind: "scanner" })} />
            <ActionTile
              color="var(--accent-text)"
              icon={label.reading ? <LoaderCircle size={22} className="animate-spin" /> : <Camera size={22} />}
              label={tr("Etiqueta", "Label")}
              disabled={!labelScanEnabled || label.reading}
              onClick={() => label.pick()}
            />
            <ActionTile
              color="var(--carbs)"
              icon={<Plus size={22} strokeWidth={2.5} />}
              label={tr("Nuevo", "New")}
              onClick={() => setSub({ kind: "editor", initial: { draft: { ...emptyDraft(null), name: query.trim() } } })}
            />
            <ActionTile color="var(--fat)" icon={<Zap size={22} />} label={tr("Rápida", "Quick")} onClick={() => setSub({ kind: "quick" })} />
            <ActionTile
              color="var(--warning)"
              icon={<Sparkles size={22} />}
              label={tr("Describir", "Describe")}
              disabled={!describeEnabled}
              onClick={() => setSub({ kind: "describe" })}
            />
          </div>
          {!labelScanEnabled && !describeEnabled ? (
            <p className="text-xs text-ink-2">{tr("La IA está apagada (etiquetas y describir). Cargá tu API key en Ajustes para usarla.", "AI is off (labels and describe). Add your API key in Settings to use it.")}</p>
          ) : !labelScanEnabled ? (
            <p className="text-xs text-ink-2">{tr("La lectura de etiquetas está apagada. Cargá tu API key en Ajustes para usarla.", "Label reading is off. Add your API key in Settings to use it.")}</p>
          ) : !describeEnabled ? (
            <p className="text-xs text-ink-2">{tr("Describir comidas usa Claude. Cargá una API key de Claude en Ajustes para usarlo.", "Describing meals uses Claude. Add a Claude API key in Settings to use it.")}</p>
          ) : null}

          <SearchField
            placeholder={tab === "foods" ? tr("Buscar alimento", "Search foods") : tr("Buscar comida guardada", "Search saved meals")}
            aria-label={tr("Buscar", "Search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <Segmented
            label={tr("Lista", "List")}
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "foods", label: `${tr("Alimentos", "Foods")}${foods.data ? ` (${foods.data.length})` : ""}` },
              { value: "templates", label: `${tr("Comidas guardadas", "Saved meals")}${templates.data ? ` (${templates.data.length})` : ""}` },
            ]}
          />

          {isBarcodeQuery && (
            <button
              type="button"
              onClick={() => handleCode(query.trim())}
              className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-raised/80 px-3 text-left font-medium"
            >
              <IconTile color="var(--protein)">
                <ScanBarcode size={19} />
              </IconTile>
              {tr("Buscar el código", "Look up barcode")} {query.trim()}
            </button>
          )}

          {tab === "foods" ? (
            foods.isPending ? (
              <Spinner />
            ) : foodList.length === 0 && genericList.length === 0 && tokens.length === 0 ? (
              <EmptyState title={tokens.length ? tr("No encontré ese alimento", "No matching food") : tr("Todavía no guardaste alimentos", "No saved foods yet")}>
                {tokens.length
                  ? tr("Crealo con “Nuevo”, escaneá el código o sacale foto a la etiqueta.", "Create it with “New”, scan the barcode or take a photo of the label.")
                  : tr("Cargá los que más comés (churrasco, arroz, huevos, pollo…) y después se agregan en un toque.", "Add the ones you eat most (steak, rice, eggs, chicken…) and log them with one tap.")}
              </EmptyState>
            ) : (
              <div className="space-y-4">
                {foodList.length > 0 && (
                  <section>
                    {genericList.length > 0 && <ListHeading>{tr("Tus alimentos", "Your foods")}</ListHeading>}
                    <ul className="-mx-4">
                      {foodList.map((food) => (
                        <FoodRow
                          key={food.id}
                          food={food}
                          onOpen={() => setSub({ kind: "quantity", food })}
                          onAdd={() => quickAdd(food)}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                {genericList.length > 0 && (
                  <section>
                    <ListHeading>{tr("Base de alimentos", "Food database")}</ListHeading>
                    <ul className="-mx-4">
                      {genericList.map((g) => (
                        <GenericRow
                          key={g.id}
                          food={g}
                          busy={savingGeneric === g.id}
                          onOpen={() => openGeneric(g)}
                          onAdd={() => addGeneric(g)}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                {tokens.length > 0 && foodList.length === 0 && genericList.length === 0 && (
                  <EmptyState title={tr("No encontré ese alimento", "No matching food")}>
                    {tr(
                      "Buscalo entre los productos con marca, crealo con “Nuevo”, escaneá el código o sacale foto a la etiqueta.",
                      "Search branded products, create it with “New”, scan the barcode or take a photo of the label.",
                    )}
                  </EmptyState>
                )}
                {query.trim().length >= 2 && !isBarcodeQuery && (
                  <button
                    type="button"
                    onClick={() => setSub({ kind: "offSearch", query: query.trim() })}
                    className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-raised/80 px-3 py-2 text-left font-medium"
                  >
                    <IconTile color="var(--protein)">
                      <Globe size={19} />
                    </IconTile>
                    <span className="min-w-0">
                      {tr(`Buscar “${query.trim()}” en productos con marca`, `Search “${query.trim()}” in branded products`)}
                      <span className="block text-xs font-normal text-ink-2">Open Food Facts</span>
                    </span>
                  </button>
                )}
              </div>
            )
          ) : templates.isPending ? (
            <Spinner />
          ) : (
            <div className="space-y-3">
              <Button variant="secondary" className="w-full" onClick={() => setSub({ kind: "dish", template: null })}>
                <Plus size={20} strokeWidth={2.5} /> {tr("Armar plato con ingredientes", "Build a dish from ingredients")}
              </Button>
              {templateList.length === 0 ? (
                <EmptyState title={tokens.length ? tr("No encontré esa comida", "No matching saved meal") : tr("Sin comidas guardadas", "No saved meals")}>
                  {tr(
                    "Armá un plato (por ejemplo 10 burritos) y cargá una porción en un toque, o guardá una comida desde su menú en Comidas.",
                    "Build a dish (say 10 burritos) and log one serving with a tap, or save a meal from its menu in Meals.",
                  )}
                </EmptyState>
              ) : (
                <ul className="-mx-4">
                  {templateList.map((t) => (
                    <TemplateRow
                      key={t.id}
                      template={t}
                      onOpen={() => setSub({ kind: "template", template: t })}
                      onAdd={() => addTemplate(t)}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Sheet>

      <QuantitySheet
        open={sub?.kind === "quantity"}
        onClose={closeSub}
        food={sub?.kind === "quantity" ? sub.food : null}
        date={date}
        meal={meal}
        onAdded={({ kcal }) => bump(kcal)}
        onEditFood={(food) => setSub({ kind: "editor", initial: { food } })}
      />

      <FoodEditorSheet
        open={sub?.kind === "editor"}
        onClose={closeSub}
        initial={sub?.kind === "editor" ? sub.initial : null}
        submitLabel={tr("Guardar y elegir cantidad", "Save and choose amount")}
        onSaved={(food) => setSub({ kind: "quantity", food })}
      />

      <QuickSheet open={sub?.kind === "quick"} onClose={closeSub} date={date} meal={meal} onAdded={({ kcal }) => bump(kcal)} />

      <DescribeSheet
        open={sub?.kind === "describe"}
        onClose={closeSub}
        date={date}
        meal={meal}
        foods={foods.data ?? []}
        onBump={bump}
      />

      <ScannerSheet open={sub?.kind === "scanner"} onClose={closeSub} onCode={handleCode} />

      <Sheet open={sub?.kind === "lookup"} onClose={closeSub} title={tr("Buscando producto", "Looking up product")}>
        <div className="flex items-center gap-3 py-6 text-ink-2">
          <LoaderCircle className="animate-spin" size={22} />
          {tr("Buscando", "Looking up")} {sub?.kind === "lookup" ? sub.barcode : ""} {tr("en Open Food Facts…", "on Open Food Facts…")}
        </div>
      </Sheet>

      <Sheet open={sub?.kind === "notFound"} onClose={closeSub} title={tr("No lo encontré", "Not found")}>
        {sub?.kind === "notFound" && (
          <div className="space-y-3 pt-1">
            <p className="text-ink-2">
              {sub.error ?? tr(`El código ${sub.barcode} no está en Open Food Facts.`, `Barcode ${sub.barcode} isn’t on Open Food Facts.`)}{" "}
              {tr("Cargalo una vez y queda guardado con su código para la próxima.", "Add it once and it’s saved with its barcode for next time.")}
            </p>
            {labelScanEnabled && (
              <Button
                className="w-full"
                onClick={() => {
                  const barcode = sub.barcode;
                  flushSync(() => setSub(null));
                  label.pick(barcode);
                }}
              >
                <Camera size={20} /> {tr("Sacar foto de la etiqueta", "Take a photo of the label")}
              </Button>
            )}
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => setSub({ kind: "editor", initial: { draft: emptyDraft(sub.barcode) } })}
            >
              {tr("Cargar a mano", "Enter manually")}
            </Button>
          </div>
        )}
      </Sheet>

      <OffSearchSheet
        query={sub?.kind === "offSearch" ? sub.query : null}
        onClose={closeSub}
        onPick={(code) => handleCode(code)}
      />

      <TemplateSheet
        template={sub?.kind === "template" ? sub.template : null}
        meal={meal}
        onClose={closeSub}
        onEdit={(t) => setSub({ kind: "dish", template: t })}
        onAdd={(t, portions) => {
          closeSub();
          addTemplate(t, portions);
        }}
      />

      <DishEditorSheet open={sub?.kind === "dish"} onClose={closeSub} template={sub?.kind === "dish" ? sub.template : null} />

      <Sheet open={label.reading && sub == null} onClose={() => {}} title={tr("Leyendo la etiqueta", "Reading the label")}>
        <div className="flex items-center gap-3 py-6 text-ink-2">
          <LoaderCircle className="animate-spin" size={22} />
          {tr("Leyendo calorías y macros… puede tardar unos segundos.", "Reading calories and macros… this may take a few seconds.")}
        </div>
      </Sheet>
    </>
  );
}

function ListHeading({ children }: { children: ReactNode }) {
  return <h3 className="pb-1 text-[11px] font-bold tracking-[0.14em] text-ink-2 uppercase">{children}</h3>;
}

function ActionTile({
  icon,
  label,
  color,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  color: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="press flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-3xl bg-raised/80 py-3 text-xs font-semibold disabled:opacity-40"
    >
      <IconTile color={color} className="size-10 rounded-2xl">
        {icon}
      </IconTile>
      {label}
    </button>
  );
}

function FoodRow({ food, onOpen, onAdd }: { food: FoodDTO; onOpen: () => void; onAdd: () => void }) {
  const { quantity, unit } = lastQuantity(food);
  const kcal = macrosFor(food, quantity, unit)?.kcal ?? 0;
  return (
    <li className="flex items-center gap-1 border-b border-line pr-3 pl-4 last:border-b-0">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-3 text-left">
        <span className="flex items-center gap-1.5 font-semibold">
          {food.favorite && <Star size={14} className="shrink-0 fill-current text-warning" aria-label={tr("Favorito", "Favorite")} />}
          <span className="truncate">{food.name}</span>
        </span>
        <span className="block truncate text-sm text-ink-2">
          {food.brand ? `${food.brand} · ` : ""}
          {fmtQuantity(quantity, unit, food.servingLabel)} · <span className="font-semibold text-ink tabular">{fmtKcal(kcal)} kcal</span>
        </span>
      </button>
      <AddButton
        label={tr(`Agregar ${fmtQuantity(quantity, unit, food.servingLabel)} de ${food.name}`, `Add ${fmtQuantity(quantity, unit, food.servingLabel)} of ${food.name}`)}
        onClick={onAdd}
      />
    </li>
  );
}

const portionsText = (n: number) => `${fmtNum(n)} ${n === 1 ? tr("porción", "serving") : tr("porciones", "servings")}`;

function TemplateRow({ template, onOpen, onAdd }: { template: MealTemplateDTO; onOpen: () => void; onAdd: () => void }) {
  // El "+" carga una porción: los kcal que se muestran son los de una porción.
  const dish = template.servings > 1;
  const totals = scaleMacros(sumMacros(template.items), 1 / template.servings);
  return (
    <li className="flex items-center gap-1 border-b border-line pr-3 pl-4 last:border-b-0">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-3 text-left">
        <span className="block truncate font-semibold">{template.name}</span>
        <span className="block truncate text-sm text-ink-2">
          {dish
            ? `${tr("Rinde", "Makes")} ${fmtNum(template.servings)} · ${pluralize(template.items.length, tr("ingrediente", "ingredient"), tr("ingredientes", "ingredients"))} · `
            : `${pluralize(template.items.length, tr("alimento", "food"), tr("alimentos", "foods"))} · `}
          <span className="font-semibold text-ink tabular">
            {fmtKcal(totals.kcal)} kcal{dish ? tr(" c/u", " each") : ""}
          </span>
        </span>
      </button>
      <AddButton
        label={dish ? tr(`Agregar una porción de ${template.name}`, `Add one serving of ${template.name}`) : tr(`Agregar ${template.name}`, `Add ${template.name}`)}
        onClick={onAdd}
      />
    </li>
  );
}

const PORTION_CHIPS = [0.5, 1, 1.5, 2, 3];

function TemplateSheet({
  template,
  meal,
  onClose,
  onAdd,
  onEdit,
}: {
  template: MealTemplateDTO | null;
  meal: Meal;
  onClose: () => void;
  onAdd: (t: MealTemplateDTO, portions: number) => void;
  onEdit: (t: MealTemplateDTO) => void;
}) {
  const remove = useDeleteTemplate();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [portionsText, setPortionsText] = useState("1");
  useEffect(() => {
    setConfirm(false);
    setPortionsText("1");
  }, [template?.id]);
  const dish = (template?.servings ?? 1) > 1;
  const parsed = parseDecimal(portionsText);
  const portions = dish ? parsed : 1;
  const portionsOk = portions != null && portions > 0 && portions <= 200;
  // Lo que se va a cargar: el plato entero escalado a las porciones elegidas.
  const factor = template && portionsOk ? portionFactor(template.servings, portions) : 1;
  const totals = template ? scaleMacros(sumMacros(template.items), factor) : null;
  return (
    <Sheet open={template != null} onClose={onClose} title={template?.name ?? ""}>
      {template && totals && (
        <div className="space-y-4 pt-1">
          {dish && (
            <div className="space-y-3">
              <Field
                label={tr(`Porciones (el plato rinde ${fmtNum(template.servings)})`, `Servings (the dish makes ${fmtNum(template.servings)})`)}
                inputMode="decimal"
                autoComplete="off"
                suffix={tr("porc.", "serv.")}
                value={portionsText}
                onChange={(e) => setPortionsText(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                error={portionsText && !portionsOk ? tr("Poné una cantidad válida", "Enter a valid amount") : null}
              />
              <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
                {PORTION_CHIPS.map((c) => (
                  <Chip key={c} active={parsed === c} onClick={() => setPortionsText(toInputValue(c))}>
                    {fmtNum(c)}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl bg-raised/60">
            {template.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate">{item.name}</p>
                  <p className="text-sm text-ink-2">
                    {fmtQuantity(item.unit === "quick" || factor === 1 ? item.quantity : scaleQuantity(item.quantity, factor), item.unit)}
                  </p>
                </div>
                <span className="font-display text-sm font-bold tabular">{fmtKcal(item.kcal * factor)} kcal</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between">
            <MacroLine macros={totals} className="text-sm" />
            <span className="font-display text-xl font-bold tabular">{fmtKcal(totals.kcal)} kcal</span>
          </div>
          <Notice>{tr("Si cambiaste algún alimento, se carga con sus valores actuales.", "If you changed a food, it’s logged with its current values.")}</Notice>
          <div className="flex gap-2">
            <Button variant="secondary" aria-label={tr("Editar", "Edit")} className="px-4" onClick={() => onEdit(template)}>
              <Pencil size={20} />
            </Button>
            <Button
              variant={confirm ? "danger" : "secondary"}
              aria-label={tr("Eliminar comida guardada", "Delete saved meal")}
              className={confirm ? "" : "px-4"}
              onClick={() => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                remove.mutate(template.id, {
                  onSuccess: () => toast({ message: tr(`Eliminaste “${template.name}”`, `Deleted “${template.name}”`) }),
                  onError: (e) => toast({ message: errorMessage(e), tone: "error" }),
                });
                onClose();
              }}
            >
              <Trash size={20} />
              {confirm && tr("¿Eliminar?", "Delete?")}
            </Button>
            <Button className="flex-1" disabled={!portionsOk} onClick={() => portions != null && onAdd(template, portions)}>
              {tr("Cargar en", "Log to")} {mealLabel(meal)}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
