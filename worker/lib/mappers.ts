// Filas de la base → objetos de la API.

import type {
  EntryDTO,
  FoodDTO,
  GoalProfileDTO,
  MealTemplateDTO,
  SettingsDTO,
  TemplateItemDTO,
  UserDTO,
  WeightDTO,
} from "../../shared/api";
import type { WeekStart } from "../../shared/dates";
import type {
  EntryRow,
  FoodRow,
  GoalProfileRow,
  SettingsRow,
  TemplateItemRow,
  TemplateRow,
  UserRow,
  WeightRow,
} from "../db/schema";

export const toUser = (u: UserRow, paid: boolean): UserDTO => ({ id: u.id, email: u.email, name: u.name, paid });

export const toSettings = (s: SettingsRow): SettingsDTO => ({
  timezone: s.timezone,
  weekStartsOn: (s.weekStartsOn === 0 ? 0 : 1) as WeekStart,
  activeGoalProfileId: s.activeGoalProfileId,
  weighMode: s.weighMode,
  dailySince: s.dailySince,
  reminderEnabled: s.reminderEnabled,
  reminderTime: s.reminderTime,
  creatineReminder: s.creatineReminder,
  measureReminder: s.measureReminder,
  measureReminderDay: s.measureReminderDay,
  language: s.language,
});

export const toGoalProfile = (g: GoalProfileRow): GoalProfileDTO => ({
  id: g.id,
  name: g.name,
  kcal: g.kcal,
  proteinG: g.proteinG,
  fatG: g.fatG,
  carbsG: g.carbsG,
  sortOrder: g.sortOrder,
});

export const toFood = (f: FoodRow): FoodDTO => ({
  id: f.id,
  name: f.name,
  brand: f.brand,
  barcode: f.barcode,
  basis: f.basis,
  servingSizeG: f.servingSizeG,
  servingLabel: f.servingLabel,
  kcal: f.kcal,
  proteinG: f.proteinG,
  fatG: f.fatG,
  carbsG: f.carbsG,
  defaultQuantity: f.defaultQuantity,
  defaultUnit: f.defaultUnit,
  source: f.source,
  favorite: f.favorite,
  useCount: f.useCount,
  lastUsedAt: f.lastUsedAt,
});

export const toEntry = (e: EntryRow): EntryDTO => ({
  id: e.id,
  date: e.date,
  meal: e.meal,
  foodId: e.foodId,
  name: e.name,
  brand: e.brand,
  quantity: e.quantity,
  unit: e.unit,
  kcal: e.kcal,
  proteinG: e.proteinG,
  fatG: e.fatG,
  carbsG: e.carbsG,
  createdAt: e.createdAt,
});

export const toTemplateItem = (i: TemplateItemRow): TemplateItemDTO => ({
  id: i.id,
  foodId: i.foodId,
  name: i.name,
  brand: i.brand,
  quantity: i.quantity,
  unit: i.unit,
  kcal: i.kcal,
  proteinG: i.proteinG,
  fatG: i.fatG,
  carbsG: i.carbsG,
});

export const toTemplate = (t: TemplateRow, items: TemplateItemRow[]): MealTemplateDTO => ({
  id: t.id,
  name: t.name,
  meal: t.meal,
  servings: t.servings,
  useCount: t.useCount,
  lastUsedAt: t.lastUsedAt,
  items: items.sort((a, b) => a.sortOrder - b.sortOrder).map(toTemplateItem),
});

export const toWeight = (w: WeightRow): WeightDTO => ({
  id: w.id,
  date: w.date,
  weightKg: w.weightKg,
  note: w.note,
  fasted: w.fasted,
});
