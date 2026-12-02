import { describe, expect, it, vi } from 'vitest';
const dialogs = vi.hoisted(() => ({
  showInPageAlert: vi.fn(),
  showInPageConfirm: vi.fn(),
}));
vi.mock('./inPageDialog', () => dialogs);
import {
  AUTH_OPERATION_ATTEMPTS,
  AuthRequestPreparationError,
  runAuthOperation,
} from './authOperation';

describe('authOperation', () => {
  it('does not open global retry dialogs for background failures', async () => {
    dialogs.showInPageAlert.mockClear();
    dialogs.showInPageConfirm.mockClear();
    const perform=vi.fn(async()=>({value:'missing',outcome:{success:false,code:'not_found'}}));
    expect(await runAuthOperation(perform,{interactive:false})).toBe('missing');
    expect(dialogs.showInPageConfirm).not.toHaveBeenCalled();
    expect(dialogs.showInPageAlert).not.toHaveBeenCalled();
  });

  it('keeps a stable operation ID during bounded automatic retries', async () => {
    dialogs.showInPageConfirm.mockResolvedValue(false);
    const perform = vi.fn(async (_operationId: string) => ({
      value: 'failed',
      outcome: { success: false, retryable: true, message: 'Busy' },
    }));
    expect(await runAuthOperation(perform)).toBe('failed');
    expect(perform).toHaveBeenCalledTimes(AUTH_OPERATION_ATTEMPTS);
    expect(new Set(perform.mock.calls.map((call) => call[0])).size).toBe(1);
    expect(dialogs.showInPageConfirm).toHaveBeenLastCalledWith(
      'Busy',
      'Request Failed',
      'Retry',
    );
  });

  it('starts a new operation when the user retries a final failure', async () => {
    dialogs.showInPageConfirm.mockResolvedValueOnce(true);
    const perform = vi
      .fn()
      .mockResolvedValueOnce({
        value: 'failed',
        outcome: { success: false, message: 'Rejected' },
      })
      .mockResolvedValueOnce({ value: 'success', outcome: { success: true } });
    expect(await runAuthOperation(perform)).toBe('success');
    expect(perform.mock.calls[0][0]).not.toBe(perform.mock.calls[1][0]);
  });

  it('does not blindly repeat an uncertain server outcome', async () => {
    dialogs.showInPageConfirm.mockClear();
    const perform = vi.fn(async () => ({
      value: 'unknown',
      outcome: {
        success: false,
        code: 'outcome_unknown',
        message: 'Check server state',
      },
    }));
    expect(await runAuthOperation(perform)).toBe('unknown');
    expect(perform).toHaveBeenCalledOnce();
    expect(dialogs.showInPageConfirm).not.toHaveBeenCalled();
    expect(dialogs.showInPageAlert).toHaveBeenLastCalledWith(
      'Check server state',
      'Request Unconfirmed',
    );
  });

  it('offers a new-operation retry for failures before anything was sent', async () => {
    dialogs.showInPageAlert.mockClear();
    dialogs.showInPageConfirm.mockResolvedValue(false);
    const perform = vi.fn(async () => {
      throw new AuthRequestPreparationError('Session keys unavailable');
    });
    await expect(runAuthOperation(perform)).rejects.toThrow(
      'Session keys unavailable',
    );
    expect(perform).toHaveBeenCalledTimes(AUTH_OPERATION_ATTEMPTS);
    expect(dialogs.showInPageConfirm).toHaveBeenLastCalledWith(
      'Session keys unavailable',
      'Request Failed',
      'Retry',
    );
    expect(dialogs.showInPageAlert).not.toHaveBeenCalled();
  });
});
