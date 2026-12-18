import { useState, type FormEvent } from 'react';
import { BlockTextInput } from './LayoutPrimitives';
import { limitNameLength, nameLengthError } from '../../utils/nameValidation';

export function CategoryCreateForm({ createCategory, onCreated, onPendingChange, disabled = false }: {
  createCategory: (label: string) => Promise<string>;
  onCreated: (id: string) => void;
  onPendingChange?: (pending: boolean) => void;
  disabled?: boolean;
}) {
  const [label, setLabel] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const validationError = nameLengthError(label, 'Category name');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || disabled || !label.trim() || validationError) return;
    setPending(true);
    onPendingChange?.(true);
    setError('');
    try {
      const id = await createCategory(label.trim());
      setLabel('');
      onCreated(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Category creation failed. Please retry.');
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  };

  return <form className="app-category-create-form" onSubmit={event => void submit(event)}>
    <label htmlFor="category-name" className="app-auth-label">Category name</label>
    <BlockTextInput id="category-name" value={label} disabled={pending || disabled} autoFocus
      aria-invalid={!!validationError} aria-describedby={validationError ? 'category-name-error' : undefined}
      onFocus={event => event.currentTarget.select()}
      onChange={event => setLabel(limitNameLength(event.target.value))} />
    <button type="submit" className="app-primary-button" disabled={pending || disabled || !label.trim() || !!validationError}>
      {pending ? 'Creating category...' : 'Create category'}
    </button>
    {validationError && <p id="category-name-error" className="app-auth-error" role="alert">{validationError}</p>}
    {error && <p className="app-auth-error" role="alert">{error}</p>}
  </form>;
}
