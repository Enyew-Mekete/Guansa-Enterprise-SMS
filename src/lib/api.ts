import axios from 'axios';

export const TOKEN_STORAGE_KEY = 'guansa_maed_jwt';
export const USER_STORAGE_KEY = 'guansa_maed_user';

export const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if ((config.method || 'get').toLowerCase() === 'get') {
    config.headers['Cache-Control'] = 'no-cache';
    config.headers['Pragma'] = 'no-cache';
  }
  return config;
});

export function getErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    return (
      (err.response?.data as {error?: string})?.error ||
      err.message ||
      'Request failed'
    );
  }
  if (err instanceof Error) return err.message;
  return 'Unexpected error occurred';
}
