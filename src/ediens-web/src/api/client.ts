/**
 * ēdiens Type-Safe HTTP API Client
 * Built on Axios with W3C Distributed Tracing, ETag OCC, Idempotency-Key,
 * in-memory JWT Bearer auth with single-flight 401 refresh, and RFC 9457 error interception.
 */

import axios, { AxiosInstance, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import {
  handleApiError,
  parseProblemDetails,
  errorBus,
  EdiensApiError,
} from './errorHandler';
export { EdiensApiError };
import {
  AuthMeResponse,
  AuthResponse,
  AuthUser,
  CreateInventoryItemRequest,
  CreateMealLogRequest,
  CreateProductRequest,
  EatMealRequest,
  EatMealResponse,
  FreshnessStatus,
  HouseholdMember,
  HouseholdSummary,
  InventoryItem,
  LoginRequest,
  MacroProgress,
  MealLog,
  MealLogResponse,
  MealPhotoAnalysisResponse,
  NutritionHistoryResponse,
  NutritionTargets,
  PreparedDishDto,
  PreparedDishListResponse,
  PrepareRecipeRequest,
  ProblemDetails,
  ProductBarcodeDetailsResponse,
  ProductCatalogItem,
  ProductListResponse,
  ProductSortBy,
  ReceiptAnalyzeResponse,
  ReceiptCommitRequest,
  ReceiptCommitResponse,
  Recipe,
  RegisterRequest,
  ShoppingListItem,
  StorageLocation,
  UpdateInventoryItemQuantityRequest,
  UpdatePreparedDishRequest,
  UpdateProductRequest,
  UpdateProfileRequest,
} from '../types/api';

export type { HouseholdSummary, HouseholdMember };

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

// Generates RFC 4122 v4 UUID for Idempotency-Key & traceparent using crypto.randomUUID()
export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Generates W3C TraceContext traceparent: 00-traceid-spanid-flags using crypto.randomUUID()
function generateTraceparent(): string {
  const raw1 = generateUuid().replace(/-/g, '');
  const raw2 = generateUuid().replace(/-/g, '');
  const traceId = (raw1 + raw2).substring(0, 32);
  const spanId = generateUuid().replace(/-/g, '').substring(0, 16);
  return `00-${traceId}-${spanId}-01`;
}

function isAuthEndpointUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('/auth/') || url.includes('/api/v1/auth/');
}

// Environment or default base API URL
const BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

// In-memory active household ID (populated from AuthContext)
let activeHouseholdId = '';

export function getActiveHouseholdId(): string {
  return activeHouseholdId;
}

export function setActiveHouseholdId(id: string): void {
  activeHouseholdId = id;
}

export const axiosInstance: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 10000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json, application/problem+json',
  },
});

// In-memory Auth Token holder (no browser storage persistence)
let activeAuthToken: string | null = null;
let refreshInFlight: Promise<AuthResponse> | null = null;

export function setAuthToken(token: string | null): void {
  activeAuthToken = token;
}

export function getAuthToken(): string | null {
  return activeAuthToken;
}

