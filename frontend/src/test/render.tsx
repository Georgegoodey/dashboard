import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Renders with its own query cache, and gives a user to click and type with. */
export const show = (ui: ReactElement) => ({ user: userEvent.setup(), ...render(ui, { wrapper: wrapper() }) });
export const showHook = <T,>(hook: () => T) => renderHook(hook, { wrapper: wrapper() });
