import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { apiPath, withBasePath } from '../../utils/appPaths';
import { authenticatedFetch } from '../../utils/authenticatedTransport';
import {
  loadKeysForUserAsync,
  fetchServerPublicKey,
  fetchUsernameNamespace,
  buildOpaqueUsernameEnvelope,
  verifyPublicLoginChallenge,
  deleteUserKeys,
  clearKeys,
} from '../../utils/gpg';
import { requireUserIdByUsername } from '../../utils/identityMap';

export const useDeleteAccount = ({
  closeDeleteDialog,
  deleteDialogUsername,
  refreshUserList,
  setIsLoading,
  setLoginError,
  setSelectedUser,
  setUsername,
}: {
  closeDeleteDialog: () => void;
  deleteDialogUsername: string;
  refreshUserList: () => void;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setLoginError: Dispatch<SetStateAction<string>>;
  setSelectedUser: Dispatch<SetStateAction<string>>;
  setUsername: Dispatch<SetStateAction<string>>;
}) => {
  return useCallback(async () => {
    const usernameToDelete = deleteDialogUsername;
    if (!usernameToDelete) {
      closeDeleteDialog();
      return;
    }

    setIsLoading(true);
    setLoginError('');

    try {
      // First, login to authenticate
      console.log('[DeleteAccount] Logging in to authenticate...');

      // Load keys for the user to delete
      const storedKeys = await loadKeysForUserAsync(usernameToDelete);

      if (!storedKeys || storedKeys.username !== usernameToDelete) {
        setLoginError('Cannot find keys for this user');
        setIsLoading(false);
        return;
      }

      // Get server public key if needed
      if (!storedKeys.serverPublicKey) {
        storedKeys.serverPublicKey = await fetchServerPublicKey();
      }

      // Perform login to get session
      const userId = requireUserIdByUsername(usernameToDelete);
      const usernameNamespace = await fetchUsernameNamespace();
      if (!usernameNamespace) {
        setLoginError('This server did not provide a username policy.');
        setIsLoading(false);
        return;
      }
      const opaqueIdentity = await buildOpaqueUsernameEnvelope(
        usernameToDelete,
        storedKeys.serverPublicKey,
        usernameNamespace,
      );
      const loginResponse = await fetch(apiPath('/api/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          usernameHash: opaqueIdentity.usernameHash,
          usernameCiphertext: opaqueIdentity.usernameCiphertext,
          publicKey: storedKeys.publicKey,
        }),
      });

      const loginData = await loginResponse.json();

      if (loginData.error) {
        setLoginError(loginData.error);
        setIsLoading(false);
        return;
      }

      let sessionId: string;

      // Handle challenge-response if needed
      if (loginData.challenge) {
        const verifyData = await verifyPublicLoginChallenge({
          userId,
          challenge: loginData.challenge,
          privateKey: storedKeys.privateKey,
          serverPublicKey: storedKeys.serverPublicKey,
        });
        if (verifyData.error || !verifyData.sessionId) {
          setLoginError(verifyData.error || 'Authentication failed');
          setIsLoading(false);
          return;
        }
        storedKeys.serverPublicKey = verifyData.serverPublicKey;
        sessionId = verifyData.sessionId;
      } else if (loginData.sessionId) {
        sessionId = loginData.sessionId;
      } else {
        setLoginError('Failed to get session');
        setIsLoading(false);
        return;
      }

      // Now delete the user account
      console.log('[DeleteAccount] Deleting user account...');
      const deleteResponse = await authenticatedFetch(
        apiPath('/api/delete-user'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            sessionId: sessionId,
          }),
        },
        { ...storedKeys, userId, sessionId },
      );

      const deleteData = await deleteResponse.json();

      if (deleteData.error || !deleteData.success) {
        setLoginError(deleteData.error || 'Failed to delete account');
        setIsLoading(false);
        return;
      }

      // Delete local keys
      console.log('[DeleteAccount] Deleting local keys...');
      deleteUserKeys(usernameToDelete);

      // Clear any current session
      clearKeys();

      // Refresh user list
      refreshUserList();
      setSelectedUser('');
      setUsername('');

      // Redirect to login page (refresh)
      console.log('[DeleteAccount] Γ£ô Account deleted, redirecting...');
      window.location.href = withBasePath('/login/');
    } catch (err) {
      console.error('[DeleteAccount] Error:', err);
      setLoginError('Failed to delete account. Please try again.');
      setIsLoading(false);
      closeDeleteDialog();
    }
  }, [
    closeDeleteDialog,
    deleteDialogUsername,
    refreshUserList,
    setIsLoading,
    setLoginError,
    setSelectedUser,
    setUsername,
  ]);
};
