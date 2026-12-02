import { api } from '../index';
import type { MeResponse, User } from '../types';

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
}

export interface ChangePasswordInput {
  current_password: string;
  new_password: string;
}

export const authService = {
  register: (input: RegisterInput): Promise<User> => api.post<User>('/auth/register', input).then((r) => r.data),
  login: (input: LoginInput): Promise<User> => api.post<User>('/auth/login', input).then((r) => r.data),
  logout: (): Promise<void> => api.post('/auth/logout').then(() => undefined),
  refresh: (): Promise<User> => api.post<User>('/auth/refresh').then((r) => r.data),
  me: (): Promise<MeResponse> => api.get<MeResponse>('/me').then((r) => r.data),
  verifyEmail: (token: string): Promise<void> => api.post('/auth/verify-email', { token }).then(() => undefined),
  resendVerification: (email: string): Promise<void> => api.post('/auth/resend-verification', { email }).then(() => undefined),
  forgotPassword: (email: string): Promise<void> => api.post('/auth/forgot-password', { email }).then(() => undefined),
  resetPassword: (token: string, newPassword: string): Promise<void> =>
    api.post('/auth/reset-password', { token, new_password: newPassword }).then(() => undefined),
  changePassword: (input: ChangePasswordInput): Promise<void> => api.post('/auth/change-password', input).then(() => undefined),
};
