import { create } from 'zustand';
import { authApi } from '../services/api';

const useAuthStore = create((set, get) => ({
  user:  JSON.parse(localStorage.getItem('dp_user') || 'null'),
  token: localStorage.getItem('dp_token') || null,
  loading: false,
  error: null,

  login: async (credentials) => {
    set({ loading: true, error: null });
    try {
      const data = await authApi.login(credentials);
      localStorage.setItem('dp_token', data.token);
      localStorage.setItem('dp_user', JSON.stringify(data.user));
      set({ user: data.user, token: data.token, loading: false });
      return data;
    } catch (err) {
      set({ error: err.message, loading: false });
      throw err;
    }
  },

  signup: async (credentials) => {
    set({ loading: true, error: null });
    try {
      const data = await authApi.signup(credentials);
      localStorage.setItem('dp_token', data.token);
      localStorage.setItem('dp_user', JSON.stringify(data.user));
      set({ user: data.user, token: data.token, loading: false });
      return data;
    } catch (err) {
      set({ error: err.message, loading: false });
      throw err;
    }
  },

  logout: () => {
    localStorage.removeItem('dp_token');
    localStorage.removeItem('dp_user');
    set({ user: null, token: null });
  },

  isAuthenticated: () => !!get().token,
}));

export default useAuthStore;
