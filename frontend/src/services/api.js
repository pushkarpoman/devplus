import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('dp_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res.data,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('dp_token');
      localStorage.removeItem('dp_user');
      window.location.href = '/login';
    }
    const message = err.response?.data?.error || err.message || 'Something went wrong';
    return Promise.reject(new Error(message));
  }
);

export const authApi = {
  signup: (data) => api.post('/auth/signup', data),
  login:  (data) => api.post('/auth/login', data),
  getMe:  ()     => api.get('/auth/me'),
};

export const reposApi = {
  list:       ()     => api.get('/repos'),
  get:        (id)   => api.get(`/repos/${id}`),
  add:        (data) => api.post('/repos', data),
  reanalyze:  (id)   => api.post(`/repos/${id}/analyze`),
  delete:     (id)   => api.delete(`/repos/${id}`),
  status:     (id)   => api.get(`/repos/${id}/status`),
  history:    (id)   => api.get(`/repos/${id}/history`),  // ← WOW FEATURE C
};

export default api;
