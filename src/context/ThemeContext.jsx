import React, { createContext, useContext, useEffect, useState } from 'react';

const ThemeContext = createContext();

export function ThemeProvider({ children }) {
  const [darkMode, setDarkMode] = useState(() => {
    try {
      const saved = localStorage.getItem('aia_theme_mode');
      if (saved !== null) return JSON.parse(saved);
    } catch {
      /* ignore Safari storage errors */
    }
    return false; // Default to crisp Light Mode
  });

  useEffect(() => {
    try {
      localStorage.setItem('aia_theme_mode', JSON.stringify(darkMode));
    } catch {
      /* ignore */
    }
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    // Keep PWA / mobile browser status bar synced to pure black in dark mode
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && !window.location.pathname.startsWith('/admin')) {
      meta.setAttribute('content', darkMode ? '#000000' : '#f8f8f9');
    }
  }, [darkMode]);

  const toggleTheme = () => setDarkMode((prev) => !prev);

  return (
    <ThemeContext.Provider value={{ darkMode, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
