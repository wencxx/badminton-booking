import React, { createContext, useContext, useEffect, useState } from 'react';
import { api, type User } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  timezone: string;
  tzAbbr: string;
  todayYmd: string;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  user: null,
  loading: true,
  timezone: 'Asia/Manila',
  tzAbbr: 'PHT',
  todayYmd: new Date().toISOString().slice(0, 10),
  refresh: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [timezone, setTimezone] = useState('Asia/Manila');
  const [tzAbbr, setTzAbbr] = useState('PHT');
  const [todayYmd, setTodayYmd] = useState(new Date().toISOString().slice(0, 10));

  const refresh = async () => {
    try {
      const data = await api<{ user: User | null; timezone: string; tzAbbr: string; todayYmd: string }>('/api/auth/me');
      setUser(data.user);
      setTimezone(data.timezone);
      setTzAbbr(data.tzAbbr);
      setTodayYmd(data.todayYmd);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, timezone, tzAbbr, todayYmd, refresh, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
