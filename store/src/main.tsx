import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from './lib/api';
import { BootProvider } from './lib/boot';
import { App } from './App';
import { ToastProvider } from './components/ui';
import { EditorProvider } from './lib/edit';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
    },
  },
});

function BootFailed({ retry }: { retry: () => void }) {
  return (
    <div className="grid min-h-screen place-items-center p-6 text-center">
      <div>
        <p className="mb-5 text-[15px]">Something went wrong · حدث خطأ</p>
        <button className="btn-primary" onClick={retry}>Retry · إعادة المحاولة</button>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <BootProvider fallback={(_e, retry) => <BootFailed retry={retry} />}>
          <ToastProvider>
            <EditorProvider>
              <App />
            </EditorProvider>
          </ToastProvider>
        </BootProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