function performRefresh(): Promise<AuthResponse> {
  if (!refreshInFlight) {
    refreshInFlight = axiosInstance
      .post<AuthResponse>('/auth/refresh', {})
      .then((res) => {
        setAuthToken(res.data.accessToken);
        return res.data;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

// Request Interceptor: Attach Auth Token, W3C TraceContext, and Idempotency-Key
axiosInstance.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getAuthToken();
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }

    // Attach W3C TraceContext traceparent using crypto.randomUUID()
    if (!config.headers.has('traceparent')) {
      config.headers.set('traceparent', generateTraceparent());
    }

    // Attach Idempotency-Key for mutating HTTP methods (never on /auth/* routes)
    const method = config.method?.toUpperCase();
    if (
      !isAuthEndpointUrl(config.url) &&
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
      !config.headers.has('Idempotency-Key') &&
      !config.headers.has('idempotency-key')
    ) {
      config.headers.set('Idempotency-Key', generateUuid());
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Extract ETag, handle single-flight 401 refresh, and route errors via RFC 9457 handler
axiosInstance.interceptors.response.use(
  (response) => {
    const etag =
      response.headers['etag'] ||
      response.headers['ETag'] ||
      (typeof response.headers?.get === 'function' ? response.headers.get('etag') : undefined);

    if (etag && response.data && typeof response.data === 'object') {
      if (!('etag' in response.data) || !(response.data as Record<string, unknown>).etag) {
        (response.data as Record<string, unknown>).etag = etag;
      }
    }
    return response;
  },
  async (error) => {
    const originalConfig = error?.config as RetryableRequestConfig | undefined;
    const status = error?.response?.status as number | undefined;

    if (
      status === 401 &&
      originalConfig &&
      !originalConfig._retry &&
      !isAuthEndpointUrl(originalConfig.url)
    ) {
      originalConfig._retry = true;
      try {
        const refreshed = await performRefresh();
        originalConfig.headers.set('Authorization', `Bearer ${refreshed.accessToken}`);
        return axiosInstance(originalConfig);
      } catch (refreshError) {
        setAuthToken(null);
        const problem = parseProblemDetails(refreshError);
        errorBus.emit<ProblemDetails>('session-expired', problem);
        const apiError =
          refreshError instanceof EdiensApiError ? refreshError : handleApiError(refreshError);
        return Promise.reject(apiError);
      }
    }

    const apiError = handleApiError(error);
    return Promise.reject(apiError);
  }
);

// ============================================================================
// DTO Interfaces
// ============================================================================

export interface CookRecipeRequestPayload {
  householdId: string;
  servings?: number;
  mealType?: string;
}

export interface CookRecipeResponsePayload {
  recipeId: string;
  mealLogId: string;
  servingsCooked: number;
  mealType: string;
  deductedBatches: Array<{
    batchId: string;
    productName: string;
    deductedQuantity: number;
    remainingQuantity: number;
    unit: string;
  }>;
  loggedMacros: {
    calories: number;
    protein: number;
    fat: number;
    carbs: number;
  };
}

export interface ShoppingListClientChangePayload {
  id: string;
  productName: string;
  quantity: number;
  unit: string;
  isPurchased: boolean;
  clientUpdatedAt?: string;
}

export interface ShoppingListSyncRequestPayload {
  lastSyncTimestamp: string;
  clientChanges: ShoppingListClientChangePayload[];
}

export interface ShoppingListSyncResponsePayload {
  householdId: string;
  serverTimestamp: string;
  items: ShoppingListItem[];
}

export interface TransferShoppingListItemPayload {
  itemId: string;
  location?: StorageLocation | string;
  expiresAt?: string;
  quantity?: number;
  unit?: string;
}

export interface TransferShoppingListRequestPayload {
  items?: TransferShoppingListItemPayload[];
}

export interface TransferredInventoryItemSummary {
  id: string;
  productId: string;
  productName: string;
  location: string;
  quantity: number;
  unit: string;
  expiresAt: string;
}

export interface TransferShoppingListResponsePayload {
  transferredCount: number;
  transferredItems: TransferredInventoryItemSummary[];
  message: string;
}

export interface UpdateInventoryItemRequest {
  quantityDelta?: number;
  quantity?: number;
  location?: StorageLocation | string;
  expiresAt?: string;
  markOpened?: boolean | null;
}

// ============================================================================
// Type-Safe API Modules
// ============================================================================

function resolveHouseholdId(householdId?: string): string {
  return householdId || activeHouseholdId;
}

function buildShoppingSyncPayload(
  request:
    | {
        lastSyncTimestamp?: string;
        clientChanges?: ShoppingListClientChangePayload[];
      }
    | ShoppingListItem[]
): ShoppingListSyncRequestPayload {
  if (Array.isArray(request)) {
    return {
      lastSyncTimestamp: new Date(0).toISOString(),
      clientChanges: request.map((item) => ({
        id: item.id,
        productName: item.productName,
        quantity: item.quantity,
        unit: item.unit,
        isPurchased: item.isPurchased,
        clientUpdatedAt: item.updatedAt || new Date().toISOString(),
      })),
    };
  }
  return {
    lastSyncTimestamp: request.lastSyncTimestamp || new Date(0).toISOString(),
    clientChanges: request.clientChanges || [],
  };
}

export const ediensApi = {
  /**
   * Raw Axios client instance for custom queries
   */
  client: axiosInstance,

  /**
   * Authentication & Session Management (/api/v1/auth/*)
   */
  auth: {
    async register(payload: RegisterRequest): Promise<AuthResponse> {
      const res = await axiosInstance.post<AuthResponse>('/auth/register', payload);
      return res.data;
    },

    async login(payload: LoginRequest): Promise<AuthResponse> {
      const res = await axiosInstance.post<AuthResponse>('/auth/login', payload);
      return res.data;
    },

    async refresh(): Promise<AuthResponse> {
      return performRefresh();
    },

    async logout(): Promise<void> {
      await axiosInstance.post('/auth/logout', {});
    },

    async logoutAll(): Promise<void> {
      await axiosInstance.post('/auth/logout-all', {});
    },

    async me(): Promise<AuthMeResponse> {
      const res = await axiosInstance.get<AuthMeResponse>('/auth/me');
      return res.data;
    },

    async updateProfile(payload: UpdateProfileRequest): Promise<AuthUser> {
      const res = await axiosInstance.patch<AuthUser>('/auth/me', payload);
      return res.data;
    },
  },

  /**
   * Inventory Module (FEFO, Batches, Optimistic Concurrency Control)
   */
  inventory: {
    async getItems(params?: {
      householdId?: string;
      location?: StorageLocation;
      status?: FreshnessStatus | string;
    }): Promise<InventoryItem[]> {
      const queryParams = {
        ...params,
        householdId: resolveHouseholdId(params?.householdId),
      };
      const res = await axiosInstance.get<
        { items: InventoryItem[]; totalCount?: number; householdId?: string } | InventoryItem[]
      >('/inventory/items', { params: queryParams });
      if (res.data && typeof res.data === 'object' && 'items' in res.data && Array.isArray(res.data.items)) {
        return res.data.items;
      }
      if (Array.isArray(res.data)) {
        return res.data;
      }
      return [];
    },

    async getItemById(id: string): Promise<InventoryItem> {
      const res = await axiosInstance.get<InventoryItem>(`/inventory/items/${id}`);
      return res.data;
    },

    async addItem(item: CreateInventoryItemRequest): Promise<InventoryItem> {
      const payload = {
        ...item,
        householdId: resolveHouseholdId(item.householdId),
      };
      const res = await axiosInstance.post<InventoryItem>('/inventory/items', payload);
      return res.data;
    },

    async updateItem(
      id: string,
      request: UpdateInventoryItemRequest,
      etag?: string
    ): Promise<InventoryItem> {
      const config: AxiosRequestConfig = {};
      if (etag) {
        config.headers = { 'If-Match': etag };
      }
      const res = await axiosInstance.patch<InventoryItem>(`/inventory/items/${id}`, request, config);
      return res.data;
    },

    async updateQuantity(
      id: string,
      request: UpdateInventoryItemQuantityRequest,
      etag?: string
    ): Promise<InventoryItem> {
      const config: AxiosRequestConfig = {};
      if (etag) {
        config.headers = { 'If-Match': etag };
      }
      const res = await axiosInstance.patch<InventoryItem>(`/inventory/items/${id}`, request, config);
      return res.data;
    },

    async deleteItem(id: string, reason = 'MANUAL'): Promise<void> {
      await axiosInstance.delete(`/inventory/items/${id}`, {
        params: { reason },
      });
    },
  },

  /**
   * Nutrition and Macronutrient Tracking Module
   */
  nutrition: {
    async getTargets(): Promise<NutritionTargets> {
      const res = await axiosInstance.get<NutritionTargets>('/nutrition/targets');
      return res.data;
    },

    async updateTargets(targets: NutritionTargets): Promise<NutritionTargets> {
      const res = await axiosInstance.put<NutritionTargets>('/nutrition/targets', targets);
      return res.data;
    },

    async getProgress(date?: string): Promise<MacroProgress> {
      const res = await axiosInstance.get<MacroProgress>('/nutrition/progress', {
        params: date ? { date } : undefined,
      });
      return res.data;
    },

    async getHistory(params?: {
      from?: string;
      to?: string;
      householdId?: string;
    }): Promise<NutritionHistoryResponse> {
      const res = await axiosInstance.get<NutritionHistoryResponse>('/nutrition/history', {
        params,
      });
      return res.data;
    },
  },

  /**
   * Meal Logging Module (with Idempotency-Key)
   */
  meals: {
    async logMeal(meal: CreateMealLogRequest, idempotencyKey?: string): Promise<MealLogResponse> {
      const key = idempotencyKey || generateUuid();
      const payload: CreateMealLogRequest & { loggedAt: string } = {
        ...meal,
        loggedAt: meal.loggedAt || new Date().toISOString(),
      };
      const res = await axiosInstance.post<MealLogResponse>('/meals/log', payload, {
        headers: { 'Idempotency-Key': key },
      });
      return res.data;
    },

    async eat(
      householdId: string | undefined,
      payload: EatMealRequest,
      idempotencyKey?: string
    ): Promise<EatMealResponse> {
      const id = resolveHouseholdId(householdId);
      const key = idempotencyKey || generateUuid();
      const res = await axiosInstance.post<EatMealResponse>(
        `/households/${id}/meals/eat`,
        payload,
        { headers: { 'Idempotency-Key': key } }
      );
      return res.data;
    },

    async getMeals(params?: { date?: string }): Promise<MealLog[]> {
      const res = await axiosInstance.get<{ meals: MealLog[] } | MealLog[]>('/meals', { params });
      if (res.data && typeof res.data === 'object' && 'meals' in res.data && Array.isArray(res.data.meals)) {
        return res.data.meals;
      }
      if (Array.isArray(res.data)) {
        return res.data;
      }
      return [];
    },

    async deleteMeal(id: string): Promise<void> {
      await axiosInstance.delete(`/meals/${id}`);
    },
  },

  /**
   * Prepared Dishes Module ("Готові страви")
   */
  preparedDishes: {
    async list(householdId?: string): Promise<PreparedDishListResponse> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.get<PreparedDishListResponse | PreparedDishDto[]>(
        `/households/${id}/prepared-dishes`
      );
      if (Array.isArray(res.data)) {
        return { householdId: id, items: res.data };
      }
      return {
        householdId: res.data?.householdId || id,
        items: Array.isArray(res.data?.items) ? res.data.items : [],
      };
    },

    async get(dishId: string, householdId?: string): Promise<PreparedDishDto> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.get<PreparedDishDto>(
        `/households/${id}/prepared-dishes/${dishId}`
      );
      return res.data;
    },

    async prepare(
      householdId: string | undefined,
      payload: PrepareRecipeRequest,
      idempotencyKey?: string
    ): Promise<PreparedDishDto> {
      const id = resolveHouseholdId(householdId);
      const key = idempotencyKey || generateUuid();
      const res = await axiosInstance.post<PreparedDishDto>(
        `/households/${id}/prepared-dishes`,
        payload,
        { headers: { 'Idempotency-Key': key } }
      );
      return res.data;
    },

    async update(
      householdId: string | undefined,
      dishId: string,
      payload: UpdatePreparedDishRequest
    ): Promise<PreparedDishDto> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.patch<PreparedDishDto>(
        `/households/${id}/prepared-dishes/${dishId}`,
        payload
      );
      return res.data;
    },

    async delete(householdId: string | undefined, dishId: string): Promise<void> {
      const id = resolveHouseholdId(householdId);
      await axiosInstance.delete(`/households/${id}/prepared-dishes/${dishId}`);
    },
  },

  /**
   * Recipes & Smart Recommendations Module
   */
  recipes: {
    async getRecommendations(params?: {
      householdId?: string;
      maxPrepMinutes?: number;
      maxPrepTimeMinutes?: number;
      limit?: number;
    }): Promise<Recipe[]> {
      const queryParams = {
        householdId: resolveHouseholdId(params?.householdId),
        maxPrepTimeMinutes: params?.maxPrepTimeMinutes ?? params?.maxPrepMinutes,
        limit: params?.limit,
      };
      const res = await axiosInstance.get<{ recommendations: Recipe[] } | Recipe[]>(
        '/recipes/recommendations',
        { params: queryParams }
      );
      if (
        res.data &&
        typeof res.data === 'object' &&
        'recommendations' in res.data &&
        Array.isArray(res.data.recommendations)
      ) {
        return res.data.recommendations;
      }
      if (Array.isArray(res.data)) {
        return res.data;
      }
      return [];
    },

    async cookRecipe(
      recipeId: string,
      requestOrKey?:
        | {
            householdId?: string;
            servings?: number;
            mealType?: string;
          }
        | string,
      idempotencyKey?: string
    ): Promise<CookRecipeResponsePayload> {
      const isKey = typeof requestOrKey === 'string';
      const key = (isKey ? requestOrKey : idempotencyKey) || generateUuid();
      const reqObj = (!isKey && typeof requestOrKey === 'object' ? requestOrKey : {}) as {
        householdId?: string;
        servings?: number;
        mealType?: string;
      };
      const payload: CookRecipeRequestPayload = {
        householdId: resolveHouseholdId(reqObj.householdId),
        servings: reqObj.servings ?? 1,
        mealType: reqObj.mealType || 'Dinner',
      };
      const res = await axiosInstance.post<CookRecipeResponsePayload>(
        `/recipes/${recipeId}/cook`,
        payload,
        { headers: { 'Idempotency-Key': key } }
      );
      return {
        ...res.data,
        mealType: res.data.mealType || payload.mealType || 'Dinner',
      };
    },
  },

  /**
   * Products & Barcode Lookup
   */
  products: {
    async list(params?: {
      query?: string;
      sort?: ProductSortBy;
      limit?: number;
      offset?: number;
    }): Promise<ProductListResponse> {
      const res = await axiosInstance.get<ProductListResponse | ProductCatalogItem[]>(
        '/products',
        { params }
      );
      if (Array.isArray(res.data)) {
        return { totalCount: res.data.length, items: res.data };
      }
      return {
        totalCount: res.data?.totalCount ?? res.data?.items?.length ?? 0,
        items: Array.isArray(res.data?.items) ? res.data.items : [],
      };
    },

    async getById(id: string): Promise<ProductCatalogItem> {
      const res = await axiosInstance.get<ProductCatalogItem>(`/products/${id}`);
      return res.data;
    },

    async search(query: string, limit = 10): Promise<ProductCatalogItem[]> {
      if (!query || !query.trim()) return [];
      const clean = query.trim();
      const res = await axiosInstance.get<ProductCatalogItem[] | { products?: ProductCatalogItem[] }>(
        '/products/search',
        { params: { query: clean, limit } }
      );
      if (Array.isArray(res.data)) return res.data;
      if (res.data && typeof res.data === 'object' && Array.isArray(res.data.products)) {
        return res.data.products;
      }
      return [];
    },

    async create(payload: CreateProductRequest): Promise<ProductCatalogItem> {
      const res = await axiosInstance.post<ProductCatalogItem>('/products', payload);
      return res.data;
    },

    async update(id: string, payload: UpdateProductRequest): Promise<ProductCatalogItem> {
      const res = await axiosInstance.put<ProductCatalogItem>(`/products/${id}`, payload);
      return res.data;
    },

    async delete(id: string): Promise<void> {
      await axiosInstance.delete(`/products/${id}`);
    },

    async getByBarcode(barcode: string): Promise<ProductBarcodeDetailsResponse> {
      const res = await axiosInstance.get<ProductBarcodeDetailsResponse>(`/products/barcode/${barcode}`);
      return res.data;
    },
  },

  /**
   * Shopping List Module
   */
  shoppingList: {
    async getItems(householdId?: string): Promise<ShoppingListItem[]> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.get<
        { items: ShoppingListItem[]; householdId?: string; serverTimestamp?: string } | ShoppingListItem[]
      >(`/households/${id}/shopping-list`);
      if (res.data && typeof res.data === 'object' && 'items' in res.data && Array.isArray(res.data.items)) {
        return res.data.items;
      }
      if (Array.isArray(res.data)) {
        return res.data;
      }
      return [];
    },

    async syncWithMeta(
      householdId: string,
      request:
        | {
            lastSyncTimestamp?: string;
            clientChanges?: ShoppingListClientChangePayload[];
          }
        | ShoppingListItem[]
    ): Promise<ShoppingListSyncResponsePayload> {
      const id = resolveHouseholdId(householdId);
      const payload = buildShoppingSyncPayload(request);
      const res = await axiosInstance.post<ShoppingListSyncResponsePayload | ShoppingListItem[]>(
        `/households/${id}/shopping-list/sync`,
        payload
      );

      if (Array.isArray(res.data)) {
        return {
          householdId: id,
          serverTimestamp: new Date().toISOString(),
          items: res.data,
        };
      }
      return {
        householdId: res.data?.householdId || id,
        serverTimestamp: res.data?.serverTimestamp || new Date().toISOString(),
        items: Array.isArray(res.data?.items) ? res.data.items : [],
      };
    },

    async sync(
      householdId: string,
      request:
        | {
            lastSyncTimestamp?: string;
            clientChanges?: ShoppingListClientChangePayload[];
          }
        | ShoppingListItem[]
    ): Promise<ShoppingListItem[]> {
      const result = await this.syncWithMeta(householdId, request);
      return result.items;
    },

    async deleteItem(householdId: string, itemId: string): Promise<void> {
      const id = resolveHouseholdId(householdId);
      await axiosInstance.delete(`/households/${id}/shopping-list/items/${itemId}`);
    },

    async clearPurchased(householdId: string): Promise<void> {
      const id = resolveHouseholdId(householdId);
      await axiosInstance.delete(`/households/${id}/shopping-list/purchased`);
    },

    async transferToInventory(
      householdId: string,
      request?: TransferShoppingListRequestPayload
    ): Promise<TransferShoppingListResponsePayload> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.post<TransferShoppingListResponsePayload>(
        `/households/${id}/shopping-list/transfer-to-inventory`,
        request || {}
      );
      return res.data;
    },

    async analyzeReceipt(
      householdId: string,
      images: File[]
    ): Promise<ReceiptAnalyzeResponse> {
      const id = resolveHouseholdId(householdId);
      const formData = new FormData();
      images.forEach((img) => {
        formData.append('images', img, img.name);
      });
      const res = await axiosInstance.post<ReceiptAnalyzeResponse>(
        `/households/${id}/shopping-list/receipt/analyze`,
        formData,
        {
          timeout: 60000,
          headers: {
            'Content-Type': undefined,
          },
        }
      );
      return res.data;
    },

    async commitReceipt(
      householdId: string,
      request: ReceiptCommitRequest,
      idempotencyKey?: string
    ): Promise<ReceiptCommitResponse> {
      const id = resolveHouseholdId(householdId);
      const res = await axiosInstance.post<ReceiptCommitResponse>(
        `/households/${id}/shopping-list/receipt/commit`,
        request,
        {
          timeout: 30000,
          headers: {
            'Idempotency-Key': idempotencyKey || generateUuid(),
          },
        }
      );
      return res.data;
    },
  },

  /**
   * Gemini Vision AI Module
   */
  ai: {
    async analyzeMealPhoto(
      image: File,
      hint?: string
    ): Promise<MealPhotoAnalysisResponse> {
      const formData = new FormData();
      formData.append('image', image, image.name);
      if (hint && hint.trim()) {
        formData.append('hint', hint.trim());
      }
      const res = await axiosInstance.post<MealPhotoAnalysisResponse>(
        '/ai/meals/analyze-photo',
        formData,
        {
          timeout: 50000,
          headers: {
            'Content-Type': undefined,
          },
        }
      );
      return res.data;
    },
  },

  /**
   * Households & RBAC Management Module
   */
  households: {
    async list(): Promise<HouseholdSummary[]> {
      const res = await axiosInstance.get<HouseholdSummary[]>('/households');
      return res.data;
    },

    async get(id: string): Promise<HouseholdSummary> {
      const res = await axiosInstance.get<HouseholdSummary>(`/households/${id}`);
      return res.data;
    },

    async create(name: string): Promise<HouseholdSummary> {
      const res = await axiosInstance.post<HouseholdSummary>('/households', { name });
      return res.data;
    },

    async update(id: string, name: string): Promise<HouseholdSummary> {
      const res = await axiosInstance.patch<HouseholdSummary>(`/households/${id}`, { name });
      return res.data;
    },

    async remove(id: string): Promise<void> {
      await axiosInstance.delete(`/households/${id}`);
    },

    async join(inviteCode: string): Promise<HouseholdSummary> {
      const res = await axiosInstance.post<HouseholdSummary>('/households/join', { inviteCode });
      return res.data;
    },

    async regenerateInviteCode(id: string): Promise<HouseholdSummary> {
      const res = await axiosInstance.post<HouseholdSummary>(`/households/${id}/invite-code/regenerate`, {});
      return res.data;
    },

    async getMembers(householdId: string): Promise<HouseholdMember[]> {
      const res = await axiosInstance.get<HouseholdMember[]>(`/households/${householdId}/members`);
      return res.data;
    },

    async updateMemberRole(
      householdId: string,
      memberUserId: string,
      role: string
    ): Promise<HouseholdMember> {
      const res = await axiosInstance.patch<HouseholdMember>(
        `/households/${householdId}/members/${memberUserId}`,
        { role }
      );
      return res.data;
    },

    async removeMember(householdId: string, memberUserId: string): Promise<void> {
      await axiosInstance.delete(`/households/${householdId}/members/${memberUserId}`);
    },

    // Legacy aliases preserved for existing callers
    async getHouseholds(): Promise<HouseholdSummary[]> {
      return this.list();
    },

    async getHouseholdById(id: string): Promise<HouseholdSummary> {
      return this.get(id);
    },

    async joinHousehold(inviteCode: string): Promise<HouseholdSummary> {
      return this.join(inviteCode);
    },
  },
};

export async function deleteProduct(id: string): Promise<void> {
  return ediensApi.products.delete(id);
}

export default ediensApi;
