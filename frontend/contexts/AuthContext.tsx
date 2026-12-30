'use client';
import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { apiUrl } from '@/utils/api';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  department_or_faculty?: string | null;
  kyc_status: string;
};

type AuthContextType = {
  user: User | null;
  login: (userData: User) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
  isAuthenticated: boolean;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  const fetchMe = useCallback(async (): Promise<void> => {
    for (let attempt = 0; attempt <= 1; attempt++) {
      try {
        const res = await fetch(apiUrl('/api/auth/me'), {
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setUser(data.data || null);
          return;
        }
        if (res.status === 401 || res.status === 403) {
          setUser(null);
          return;
        }
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        return;
      } catch (err) {
        if (attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        console.error('Failed to fetch user session', err);
      }
    }
  }, []);

  useEffect(() => {
    void fetchMe().finally(() => setMounted(true));
  }, [fetchMe]);

  // Realtime cross-tab login/logout synchronization
  useEffect(() => {
    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'auth') {
        void fetchMe();
      }
    });
    return unsubscribe;
  }, [fetchMe]);

  const refreshUser = useCallback(async () => {
    await fetchMe();
  }, [fetchMe]);

  const login = useCallback((userData: User) => {
    setUser(userData);
    emitRealtimeSync('auth');
  }, []);

  const logout = useCallback(async () => {
    const isStaff = !!user?.role && ['kasubdit', 'pengelola', 'it_admin', 'auditor'].includes(user.role);
    try {
      await fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'include',
      });
    } catch (err) {
      console.error(err);
    }
    setUser(null);
    emitRealtimeSync('auth');
    window.location.href = isStaff ? '/staff/login' : '/login';
  }, [user]);

  if (!mounted) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, refreshUser, isAuthenticated: !!user }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
