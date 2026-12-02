/**
 * ēdiens API & RFC 9457 Type Definitions
 * Aligned 1:1 with Ediens.Api DTOs and ProblemDetails models.
 */

// ============================================================================
// Core Enums
// ============================================================================
export type StorageLocation = 'Fridge' | 'Freezer' | 'Pantry';

export type MeasurementUnit = 'g' | 'ml' | 'pcs';

export type ShoppingMeasurementUnit = 'g' | 'kg' | 'ml' | 'l' | 'pcs';

export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack';

export type FreshnessStatus = 'FRESH' | 'EXPIRING_SOON' | 'CRITICAL' | 'EXPIRED';

export type HouseholdRole = 'Owner' | 'Member' | 'Guest';

// ============================================================================
// RFC 9457 Problem Details Specifications
// ============================================================================
export type ProblemErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHORIZED_ACCESS'
  | 'HOUSEHOLD_ACCESS_DENIED'
  | 'ITEM_NOT_FOUND'
  | 'CONCURRENT_MODIFICATION'
  | 'IDEMPOTENCY_CONFLICT'
  | 'DOMAIN_INVARIANT_VIOLATION'
  | 'INSUFFICIENT_INVENTORY'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INTERNAL_SERVER_ERROR'
  | 'EXTERNAL_SERVICE_UNAVAILABLE'
  | 'EMAIL_ALREADY_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'TOKEN_REUSE_DETECTED'
  | 'FORBIDDEN_ACTION'
  | 'COMPLETED_WITH_DIFFERENT_PAYLOAD';

export interface ValidationErrorField {
  field: string;
  message: string;
  attemptedValue?: unknown;
}

export interface InvalidParamItem {
  name: string;
  reason: string;
  value?: unknown;
}

export interface ConcurrentModificationExtensions {
  currentETag: string;
  clientExpectedETag?: string | null;
  currentQuantity: number;
  unit: string;
  productName?: string | null;
  lastModifiedBy?: string | null;
  lastModifiedAt?: string | null;
  modifiedBy?: string;
  modifiedAtUtc?: string;
  [key: string]: unknown;
}

export interface MissingIngredientItem {
  productId?: string;
  productName: string;
  requiredQuantity: number;
  availableQuantity: number;
  unit: MeasurementUnit | string;
  shortfall?: number;
}

export interface InsufficientInventoryExtensions {
  recipeId?: string;
  requestedServings?: number;
  missingIngredients: MissingIngredientItem[];
  [key: string]: unknown;
}

export interface InventoryInsufficientStockExtensions {
  currentQuantity: number;
  requestedDeduction: number;
  unit: string;
  [key: string]: unknown;
}

export interface RateLimitExtensions {
  retryAfterSeconds: number;
  limit?: number;
  windowSeconds?: number;
  rateLimitScope?: string;
  [key: string]: unknown;
}

export interface HouseholdAccessDeniedExtensions {
  householdId?: string;
  requiredRole?: string;
  currentMembershipStatus?: string;
  [key: string]: unknown;
}

export interface ItemNotFoundExtensions {
  resourceType?: string;
  resourceId?: string;
  searchedAtUtc?: string;
  [key: string]: unknown;
}

export interface IdempotencyConflictExtensions {
  idempotencyKey?: string;
  state?: string;
  lockExpiresInMs: number;
  [key: string]: unknown;
}

export interface ProblemDetails<TExtensions = Record<string, unknown>> {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errorCode: ProblemErrorCode | string;
  traceId?: string;
  timestamp?: string;
  errors?: Record<string, string[]> | ValidationErrorField[];
  extensions?: TExtensions & {
    errors?: Record<string, string[]>;
    invalidParams?: InvalidParamItem[];
  };
}

