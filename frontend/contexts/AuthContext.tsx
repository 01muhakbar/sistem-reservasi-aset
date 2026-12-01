'use client';
import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { apiUrl } from '@/utils/api';

type User = {
  id: string;
  name: string;
  email: string;
  role: string;
  kyc_status: string;
};

type AuthContextType = {
  user: User | null;
  login: (userData: User) => void;
  logout: () => void;
  isAuthenticated: boolean;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // Load from HttpOnly Cookie by hitting /api/auth/me (retry once on transient 502/503/network hiccup)
    const fetchMe = async (attempt = 0): Promise<void> => {
      try {
        const res = await fetch(apiUrl('/api/auth/me'), {
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          setUser(data.data);
          return;
        }
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          return fetchMe(attempt + 1);
        }
      } catch (err) {
        if (attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          return fetchMe(attempt + 1);
        }
        console.error('Failed to fetch user session', err);
      } finally {
        if (attempt === 0 || mounted) {
          // handled below after await
        }
      }
    };

    fetchMe().finally(() => setMounted(true));
  }, []);

  const login = (userData: User) => {
    setUser(userData);
  };

  const logout = async () => {
    const isStaff = !!user?.role && ['kasubdit', 'pengelola', 'it_admin', 'auditor'].includes(user.role);
    try {
      await fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'include'
      });
    } catch (err) {
      console.error(err);
    }
    setUser(null);
    window.location.href = isStaff ? '/staff/login' : '/login';
  };

  if (!mounted) return <div className="min-h-screen bg-slate-950 flex items-center justify-center"><div className="w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div></div>;

  return (
    <AuthContext.Provider value={{ user, login, logout, isAuthenticated: !!user }}>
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
