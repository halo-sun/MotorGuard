// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ login: vi.fn().mockResolvedValue(undefined) }),
}));

import { LoginPage } from './LoginPage';

describe('LoginPage password visibility', () => {
  it('masks the password by default and reveals it on request', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);

    const input = screen.getByLabelText('Password') as HTMLInputElement;
    expect(input.type).toBe('password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input.type).toBe('text');

    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input.type).toBe('password');
  });
});
