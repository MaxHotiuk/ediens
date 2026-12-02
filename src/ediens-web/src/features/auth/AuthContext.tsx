import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ediensApi,
  setActiveHouseholdId as setClientActiveHouseholdId,
  setAuthToken,
} from '../../api/client';
import { ErrorListeners } from '../../api/errorHandler';
import {
  AuthResponse,
  AuthUser,
  HouseholdSummary,
  LoginRequest,
  RegisterRequest,
  UpdateProfileRequest,
} from '../../types/api';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  households: HouseholdSummary[];
  activeHousehold: HouseholdSummary | null;
  activeHouseholdId: string;
  setActiveHouseholdId: (id: string) => void;
  refreshHouseholds: () => Promise<HouseholdSummary[]>;
  login: (payload: LoginRequest) => Promise<AuthResponse>;
  register: (payload: RegisterRequest) => Promise<AuthResponse>;
  updateProfile: (payload: UpdateProfileRequest) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [households, setHouseholds] = useState<HouseholdSummary[]>([]);
  const [activeHouseholdId, setActiveHouseholdIdState] = useState<string>('');

  const clearAuthState = useCallback(() => {
    setAuthToken(null);
    setClientActiveHouseholdId('');
    setUser(null);
    setHouseholds([]);
    setActiveHouseholdIdState('');
    setStatus('unauthenticated');
  }, []);

  const applyAuthSession = useCallback((auth: AuthResponse) => {
    setAuthToken(auth.accessToken);
    setUser(auth.user);
    const list = Array.isArray(auth.households) ? auth.households : [];
    setHouseholds(list);

    setActiveHouseholdIdState((prevId) => {
      const nextId =
        prevId && list.some((h) => h.id === prevId) ? prevId : list[0]?.id ?? '';
      setClientActiveHouseholdId(nextId);
      return nextId;
    });

    setStatus('authenticated');
  }, []);

  // Silent session hydration on app mount via HttpOnly refresh cookie
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const auth = await ediensApi.auth.refresh();
        if (!cancelled) {
          applyAuthSession(auth);
        }
      } catch {
        if (!cancelled) {
          clearAuthState();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyAuthSession, clearAuthState]);

  // Transition cleanly to unauthenticated if refresh fails during active session
  useEffect(() => {
    return ErrorListeners.onSessionExpired(() => {
      clearAuthState();
    });
  }, [clearAuthState]);

  const setActiveHouseholdId = useCallback((id: string) => {
    setClientActiveHouseholdId(id);
    setActiveHouseholdIdState(id);
  }, []);

  const refreshHouseholds = useCallback(async (): Promise<HouseholdSummary[]> => {
    const list = await ediensApi.households.list();
    setHouseholds(list);
    setActiveHouseholdIdState((prevId) => {
      const nextId =
        prevId && list.some((h) => h.id === prevId) ? prevId : list[0]?.id ?? '';
      setClientActiveHouseholdId(nextId);
      return nextId;
    });
    return list;
  }, []);

  const login = useCallback(
    async (payload: LoginRequest): Promise<AuthResponse> => {
      const auth = await ediensApi.auth.login(payload);
      applyAuthSession(auth);
      return auth;
    },
    [applyAuthSession]
  );

  const register = useCallback(
    async (payload: RegisterRequest): Promise<AuthResponse> => {
      const auth = await ediensApi.auth.register(payload);
      applyAuthSession(auth);
      return auth;
    },
    [applyAuthSession]
  );

  const updateProfile = useCallback(
    async (payload: UpdateProfileRequest): Promise<AuthUser> => {
      const updatedUser = await ediensApi.auth.updateProfile(payload);
      setUser(updatedUser);
      return updatedUser;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await ediensApi.auth.logout();
    } catch {
      // Clear client session state even if server/cookie was already invalidated
    } finally {
      clearAuthState();
    }
  }, [clearAuthState]);

  const activeHousehold = useMemo(
    () => households.find((h) => h.id === activeHouseholdId) ?? households[0] ?? null,
    [households, activeHouseholdId]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      households,
      activeHousehold,
      activeHouseholdId,
      setActiveHouseholdId,
      refreshHouseholds,
      login,
      register,
      updateProfile,
      logout,
    }),
    [
      status,
      user,
      households,
      activeHousehold,
      activeHouseholdId,
      setActiveHouseholdId,
      refreshHouseholds,
      login,
      register,
      updateProfile,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
