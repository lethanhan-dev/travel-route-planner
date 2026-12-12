import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { App } from './App';
import { AuthProvider } from './contexts/AuthContext';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Không tìm thấy phần tử #root');
}

createRoot(container).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);
