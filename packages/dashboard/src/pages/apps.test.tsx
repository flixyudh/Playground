/** RegisterAppPage (OD-5 D6): FLOTA-specific copy pin for the bundle-ID placeholder. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RegisterAppPage } from './apps';

vi.mock('../api/services/apps', () => ({
  appService: { create: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RegisterAppPage', () => {
  it('suggests a FLOTA-specific bundle-ID placeholder', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/acme/apps/new']}>
          <Routes>
            <Route path="/:org/apps/new" element={<RegisterAppPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByPlaceholderText('com.flota.checkout')).toBeInTheDocument();
  });
});
