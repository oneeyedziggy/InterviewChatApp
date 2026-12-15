import { styled } from 'styled-components';

const DeleteAccountDialog = styled.dialog`
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 2200;
  width: min(92vw, 440px);
  max-height: calc(100vh - 32px);
  overflow: auto;
  border: 1px solid var(--app-border);
  border-radius: 14px;
  padding: 0;
  background: color-mix(in srgb, var(--app-surface) 96%, var(--app-panel));
  color: var(--app-fg);
  box-shadow: 0 20px 60px rgba(5, 18, 34, 0.32);

  &::backdrop {
    background: rgba(8, 16, 28, 0.48);
    backdrop-filter: blur(2px);
  }
`;

const DeleteAccountDialogBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
`;

const DeleteAccountDialogTitle = styled.h2`
  margin: 0;
  font-size: 18px;
  font-weight: 800;
`;

const DeleteAccountDialogText = styled.p`
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--app-muted);
`;

const DeleteAccountDialogActions = styled.div`
  display: flex;
  gap: 10px;
  margin-top: 4px;
`;

const DeleteAccountDialogActionButton = styled.button<{ $danger?: boolean }>`
  flex: 1 1 0;
  min-width: 0;
  margin-top: 0;
  padding: 11px 14px;
  font-size: 1rem;
  white-space: nowrap;

  ${({ $danger }) =>
    $danger
      ? `
          border-color: #b32030;
          background: #b32030;

          &:hover:not(:disabled) {
            background: #8f1421;
          }
        `
      : ''}
`;

export const AccountDeletionDialog = ({
  isDeleteDialogOpen,
  deleteDialogUsername,
  isLoading,
  closeDeleteDialog,
  confirmDeleteAccount,
}: {
  isDeleteDialogOpen: boolean;
  deleteDialogUsername: string;
  isLoading: boolean;
  closeDeleteDialog: () => void;
  confirmDeleteAccount: () => Promise<void>;
}) => (
  <DeleteAccountDialog
    open={isDeleteDialogOpen}
    aria-labelledby="delete-account-title"
    aria-describedby="delete-account-description"
    onCancel={(event: React.SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      closeDeleteDialog();
    }}
  >
    <DeleteAccountDialogBody>
      <DeleteAccountDialogTitle id="delete-account-title">
        Delete account?
      </DeleteAccountDialogTitle>
      <DeleteAccountDialogText id="delete-account-description">
        Are you sure you want to delete the account &quot;
        {deleteDialogUsername}&quot;? This action cannot be undone.
      </DeleteAccountDialogText>
      <DeleteAccountDialogActions>
        <DeleteAccountDialogActionButton
          type="button"
          onClick={closeDeleteDialog}
          disabled={isLoading}
        >
          Cancel
        </DeleteAccountDialogActionButton>
        <DeleteAccountDialogActionButton
          type="button"
          $danger
          onClick={() => void confirmDeleteAccount()}
          disabled={isLoading}
        >
          {isLoading ? 'Deleting...' : 'Delete Account'}
        </DeleteAccountDialogActionButton>
      </DeleteAccountDialogActions>
    </DeleteAccountDialogBody>
  </DeleteAccountDialog>
);
