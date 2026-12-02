import { axiosInstance, ediensApi, getActiveHouseholdId } from './client';
import {
  CreateProductRequest,
  MeasurementUnit,
  ProductCatalogItem,
  Recipe,
  ShoppingListItem,
  ShoppingMeasurementUnit,
} from '../types/api';

// ============================================================================
// DTO Interfaces for Recipes CRUD, Planned Recipes & Smart Shopping List
// ============================================================================

export interface RecipeIngredientInput {
  productId?: string | null;
  productName: string;
  quantity: number;
  unit: MeasurementUnit;
  isOptional?: boolean;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

export interface CreateOrUpdateRecipePayload {
  householdId?: string;
  title: string;
  instructions: string;
  prepTimeMinutes?: number;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  ingredients: RecipeIngredientInput[];
}

export interface RecipeWithMeta extends Recipe {
  isCustom?: boolean;
}

export interface PlannedRecipeIngredientStatus {
  productId: string;
  productName: string;
  quantity: number;
  unit: MeasurementUnit | string;
  isAvailable: boolean;
  availableQuantity: number;
  isOptional?: boolean;
}

export interface PlannedRecipeItem {
  id: string;
  householdId: string;
  recipeId: string;
  recipeTitle: string;
  prepTimeMinutes: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  servings: number;
  plannedDate?: string | null;
  notes?: string | null;
  ingredients: PlannedRecipeIngredientStatus[];
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePlannedRecipePayload {
  servings?: number;
  plannedDate?: string | null;
  notes?: string | null;
}

export interface SmartShoppingItem {
  productId?: string | null;
  productName: string;
  unit: ShoppingMeasurementUnit | string;
  plannedRequiredQuantity: number;
  inStockQuantity: number;
  missingFromPlannedQuantity: number;
  manualQuantity: number;
  totalToBuyQuantity: number;
  source: string;
  recipeTitles: string[];
}

export interface SmartShoppingListResponse {
  householdId: string;
  plannedRecipesCount: number;
  items: SmartShoppingItem[];
  manualItems: ShoppingListItem[];
}

export interface SyncFromPlannedResponse {
  householdId: string;
  serverTimestamp: string;
  items: ShoppingListItem[];
}

// ============================================================================
// Response Unwrap Helpers
// ============================================================================

function unwrapList<T>(data: unknown, keys: string[]): T[] {
  if (Array.isArray(data)) {
    return data as T[];
  }
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(record[key])) {
        return record[key] as T[];
      }
    }
  }
  return [];
}

// ============================================================================
// Recipes CRUD & Expiring Recommendations
// ============================================================================

export async function getRecipes(householdId?: string): Promise<RecipeWithMeta[]> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.get<
    RecipeWithMeta[] | { recipes?: RecipeWithMeta[]; items?: RecipeWithMeta[] }
  >('/recipes', { params: { householdId: hid } });
  return unwrapList<RecipeWithMeta>(res.data, ['recipes', 'items', 'recommendations']);
}

export async function getRecipeById(recipeId: string, householdId?: string): Promise<RecipeWithMeta> {
  const hid = householdId || getActiveHouseholdId();
  try {
    const res = await axiosInstance.get<RecipeWithMeta | { recipe?: RecipeWithMeta }>(
      `/recipes/${recipeId}`,
      { params: { householdId: hid } }
    );
    const data = res.data as RecipeWithMeta & { recipe?: RecipeWithMeta };
    if (data && typeof data === 'object' && 'recipe' in data && data.recipe) {
      return data.recipe;
    }
    return data as RecipeWithMeta;
  } catch {
    const list = await getRecipes(hid);
    const found = list.find((r) => r.id === recipeId);
    if (!found) {
      throw new Error(`Рецепт з ID ${recipeId} не знайдено`);
    }
    return found;
  }
}

export async function createRecipe(payload: CreateOrUpdateRecipePayload): Promise<RecipeWithMeta> {
  const hid = payload.householdId || getActiveHouseholdId();
  const res = await axiosInstance.post<RecipeWithMeta>('/recipes', {
    ...payload,
    householdId: hid,
  });
  return res.data;
}

export async function updateRecipe(id: string, payload: CreateOrUpdateRecipePayload): Promise<RecipeWithMeta> {
  const hid = payload.householdId || getActiveHouseholdId();
  const res = await axiosInstance.put<RecipeWithMeta>(`/recipes/${id}`, {
    ...payload,
    householdId: hid,
  });
  return res.data;
}

