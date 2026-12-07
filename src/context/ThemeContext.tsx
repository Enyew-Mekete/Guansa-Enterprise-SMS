import React, {createContext, useContext, useEffect, useState} from 'react';

export interface ThemeSettings {
  mode: 'light' | 'dark';
  primaryColor: string;
  backgroundColor: string;
  textColor: string;
  buttonColor: string;
  headingColor: string;
  cardBorderColor: string;
  cardBorderDisplay: 'hairline' | 'accent' | 'elevated';
  cardBgColor: string;
  tableBorderColor: string;
  tableHeaderTextColor: string;
  sidebarBgColor: string;
  sidebarTextColor: string;
}

const DEFAULT_PRIMARY = '#2563EB';

const DEFAULT_THEME: ThemeSettings = {
  mode: 'light',
  primaryColor: DEFAULT_PRIMARY,
  backgroundColor: '',
  textColor: '',
  buttonColor: '',
  headingColor: '',
  cardBorderColor: '',
  cardBorderDisplay: 'hairline',
  cardBgColor: '',
  tableBorderColor: '',
  tableHeaderTextColor: '',
  sidebarBgColor: '',
  sidebarTextColor: '',
};

const STORAGE_KEY = 'guansa_maed_theme';

interface ThemeContextValue {
  theme: ThemeSettings;
  setMode: (mode: 'light' | 'dark') => void;
  toggleMode: () => void;
  updateThemeColors: (partial: Partial<ThemeSettings>) => void;
  resetTheme: () => void;
  applyServerTheme: (serverTheme?: Partial<ThemeSettings>) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function normalizePrimary(color?: string): string {
  if (!color || color.toUpperCase() === '#0787F5') return DEFAULT_PRIMARY;
  return color;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(37, 99, 235, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const ThemeProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [theme, setTheme] = useState<ThemeSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<ThemeSettings>;
        return {
          ...DEFAULT_THEME,
          ...parsed,
          primaryColor: normalizePrimary(parsed.primaryColor),
        };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_THEME;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme.mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    const primary = normalizePrimary(theme.primaryColor);
    const btn = theme.buttonColor || primary;
    const heading = theme.headingColor || primary;
    const cardBorderLight =
      theme.cardBorderColor ||
      (theme.cardBorderDisplay === 'accent' ? hexToRgba(primary, 0.35) : '#E2E8F0');
    const cardBorderDark =
      theme.cardBorderColor ||
      (theme.cardBorderDisplay === 'accent' ? hexToRgba(primary, 0.45) : '#1E293B');
    const cardBorderWidth =
      theme.cardBorderDisplay === 'accent' ? '1.5px' : '1px';
    const cardShadow =
      theme.cardBorderDisplay === 'elevated'
        ? '0 10px 25px -5px rgba(15, 23, 42, 0.08), 0 4px 10px -2px rgba(15, 23, 42, 0.04)'
        : '0 1px 3px 0 rgba(15, 23, 42, 0.05), 0 1px 2px -1px rgba(15, 23, 42, 0.04)';
    const cardBg = theme.cardBgColor || (theme.mode === 'dark' ? '#0F172A' : '#FFFFFF');
    const tableBorder =
      theme.tableBorderColor || (theme.mode === 'dark' ? '#334155' : '#E2E8F0');
    const tableRowBorder =
      theme.tableBorderColor || (theme.mode === 'dark' ? '#1E293B' : '#F1F5F9');
    const tableHeaderText =
      theme.tableHeaderTextColor ||
      (theme.mode === 'dark' ? '#CBD5E1' : '#475569');

    root.style.setProperty('--brand-primary', primary);
    root.style.setProperty('--brand-primary-soft', hexToRgba(primary, 0.1));
    root.style.setProperty('--brand-btn', btn);
    root.style.setProperty('--brand-heading', heading);
    root.style.setProperty('--brand-card-border', cardBorderLight);
    root.style.setProperty('--brand-card-border-dark', cardBorderDark);
    root.style.setProperty('--erp-card-border-width', cardBorderWidth);
    root.style.setProperty('--brand-card-bg', cardBg);
    root.style.setProperty('--brand-card-shadow', cardShadow);
    root.style.setProperty('--brand-table-border', tableBorder);
    root.style.setProperty('--brand-table-row-border', tableRowBorder);
    root.style.setProperty('--brand-table-header-text', tableHeaderText);
    root.style.setProperty('--sidebar-bg', theme.sidebarBgColor || '');
    root.style.setProperty('--sidebar-text', theme.sidebarTextColor || '');

    if (theme.backgroundColor) {
      document.body.style.backgroundColor = theme.backgroundColor;
    } else {
      document.body.style.backgroundColor = '';
    }
    if (
      theme.textColor &&
      !(theme.mode === 'dark' && theme.textColor.trim().toUpperCase() === '#0F172A')
    ) {
      document.body.style.color = theme.textColor;
    } else {
      document.body.style.color = '';
    }

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  const setMode = (mode: 'light' | 'dark') =>
    setTheme((prev) => ({...prev, mode}));

  const toggleMode = () =>
    setTheme((prev) => ({...prev, mode: prev.mode === 'dark' ? 'light' : 'dark'}));

  const updateThemeColors = (partial: Partial<ThemeSettings>) =>
    setTheme((prev) => ({...prev, ...partial}));

  const resetTheme = () => setTheme(DEFAULT_THEME);

  const applyServerTheme = (serverTheme?: Partial<ThemeSettings>) => {
    if (!serverTheme) return;
    setTheme((prev) => ({
      ...prev,
      primaryColor: normalizePrimary(serverTheme.primaryColor) || prev.primaryColor,
      backgroundColor: serverTheme.backgroundColor ?? prev.backgroundColor,
      textColor: serverTheme.textColor ?? prev.textColor,
      buttonColor: serverTheme.buttonColor ?? prev.buttonColor,
      headingColor: serverTheme.headingColor ?? prev.headingColor,
      cardBorderColor: serverTheme.cardBorderColor ?? prev.cardBorderColor,
      cardBorderDisplay: serverTheme.cardBorderDisplay ?? prev.cardBorderDisplay,
      cardBgColor: serverTheme.cardBgColor ?? prev.cardBgColor,
      tableBorderColor: serverTheme.tableBorderColor ?? prev.tableBorderColor,
      tableHeaderTextColor: serverTheme.tableHeaderTextColor ?? prev.tableHeaderTextColor,
      sidebarBgColor: serverTheme.sidebarBgColor ?? prev.sidebarBgColor,
      sidebarTextColor: serverTheme.sidebarTextColor ?? prev.sidebarTextColor,
    }));
  };

  return (
    <ThemeContext.Provider
      value={{theme, setMode, toggleMode, updateThemeColors, resetTheme, applyServerTheme}}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
