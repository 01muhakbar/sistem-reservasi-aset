'use client';
import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiUrl } from '@/utils/api';

interface BrandingSettings {
  brand_primary: string;
  brand_secondary: string;
  brand_logo?: string;
}

interface BrandingContextType {
  settings: BrandingSettings;
  updateSettings: (newSettings: Partial<BrandingSettings>) => void;
  isLoading: boolean;
}

const defaultSettings: BrandingSettings = {
  brand_primary: 'Baruga',
  brand_secondary: 'Reserve',
};

const BrandingContext = createContext<BrandingContextType>({
  settings: defaultSettings,
  updateSettings: () => {},
  isLoading: true,
});

export const BrandingProvider = ({ children }: { children: React.ReactNode }) => {
  const [settings, setSettings] = useState<BrandingSettings>(defaultSettings);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch(apiUrl('/api/settings'), { cache: 'no-store' })
      .then(res => res.json())
      .then(data => {
        if (data.data) {
          setSettings({ ...defaultSettings, ...data.data });
        }
      })
      .catch(err => console.error('Failed to load branding:', err))
      .finally(() => setIsLoading(false));
  }, []);

  const updateSettings = (newSettings: Partial<BrandingSettings>) => {
    setSettings(prev => ({ ...prev, ...newSettings }));
  };

  return (
    <BrandingContext.Provider value={{ settings, updateSettings, isLoading }}>
      {children}
    </BrandingContext.Provider>
  );
};

export const useBranding = () => useContext(BrandingContext);
