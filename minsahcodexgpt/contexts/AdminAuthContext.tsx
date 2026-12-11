'use client';

import { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import {
  ADMIN_PERMISSIONS,
  ROLE_PERMISSIONS,
} from '@/lib/auth/admin-permissions';

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'STAFF';
  avatar?: string;
  permissions: string[];
  lastLogin?: Date;
}

export interface AdminLoginOptions {
  totpCode?: string;
  challengeToken?: string;
}

export interface AdminLoginResult {
  success: boolean;
  requiresTwoFactor?: boolean;
  challengeToken?: string;
  error?: string;
}

interface AdminAuthContextType {
  user: AdminUser | null;
  login: (email: string, password: string, options?: AdminLoginOptions) => Promise<AdminLoginResult>;
  logout: () => Promise<void>;
  isLoading: boolean;
  hasPermission: (permission: string) => boolean;
  refreshAuth: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(undefined);

export const PERMISSIONS = ADMIN_PERMISSIONS;

function ensureAdminCsrfFetchBridge() {
  if (typeof window === 'undefined') return;
  const win = window as unknown as { __minsahAdminCsrfBridge?: boolean };
  if (win.__minsahAdminCsrfBridge) return;
  win.__minsahAdminCsrfBridge = true;

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      if (window.location.pathname.startsWith('/admin')) {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const resolved = new URL(rawUrl, window.location.origin);
        if (
          resolved.origin === window.location.origin &&
          resolved.pathname.startsWith('/api/admin/')
        ) {
          const method = (
            init?.method ||
            (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') ||
            'GET'
          ).toUpperCase();
          if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
            const headers = new Headers(
              init?.headers ??
                (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined)
            );
            if (!headers.has('X-Admin-Request')) {
              headers.set('X-Admin-Request', '1');
            }
            return nativeFetch(input, {
              ...init,
              headers,
              credentials: init?.credentials ?? 'include',
            });
          }
        }
      }
    } catch {
      // Fall through safely for non-standard requests
    }
    return nativeFetch(input, init);
  };
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  ensureAdminCsrfFetchBridge();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Fetch current user from API
  const fetchCurrentUser = useCallback(async (): Promise<AdminUser | null> => {
    try {
      const response = await fetch('/api/admin/auth/me', {
        method: 'GET',
        credentials: 'include',
      });

      if (!response.ok) {
        if (response.status === 401) {
          // Try to refresh the token
          const refreshResponse = await fetch('/api/admin/auth/refresh', {
            method: 'POST',
            credentials: 'include',
          });

          if (refreshResponse.ok) {
            const refreshData = await refreshResponse.json();
            return {
              ...refreshData.user,
              permissions: ROLE_PERMISSIONS[refreshData.user.role] || [],
            };
          }
        }
        return null;
      }

      const data = await response.json();
      return {
        ...data.user,
        permissions: data.user.permissions || ROLE_PERMISSIONS[data.user.role] || [],
        lastLogin: data.user.lastLogin ? new Date(data.user.lastLogin) : undefined,
      };
    } catch (error) {
      console.error('Error fetching current user:', error);
      return null;
    }
  }, []);

  // Check authentication on mount
  useEffect(() => {
    const checkAuth = async () => {
      setIsLoading(true);
      const currentUser = await fetchCurrentUser();
      setUser(currentUser);
      setIsLoading(false);
    };

    checkAuth();
  }, [fetchCurrentUser]);

  // Refresh authentication
  const refreshAuth = useCallback(async () => {
    const currentUser = await fetchCurrentUser();
    setUser(currentUser);
  }, [fetchCurrentUser]);

  // Login function (supports password + TOTP 2FA challenge)
  const login = async (
    email: string,
    password: string,
    options?: AdminLoginOptions,
  ): Promise<AdminLoginResult> => {
    setIsLoading(true);

    try {
      const payload = options?.challengeToken
        ? {
            challengeToken: options.challengeToken,
            totpCode: options.totpCode ?? '',
          }
        : {
            email,
            password,
            ...(options?.totpCode ? { totpCode: options.totpCode } : {}),
          };

      const response = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      let data: any = null;
      try {
        data = await response.json();
      } catch {
        if (!response.ok) {
          setIsLoading(false);
          return {
            success: false,
            error: `Server error (${response.status}). Please check server logs.`,
          };
        }
      }

      if (response.ok && data?.requiresTwoFactor && data?.challengeToken) {
        setIsLoading(false);
        return {
          success: false,
          requiresTwoFactor: true,
          challengeToken: String(data.challengeToken),
        };
      }

      if (!response.ok) {
        setIsLoading(false);
        return {
          success: false,
          requiresTwoFactor: Boolean(data?.requiresTwoFactor),
          error: data?.error || 'Login failed',
        };
      }

      // Set user with permissions
      const loggedInUser: AdminUser = {
        ...data.user,
        permissions: ROLE_PERMISSIONS[data.user.role] || [],
        lastLogin: new Date(),
      };

      setUser(loggedInUser);
      setIsLoading(false);

      return { success: true };
    } catch (error) {
      console.error('Login error:', error);
      setIsLoading(false);
      return {
        success: false,
        error: 'Network error. Please ensure the server is running and try again.',
      };
    }
  };

  // Logout function
  const logout = async () => {
    try {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      setUser(null);
    }
  };

  // Check if user has permission
  const hasPermission = useCallback((permission: string): boolean => {
    if (!user) return false;
    return user.permissions.includes(permission);
  }, [user]);

  const value = {
    user,
    login,
    logout,
    isLoading,
    hasPermission,
    refreshAuth,
  };

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth() {
  const context = useContext(AdminAuthContext);
  if (context === undefined) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return context;
}