// ============================================================================
// Auth & Household DTOs
// ============================================================================
export interface HouseholdSummary {
  id: string;
  name: string;
  inviteCode: string;
  role: HouseholdRole | string;
  membersCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HouseholdMember {
  userId: string;
  email: string;
  role: HouseholdRole | string;
  joinedAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  displayName?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
  households: HouseholdSummary[];
}

export interface AuthMeResponse {
  user: AuthUser;
  households: HouseholdSummary[];
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName?: string | null;
  inviteCode?: string | null;
}

// ============================================================================
// Domain Entities & DTOs
// ============================================================================
export interface InventoryItem {
  id: string;
  householdId: string;
  productId?: string | null;
  productName: string;
  location: StorageLocation;
  quantity: number;
  unit: ShoppingMeasurementUnit | string;
  expiresAt: string;
  openedAt?: string | null;
  etag: string;
  freshnessStatus: FreshnessStatus;
  daysUntilExpiration: number;
  createdAt?: string;
}

export interface CreateInventoryItemRequest {
  householdId: string;
  productId?: string | null;
  productName: string;
  location: StorageLocation;
  quantity: number;
  unit: MeasurementUnit;
  expiresAt: string;
  openedAt?: string | null;
}

export interface UpdateInventoryItemQuantityRequest {
  quantityDelta: number;
  markOpened?: boolean;
}

export interface NutritionTargets {
  id?: string;
  userId?: string;
  targetCalories: number;
  targetProtein: number;
  targetFat: number;
  targetCarbs: number;
  effectiveFrom?: string;
  updatedAt?: string;
}

export interface MacroProgressItem {
  current: number;
  target: number;
  remaining: number;
}

export interface MacroPercentages {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface MacroProgress {
  calories: MacroProgressItem;
  protein: MacroProgressItem;
  fat: MacroProgressItem;
  carbs: MacroProgressItem;
  remainingCalories: number;
  remainingProtein: number;
  percentages: MacroPercentages;
}

export interface ProductCatalogItem {
  id: string;
  name: string;
  barcode?: string | null;
  brand?: string | null;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
}

export interface CreateProductRequest {
  name: string;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  barcode?: string;
  brand?: string;
}

export interface ProductBarcodeDetailsResponse {
  id?: string | null;
  barcode: string;
  name: string;
  brand?: string | null;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  dataSource: string;
  isCached: boolean;
}

export interface RecipeIngredient {
  productId: string;
  productName: string;
  quantity: number;
  unit: MeasurementUnit;
  isAvailable?: boolean;
  availableQuantity?: number;
  isOptional?: boolean;
}

export interface Recipe {
  id: string;
  recipeId?: string;
  householdId?: string | null;
  title: string;
  instructions: string;
  prepTimeMinutes: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  totalCalories?: number;
  totalProtein?: number;
  totalFat?: number;
  totalCarbs?: number;
  canCookImmediately?: boolean;
  expiringIngredientsCount?: number;
  missingIngredientsCount?: number;
  matchScore?: number;
  expiringStockMatchScore?: number;
  macroBudgetFitScore?: number;
  ingredients: RecipeIngredient[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ShoppingListItem {
  id: string;
  householdId?: string;
  productName: string;
  quantity: number;
  unit: string;
  isPurchased: boolean;
  addedByUserId?: string | null;
  addedByName?: string | null;
  updatedAt: string;
}

export interface MealLogItem {
  id?: string;
  productId?: string | null;
  productName: string;
  quantity: number;
  unit: MeasurementUnit | string;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

export interface MealLogItemInput {
  productId?: string | null;
  productName: string;
  quantity: number;
  unit: MeasurementUnit | string;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

export interface CreateMealLogRequest {
  mealType: MealType | string;
  loggedAt?: string;
  items: MealLogItemInput[];
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

export interface MacroBudgetValues {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface MealLogResponse {
  id: string;
  userId: string;
  mealType: MealType | string;
  loggedAt: string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  itemsCount: number;
  remainingBudgetToday: MacroBudgetValues;
}

export interface MealLog {
  id: string;
  userId: string;
  loggedAt: string;
  mealType: MealType | string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  idempotencyKey?: string | null;
  items?: MealLogItem[];
}
