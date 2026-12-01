import { createContext } from 'react';

export type ToastTone = 'success' | 'info' | 'error';

export interface Toast {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

export interface ToastContextValue {
  notify: (toast: Omit<Toast, 'id' | 'tone'> & { tone?: ToastTone }) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);
