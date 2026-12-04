import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Component, StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { connect } from '@desk/simulation-client';
import { ConnectionBanner, ErrorState, Toaster } from './components';

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <ErrorState error={this.state.error} retry={() => location.reload()} /> : this.props.children; }
}

const queries = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5000 } } });

function Live({ children }: { children: ReactNode }) {
  useEffect(() => connect(queries), []);
  return <><ConnectionBanner />{children}<Toaster /></>;
}

export function mountApp(app: ReactNode, theme: 'light' | 'graphite') {
  document.documentElement.dataset.theme = theme;
  createRoot(document.getElementById('root')!).render(
    <StrictMode><QueryClientProvider client={queries}><BrowserRouter><Boundary><Live>{app}</Live></Boundary></BrowserRouter></QueryClientProvider></StrictMode>,
  );
}
