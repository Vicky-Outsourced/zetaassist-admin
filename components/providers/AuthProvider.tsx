'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setInMemoryAuthToken } from '@/lib/api-client';
import type { PublicAdminUser } from '@/types';

interface AuthStatusResponse {
  authenticated: boolean;
  user: PublicAdminUser | null;
  bootstrapRequired: boolean;
  envConfigured: boolean;
}

interface AuthLoginResponse {
  user: PublicAdminUser;
  token: string;
  expiresAt: string;
}

interface AuthContextValue {
  user: PublicAdminUser | null;
  loading: boolean;
  bootstrapRequired: boolean;
  envConfigured: boolean;
  refreshAuth: () => Promise<void>;
  login: (email: string, password: string) => Promise<PublicAdminUser>;
  bootstrapSuperAdmin: (name: string, email: string, password: string) => Promise<PublicAdminUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicAdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiFetch<AuthStatusResponse>('/api/v1/admin/auth/status');
      setUser(data.authenticated ? data.user : null);
      setBootstrapRequired(data.bootstrapRequired);
      setEnvConfigured(data.envConfigured);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshAuth();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshAuth]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiFetch<AuthLoginResponse>('/api/v1/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setInMemoryAuthToken(data.token);
    setUser(data.user);
    setBootstrapRequired(false);
    return data.user;
  }, []);

  const bootstrapSuperAdmin = useCallback(
    async (name: string, email: string, password: string) => {
      const data = await apiFetch<AuthLoginResponse>('/api/v1/admin/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });
      setInMemoryAuthToken(data.token);
      setUser(data.user);
      setBootstrapRequired(false);
      return data.user;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/v1/admin/auth/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless of network status
    } finally {
      setInMemoryAuthToken(null);
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        bootstrapRequired,
        envConfigured,
        refreshAuth,
        login,
        bootstrapSuperAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
