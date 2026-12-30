'use client';
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiUrl } from '@/utils/api';
import { emitRealtimeSync, subscribeRealtimeSync } from '@/utils/realtimeSync';

interface BrandingSettings {
  brand_primary: string;
  brand_secondary: string;
  brand_logo?: string;
}

interface BrandingContextType {
  settings: BrandingSettings;
  updateSettings: (newSettings: Partial<BrandingSettings>) => void;
  refreshBranding: () => Promise<void>;
  isLoading: boolean;
}

const defaultSettings: BrandingSettings = {
  brand_primary: 'Baruga',
  brand_secondary: 'Reserve',
};

const BrandingContext = createContext<BrandingContextType>({
  settings: defaultSettings,
  updateSettings: () => {},
  refreshBranding: async () => {},
  isLoading: true,
});

export const BrandingProvider = ({ children }: { children: React.ReactNode }) => {
  const [settings, setSettings] = useState<BrandingSettings>(defaultSettings);
  const [isLoading, setIsLoading] = useState(true);

  const fetchBranding = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/settings'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.data) {
        setSettings({ ...defaultSettings, ...data.data });
      }
    } catch (err) {
      console.error('Failed to load branding:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchBranding();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchBranding();
      }
    };
    const handleFocus = () => {
      void fetchBranding();
    };

    const unsubscribe = subscribeRealtimeSync((topic) => {
      if (topic === 'branding' || topic === 'all') {
        void fetchBranding();
      }
    });

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [fetchBranding]);

  useEffect(() => {
    if (typeof document === 'undefined' || isLoading) return;
    const brandName = [settings.brand_primary, settings.brand_secondary]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join(' ');
    if (brandName) {
      document.title = `Sistem Reservasi Aset | ${brandName}`;
    }
  }, [settings.brand_primary, settings.brand_secondary, isLoading]);

  const updateSettings = useCallback((newSettings: Partial<BrandingSettings>) => {
    setSettings(prev => ({ ...prev, ...newSettings }));
    emitRealtimeSync('branding');
  }, []);

  return (
    <BrandingContext.Provider value={{ settings, updateSettings, refreshBranding: fetchBranding, isLoading }}>
      {children}
    </BrandingContext.Provider>
  );
};

export const useBranding = () => useContext(BrandingContext);
