// Nombres conocidos en los dos idiomas: para mostrar los datos guardados en el
// idioma elegido ("Zanahoria" ↔ "Carrot") y para buscar escribiendo en cualquiera.

import { foldText, type GenericFood } from "./generic-foods";
import type { Lang } from "./i18n";

export type NamePair = { es: string; en: string };

/** Datos que la app crea con nombre fijo (objetivos iniciales, notas rápidas de peso). */
export const FIXED_NAMES: NamePair[] = [
  { es: "Mantenimiento", en: "Maintenance" },
  { es: "Definición", en: "Cut" },
  { es: "Volumen", en: "Bulk" },
  { es: "en ayunas", en: "fasted" },
  { es: "post entreno", en: "post workout" },
  { es: "después de comer", en: "after eating" },
];

/** Palabras sueltas para encontrar nombres compuestos ("Pechuga de pollo" con "chicken"). */
const WORDS: [string, string][] = [
  ["pollo", "chicken"], ["pechuga", "breast"], ["muslo", "thigh"], ["carne", "beef meat"], ["vaca", "beef"],
  ["cerdo", "pork"], ["pescado", "fish"], ["huevo huevos", "egg eggs"], ["clara", "white"], ["queso", "cheese"],
  ["leche", "milk"], ["yogur yogurt", "yogurt"], ["manteca", "butter"], ["pan", "bread"], ["arroz", "rice"],
  ["fideos pasta", "pasta noodles"], ["papa papas", "potato potatoes"], ["batata", "sweet potato"],
  ["tomate", "tomato"], ["cebolla", "onion"], ["lechuga", "lettuce"], ["zanahoria", "carrot"], ["manzana", "apple"],
  ["naranja", "orange"], ["banana", "banana"], ["frutilla frutillas", "strawberry strawberries"], ["uva uvas", "grape grapes"],
  ["palta", "avocado"], ["aceite", "oil"], ["oliva", "olive"], ["aceitunas", "olives"], ["azúcar", "sugar"],
  ["miel", "honey"], ["chocolate", "chocolate"], ["torta", "cake"], ["galletitas", "cookies crackers"],
  ["harina", "flour"], ["avena", "oats oatmeal"], ["picada", "ground"], ["cocido cocida hervido hervida", "cooked boiled"],
  ["crudo cruda", "raw"], ["asado asada horno", "roasted baked"], ["frito frita fritas", "fried"], ["integral", "whole wheat"],
  ["salsa", "sauce"], ["jugo", "juice"], ["agua", "water"], ["café", "coffee"], ["té", "tea"], ["cerveza", "beer"],
  ["vino", "wine"], ["jamón", "ham"], ["panceta", "bacon"], ["atún", "tuna"], ["salmón", "salmon"], ["camarones langostinos", "shrimp"],
  ["lentejas", "lentils"], ["garbanzos", "chickpeas"], ["porotos", "beans"], ["maní", "peanut peanuts"], ["almendras", "almonds"],
  ["nueces", "walnuts nuts"], ["semillas", "seeds"], ["verdura verduras", "vegetables"], ["fruta frutas", "fruit"],
  ["champiñones hongos", "mushrooms"], ["morrón", "pepper"], ["choclo", "corn"], ["mostaza", "mustard"], ["mayonesa", "mayonnaise mayo"],
  ["tortilla tortillas", "tortilla wrap"], ["lomo", "tenderloin loin"], ["bife", "steak"], ["hamburguesa", "burger"],
];

export interface NameIndex {
  /** Nombre completo (sin acentos) → los dos idiomas. */
  names: Map<string, NamePair>;
  /** Palabra (sin acentos) → sus equivalentes en el otro idioma. */
  words: Map<string, string>;
}

export function buildNameIndex(generic: readonly GenericFood[]): NameIndex {
  const names = new Map<string, NamePair>();
  const add = (pair: NamePair) => {
    for (const n of [pair.es, pair.en]) if (!names.has(foldText(n))) names.set(foldText(n), pair);
  };
  for (const f of FIXED_NAMES) add(f);
  for (const f of generic) add({ es: f.es, en: f.en });
  for (const f of generic) if (f.serving) add({ es: f.serving.es, en: f.serving.en });
  const words = new Map<string, string>();
  for (const [es, en] of WORDS) {
    const esWords = foldText(es).split(" ");
    const enWords = foldText(en).split(" ");
    for (const w of esWords) words.set(w, `${words.get(w) ?? ""} ${en}`.trim());
    for (const w of enWords) words.set(w, `${words.get(w) ?? ""} ${es}`.trim());
  }
  return { names, words };
}

/** El nombre en el idioma elegido si es uno conocido; si no, tal cual. */
export function localizeName(index: NameIndex, name: string, lang: Lang): string {
  return index.names.get(foldText(name))?.[lang] ?? name;
}

/** Texto donde buscar: el nombre, su traducción y las de cada palabra. */
export function searchableName(index: NameIndex, name: string): string {
  const folded = foldText(name);
  const pair = index.names.get(folded);
  const words = folded.split(/[^a-z0-9]+/).filter(Boolean);
  const extra = words.map((w) => index.words.get(w) ?? "");
  return [folded, pair ? foldText(`${pair.es} ${pair.en}`) : "", foldText(extra.join(" "))].join(" ");
}
