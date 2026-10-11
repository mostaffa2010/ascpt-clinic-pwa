import { create } from 'zustand';

/**
 * ASCPT 2.0 Client UI State Store
 *
 * STRICT ARCHITECTURAL LAW (Law 2 / ADR-003):
 * Zustand is strictly reserved for transient, client-only UI state
 * (e.g., sidebar toggles, theme, modal open/close states).
 *
 * NEVER store server data, patients, appointments, sessions, financial ledgers,
 * or Firestore entities in Zustand. All server state belongs exclusively to TanStack Query.
 */
interface UIState {
  isSidebarOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (isOpen: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  isSidebarOpen: false,
  toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),
  setSidebarOpen: (isOpen: boolean) => set({ isSidebarOpen: isOpen }),
}));
