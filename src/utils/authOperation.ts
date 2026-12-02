import { showInPageAlert, showInPageConfirm } from './inPageDialog';

export const AUTH_OPERATION_ATTEMPTS = 5;

export class AuthRequestPreparationError extends Error {}

export type AuthOperationOutcome = {
  success: boolean;
  retryable?: boolean;
  code?: string;
  message?: string;
};

export const runAuthOperation = async <Value>(
  perform: (
    operationId: string,
  ) => Promise<{ value: Value; outcome: AuthOperationOutcome }>,
  options: { interactive?:boolean } = {},
): Promise<Value> => {
  for (;;) {
    const operationId = crypto.randomUUID();
    let final: { value: Value; outcome: AuthOperationOutcome } | undefined;
    let networkError: unknown;
    for (let attempt = 0; attempt < AUTH_OPERATION_ATTEMPTS; attempt++) {
      try {
        final = await perform(operationId);
        networkError = undefined;
        if (final.outcome.success) return final.value;
        if (!final.outcome.retryable) break;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError')
          throw error;
        networkError = error;
      }
    }
    if (options.interactive === false) {
      if (networkError !== undefined) throw networkError;
      if (!final) throw new Error('Missing authenticated operation result.');
      return final.value;
    }
    if (networkError !== undefined) {
      if (networkError instanceof AuthRequestPreparationError) {
        if (
          await showInPageConfirm(
            networkError.message,
            'Request Failed',
            'Retry',
          )
        )
          continue;
        throw networkError;
      }
      showInPageAlert(
        'The request outcome could not be confirmed. Check server state before trying again.',
        'Request Unconfirmed',
      );
      throw networkError;
    }
    if (!final) throw new Error('Missing authenticated operation result.');
    const message = final.outcome.message || 'The request failed.';
    if (final.outcome.code === 'reauthentication_required') return final.value;
    if (final.outcome.code === 'outcome_unknown') {
      showInPageAlert(message, 'Request Unconfirmed');
      return final.value;
    }
    if (!(await showInPageConfirm(message, 'Request Failed', 'Retry')))
      return final.value;
  }
};
