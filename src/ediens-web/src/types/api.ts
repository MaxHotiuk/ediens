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

export interface UpdateProfileRequest {
  email?: string;
  displayName?: string | null;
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
  openedAt: string | null;
  isQuantityApproximate: boolean;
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
  caloriesPer100g?: number;
  proteinPer100g?: number;
  fatPer100g?: number;
  carbsPer100g?: number;
  barcode?: string | null;
  brand?: string | null;
}

export interface UpdateInventoryItemQuantityRequest {
  quantityDelta: number;
  markOpened?: boolean | null;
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

export type ProductSortBy = 'name' | 'newest' | 'calories_desc' | 'calories_asc' | 'protein_desc';

export interface ProductCatalogItem {
  id: string;
  name: string;
  barcode?: string | null;
  brand?: string | null;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  updatedAt?: string | null;
}

export interface ProductListResponse {
  totalCount: number;
  items: ProductCatalogItem[];
}

export interface CreateProductRequest {
  name: string;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  barcode?: string | null;
  brand?: string | null;
}

export interface UpdateProductRequest {
  name: string;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
  barcode?: string | null;
  brand?: string | null;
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

export type IngredientAvailabilityStatus = 'Available' | 'AvailableUncertain' | 'Missing';

export interface RecipeIngredient {
  id?: string;
  productId: string;
  productName: string;
  quantity: number | null;
  unit: MeasurementUnit;
  isUnmeasured: boolean;
  isAvailable?: boolean;
  availableQuantity?: number;
  availabilityStatus?: IngredientAvailabilityStatus;
  isOptional?: boolean;
  optionGroupKey?: string | null;
  groupLabel?: string | null;
  sortOrder?: number;
}

export interface RecipeIngredientRequest {
  productId?: string | null;
  productName: string;
  quantity: number | null;
  unit: MeasurementUnit | string;
  isUnmeasured: boolean;
  isOptional?: boolean;
  optionGroupKey?: string | null;
  groupLabel?: string | null;
  sortOrder?: number;
  availableQuantity?: number;
  isAvailable?: boolean;
  availabilityStatus?: IngredientAvailabilityStatus;
}

export interface ChosenIngredientSelection {
  recipeIngredientId: string;
  productId: string;
  productName: string;
  quantity: number | null;
  unit: MeasurementUnit | string;
  isUnmeasured: boolean;
  optionGroupKey?: string | null;
  isOptional: boolean;
  availabilityStatus?: IngredientAvailabilityStatus;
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
  isImportedToInventory?: boolean;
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
  sourceType?: string | null;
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

export type EatSourceType = 'PreparedDish' | 'Recipe' | 'DirectProduct';

export interface MealLog {
  id: string;
  userId: string;
  loggedAt: string;
  mealType: MealType | string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  householdId?: string | null;
  sourceType?: EatSourceType | 'Manual' | string | null;
  sourceId?: string | null;
  servings?: number | null;
  idempotencyKey?: string | null;
  items?: MealLogItem[];
}

// ============================================================================
// Planned Recipes, Prepared Dishes, Unified Eat & Macro History DTOs
// ============================================================================

export interface PlannedRecipeIngredientStatus {
  id?: string;
  productId: string;
  productName: string;
  quantity: number | null;
  unit: MeasurementUnit | string;
  isUnmeasured?: boolean;
  isAvailable: boolean;
  availableQuantity: number;
  availabilityStatus?: IngredientAvailabilityStatus;
  isOptional?: boolean;
  optionGroupKey?: string | null;
  groupLabel?: string | null;
  sortOrder?: number;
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
  chosenIngredients?: ChosenIngredientSelection[] | null;
  optionalOrChosenIngredients?: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlannedRecipeRequest {
  recipeId: string;
  servings?: number;
  plannedDate?: string | null;
  notes?: string | null;
  chosenIngredients?: ChosenIngredientSelection[] | null;
}

export interface UpdatePlannedRecipeRequest {
  servings?: number;
  plannedDate?: string | null;
  notes?: string | null;
  chosenIngredients?: ChosenIngredientSelection[] | null;
}

export interface PreparedDishUsedIngredient {
  recipeIngredientId: string;
  productId: string;
  productName: string;
  quantity: number | null;
  unit: MeasurementUnit | string;
  isOptional: boolean;
  isVariant: boolean;
  optionGroupKey?: string | null;
}

export interface PreparedDishDto {
  id: string;
  householdId: string;
  recipeId?: string | null;
  name: string;
  totalServings: number;
  remainingServings: number;
  caloriesPerServing: number;
  proteinPerServing: number;
  fatPerServing: number;
  carbsPerServing: number;
  chosenIngredients: ChosenIngredientSelection[];
  usedIngredients?: PreparedDishUsedIngredient[] | null;
  optionalOrChosenIngredients?: string[] | null;
  preparedAt: string;
  expiresAt: string;
  preparedByUserId?: string | null;
}

export interface PreparedDishListResponse {
  householdId: string;
  items: PreparedDishDto[];
}

export interface PrepareRecipeRequest {
  recipeId: string;
  servings?: number;
  plannedRecipeId?: string | null;
  chosenIngredients?: ChosenIngredientSelection[] | null;
  expiresAt?: string | null;
}

export interface UpdatePreparedDishRequest {
  remainingServings: number;
}

export interface MealConsumerInput {
  userId: string;
  amount: number;
}

export interface EatMealRequest {
  sourceType: EatSourceType;
  mealType?: MealType | string;
  loggedAt?: string | null;
  preparedDishId?: string | null;
  recipeId?: string | null;
  deductInventory?: boolean;
  chosenIngredients?: ChosenIngredientSelection[] | null;
  inventoryItemId?: string | null;
  productId?: string | null;
  unit?: MeasurementUnit | string | null;
  deductFromStock?: boolean;
  calories?: number | null;
  protein?: number | null;
  fat?: number | null;
  carbs?: number | null;
  quantity?: number | null;
  consumers?: MealConsumerInput[] | null;
}

export interface CookedBatchDeduction {
  batchId: string;
  productName: string;
  deductedQuantity: number;
  remainingQuantity: number;
  unit: string;
}

export interface EatMealResponse {
  sourceType: EatSourceType | string;
  sourceId: string;
  householdId: string;
  mealType: MealType | string;
  loggedAt: string;
  remainingServings?: number | null;
  deductedBatches: CookedBatchDeduction[];
  createdLogs: MealLogResponse[];
}

export interface MealLogDetailDto {
  id: string;
  userId: string;
  loggedAt: string;
  mealType: MealType | string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  householdId?: string | null;
  sourceType?: EatSourceType | 'Manual' | string | null;
  sourceId?: string | null;
  servings?: number | null;
  items?: MealLogItem[];
}

export interface DailyNutritionHistoryDto {
  date: string;
  totals: MacroBudgetValues;
  targets: MacroBudgetValues;
  percentages: MacroPercentages;
  mealsCount: number;
  meals: MealLogDetailDto[];
}

export interface NutritionHistoryResponse {
  from: string;
  to: string;
  days: DailyNutritionHistoryDto[];
}

// ============================================================================
// Gemini AI Vision DTOs (Meal Photo Analysis & Receipt Import)
// ============================================================================
export type AiConfidence = 'high' | 'medium' | 'low';

export interface MealPhotoComponent {
  name: string;
  quantity: number;
  unit: MeasurementUnit | string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface MealPhotoAnalysisResponse {
  dishName: string;
  quantity: number;
  unit: MeasurementUnit;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  confidence: AiConfidence;
  suggestedMealType?: MealType | null;
  assumptions?: string | null;
  components: MealPhotoComponent[];
  isCached?: boolean;
}

export interface ReceiptProposedProduct {
  name: string;
  brand?: string | null;
  barcode?: string | null;
  caloriesPer100g: number;
  proteinPer100g: number;
  fatPer100g: number;
  carbsPer100g: number;
}

export interface ReceiptAnalyzedItem {
  clientKey: string;
  rawReceiptText: string;
  matchStatus: 'MatchedExisting' | 'NewProduct';
  matchSource: 'Alias' | 'Barcode' | 'ExactName' | 'AiCatalog' | 'New' | string;
  matchConfidence: AiConfidence;
  matchedProductId?: string | null;
  matchedProductName?: string | null;
  proposedProduct: ReceiptProposedProduct;
  quantity: number;
  unit: MeasurementUnit;
  location: StorageLocation;
  expiresAt: string;
  shelfLifeDays: number;
  matchedShoppingListItemId?: string | null;
  matchedShoppingListItemName?: string | null;
  matchedShoppingListQuantity?: number | null;
  matchedShoppingListUnit?: string | null;
}

export interface ReceiptSkippedItem {
  rawReceiptText: string;
  reason: string;
}

export interface ReceiptAnalyzeResponse {
  householdId: string;
  storeName?: string | null;
  items: ReceiptAnalyzedItem[];
  skippedNonFoodItems: ReceiptSkippedItem[];
  isCached?: boolean;
}

export interface ReceiptCommitItemRequest {
  rawReceiptText?: string | null;
  matchedProductId?: string | null;
  productName: string;
  brand?: string | null;
  barcode?: string | null;
  caloriesPer100g?: number | null;
  proteinPer100g?: number | null;
  fatPer100g?: number | null;
  carbsPer100g?: number | null;
  quantity: number;
  unit: MeasurementUnit | string;
  location: StorageLocation;
  expiresAt?: string | null;
  matchedShoppingListItemId?: string | null;
}

export interface ReceiptCommitRequest {
  items: ReceiptCommitItemRequest[];
}

export interface ReceiptCommittedInventoryItemSummary {
  inventoryItemId: string;
  productId: string;
  productName: string;
  wasCreatedNewProduct: boolean;
  location: StorageLocation | string;
  quantity: number;
  unit: string;
  expiresAt: string;
}

export interface ReceiptCommitResponse {
  importedCount: number;
  reusedProductsCount: number;
  createdProductsCount: number;
  crossedOutShoppingItemsCount: number;
  partiallyReducedShoppingItemsCount: number;
  importedItems: ReceiptCommittedInventoryItemSummary[];
  message: string;
}