export async function deleteRecipe(id: string, householdId?: string): Promise<void> {
  const hid = householdId || getActiveHouseholdId();
  await axiosInstance.delete(`/recipes/${id}`, {
    params: { householdId: hid },
  });
}

export async function getExpiringRecommendations(householdId?: string): Promise<RecipeWithMeta[]> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.get<
    RecipeWithMeta[] | { recommendations?: RecipeWithMeta[]; items?: RecipeWithMeta[] }
  >('/recipes/recommendations', {
    params: { householdId: hid, expiringOnly: true },
  });
  return unwrapList<RecipeWithMeta>(res.data, ['recommendations', 'items', 'recipes']);
}

// ============================================================================
// Planned Recipes API
// ============================================================================

export async function getPlannedRecipes(householdId?: string): Promise<PlannedRecipeItem[]> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.get<
    PlannedRecipeItem[] | { items?: PlannedRecipeItem[]; plannedRecipes?: PlannedRecipeItem[] }
  >(`/households/${hid}/planned-recipes`);
  return unwrapList<PlannedRecipeItem>(res.data, ['items', 'plannedRecipes']);
}

export async function addPlannedRecipe(
  recipeId: string,
  servings = 1,
  householdId?: string
): Promise<PlannedRecipeItem> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.post<PlannedRecipeItem>(`/households/${hid}/planned-recipes`, {
    recipeId,
    servings,
  });
  return res.data;
}

export async function updatePlannedRecipe(
  plannedId: string,
  payload: UpdatePlannedRecipePayload,
  householdId?: string
): Promise<PlannedRecipeItem> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.patch<PlannedRecipeItem>(
    `/households/${hid}/planned-recipes/${plannedId}`,
    payload
  );
  return res.data;
}

export interface ConsumePlannedRecipePayload {
  servings: number;
  mealType?: string;
}

export interface ConsumePlannedRecipeResponse {
  recipeId: string;
  servingsConsumed: number;
  remainingPlannedServings: number;
  mealType: string;
  loggedMacros?: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  };
}

export async function removePlannedRecipe(plannedId: string, householdId?: string): Promise<void> {
  const hid = householdId || getActiveHouseholdId();
  await axiosInstance.delete(`/households/${hid}/planned-recipes/${plannedId}`);
}

export async function clearPlannedRecipes(householdId?: string): Promise<void> {
  const hid = householdId || getActiveHouseholdId();
  await axiosInstance.delete(`/households/${hid}/planned-recipes`);
}

export async function consumePlannedRecipe(
  plannedId: string,
  payload: ConsumePlannedRecipePayload,
  householdId?: string
): Promise<ConsumePlannedRecipeResponse> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.post<ConsumePlannedRecipeResponse>(
    `/households/${hid}/planned-recipes/${plannedId}/consume`,
    payload
  );
  return res.data;
}

// ============================================================================
// Smart Stacked Shopping List API
// ============================================================================

export async function getSmartShoppingList(householdId?: string): Promise<SmartShoppingListResponse> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.get<SmartShoppingListResponse | SmartShoppingItem[]>(
    `/households/${hid}/shopping-list/smart`
  );
  if (Array.isArray(res.data)) {
    return {
      householdId: hid,
      plannedRecipesCount: 0,
      items: res.data,
      manualItems: [],
    };
  }
  return {
    householdId: res.data?.householdId || hid,
    plannedRecipesCount: res.data?.plannedRecipesCount ?? 0,
    items: Array.isArray(res.data?.items) ? res.data.items : [],
    manualItems: Array.isArray(res.data?.manualItems) ? res.data.manualItems : [],
  };
}

export async function syncFromPlanned(householdId?: string): Promise<SyncFromPlannedResponse> {
  const hid = householdId || getActiveHouseholdId();
  const res = await axiosInstance.post<SyncFromPlannedResponse>(
    `/households/${hid}/shopping-list/sync-from-planned`,
    {}
  );
  return res.data;
}

// ============================================================================
// Products Catalog Search & Quick Create
// ============================================================================

export async function searchProducts(query: string, limit = 10): Promise<ProductCatalogItem[]> {
  return ediensApi.products.search(query, limit);
}

export async function createProduct(payload: CreateProductRequest): Promise<ProductCatalogItem> {
  return ediensApi.products.create(payload);
}
