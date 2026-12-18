import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, MoreHorizontal } from 'lucide-react';
import { AppModal } from '../AppModal';
import type { RoomOrganization } from '../../utils/homeSocket/categoryOrganization';
import { CATEGORY_SORT_OPTIONS, type CategorySortMode } from '../../utils/categoryPreferences';
import { limitNameLength, nameLengthError } from '../../utils/nameValidation';
import { normalizeRoomName } from '../../utils/unicode';

type Category = RoomOrganization['categories'][number];

export function CategoryActions({ category, label, categories, canManage, renameCategory, deleteCategory,
  hiddenCount, showHidden, onToggleHidden, roomSort, onRoomSortChange, sortDisabled }: {
  category?: Category;
  label: string;
  categories: Category[];
  canManage: boolean;
  renameCategory: (id: string, label: string) => Promise<void>;
  deleteCategory: (id: string, destinationId: string) => Promise<void>;
  hiddenCount: number;
  showHidden: boolean;
  onToggleHidden: () => void;
  roomSort: CategorySortMode;
  onRoomSortChange: (mode: CategorySortMode) => void;
  sortDisabled: boolean;
}) {
  const [action, setAction] = useState<'rename' | 'delete' | null>(null);
  const [draft, setDraft] = useState('');
  const [destination, setDestination] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const errorId = useId();
  const validationError = nameLengthError(draft, 'Category name') ||
    (categories.some(item => item.id !== category?.id && item.label &&
      normalizeRoomName(item.label) === normalizeRoomName(draft))
      ? 'A category with that name already exists.' : '');
  const invalidRename = !draft.trim() || !!validationError;
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const orderButton = useRef<HTMLButtonElement>(null);
  const orderMenu = useRef<HTMLFieldSetElement>(null);
  const orderMenuId = useId();
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderPosition, setOrderPosition] = useState({ left: 0, top: 0 });
  const needsDestination = !!category?.roomIds.length;
  const effectiveDestination = destination || categories.find(item => item.id !== category?.id)?.id || '';

  useEffect(() => {
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (details.current?.open && event.target instanceof Node &&
          !details.current.contains(event.target) && !orderMenu.current?.contains(event.target)) {
        details.current.open = false;
        setOrderOpen(false);
      }
    };
    document.addEventListener('click', closeOnOutsideClick, true);
    return () => document.removeEventListener('click', closeOnOutsideClick, true);
  }, []);

  useLayoutEffect(() => {
    if (!orderOpen) return;
    const position = () => {
      const anchor = orderButton.current?.getBoundingClientRect();
      const menu = orderMenu.current?.getBoundingClientRect();
      if (!anchor || !menu) return;
      const right = anchor.right;
      const left = right + menu.width <= window.innerWidth - 8 ? right : anchor.left - menu.width;
      setOrderPosition({
        left: Math.max(8, Math.min(left, window.innerWidth - menu.width - 8)),
        top: Math.max(8, Math.min(anchor.top, window.innerHeight - menu.height - 8)),
      });
    };
    position();
    orderMenu.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [orderOpen]);

  const close = () => {
    setAction(null);
    setError('');
    summary.current?.focus();
  };
  const submit = async () => {
    if (!canManage || pending || !category || !action || (action === 'rename' ? invalidRename : !effectiveDestination || (needsDestination && !destination))) return;
    setPending(true);
    setError('');
    try {
      if (action === 'rename') await renameCategory(category.id, draft.trim());
      else await deleteCategory(category.id, effectiveDestination);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Shared change failed. Please retry.');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <details ref={details} className="app-category-actions"
        onToggle={event => {
          if (!event.currentTarget.open) setOrderOpen(false);
        }}>
        <summary ref={summary} aria-label={`Actions for ${label}`} title={`Actions for ${label}`}>
          <MoreHorizontal size={17} aria-hidden="true" />
        </summary>
        <div className="app-category-actions-menu">
          <button ref={orderButton} type="button" className="app-category-order-trigger"
            aria-expanded={orderOpen} aria-controls={orderMenuId}
            onClick={() => setOrderOpen(open => !open)}
            onKeyDown={event => {
              if (event.key === 'ArrowRight') {
                event.preventDefault();
                setOrderOpen(true);
                orderMenu.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
              }
            }}>Order by<span aria-hidden="true">▸</span></button>
          {orderOpen && createPortal(
            <fieldset ref={orderMenu} id={orderMenuId} className="app-category-order-submenu"
              style={orderPosition} aria-label={`${label} room order`} disabled={sortDisabled}
              onKeyDown={event => {
                if (event.key === 'Escape' || event.key === 'ArrowLeft') {
                  event.preventDefault();
                  setOrderOpen(false);
                  orderButton.current?.focus();
                }
              }}>
              {CATEGORY_SORT_OPTIONS.map(option => (
                <label key={option.value}>
                  <input type="radio" name={`room-order-${category?.id || label}`}
                    value={option.value} checked={roomSort === option.value}
                    onChange={() => {
                      onRoomSortChange(option.value);
                      setOrderOpen(false);
                      details.current?.removeAttribute('open');
                      summary.current?.focus();
                    }} />
                  <span>{option.label}</span>
                  {roomSort === option.value && <Check size={15} aria-hidden="true" />}
                </label>
              ))}
            </fieldset>, document.body)}
          {category && canManage && hiddenCount > 0 && <button type="button" onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            onToggleHidden();
          }}>{showHidden ? 'Hide hidden rooms' : 'Show hidden rooms'}</button>}
          {category && canManage && <button type="button" disabled={!category.label} onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            setDraft(category.label || '');
            setError('');
            setAction('rename');
          }}>Rename category</button>}
          {category && canManage && <button type="button" disabled={categories.length < 2} onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            setDestination('');
            setError('');
            setAction('delete');
          }}>Delete category</button>}
        </div>
      </details>
      <AppModal open={action !== null} title={`${action === 'rename' ? 'Rename' : 'Delete'} ${label}`}
        onClose={close} closeDisabled={pending}
        actions={<>
          <button type="button" className="app-secondary-button" disabled={pending} onClick={close}>Cancel</button>
          <button type="button" className="app-primary-button" disabled={pending || (action === 'rename' ? invalidRename : !effectiveDestination || (needsDestination && !destination))}
            onClick={() => void submit()}>
            {pending ? 'Saving...' : action === 'rename' ? 'Rename category' : 'Delete category'}
          </button>
        </>}>
        <p>Changes affect everyone on this server.</p>
        {action === 'rename' ? (
          <label className="app-dialog-field">
            <span className="app-auth-label">Category name</span>
            <input className="app-text-input" value={draft} disabled={pending} autoFocus
              aria-invalid={!!validationError && !pending} aria-describedby={validationError && !pending ? errorId : undefined}
              onFocus={event => event.currentTarget.select()}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
              onChange={event => { setDraft(limitNameLength(event.target.value)); setError(''); }} />
          </label>
        ) : needsDestination ? (
          <label className="app-dialog-field">
            <span className="app-auth-label">Move rooms to</span>
            <select className="app-text-input app-select" value={destination} disabled={pending}
              onChange={event => setDestination(event.target.value)}>
              <option value="">Select destination</option>
              {categories.filter(item => item.id !== category.id).map(item =>
                <option key={item.id} value={item.id}>{item.label || 'Category label unavailable'}</option>)}
            </select>
          </label>
        ) : null}
        {action === 'rename' && validationError && !pending && <p id={errorId} className="app-auth-error" role="alert">{validationError}</p>}
        {error && <p className="app-auth-error" role="alert">{error}</p>}
      </AppModal>
    </>
  );
}
