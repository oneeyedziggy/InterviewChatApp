import { createRoot } from 'react-dom/client';
import { renderMessageThread } from '../../src/components/home/MessageThread';
import type { Message } from '../../src/types/types';

const messages: Message[] = Array.from({ length: 60 }, (_, index) => ({
  id: `root-${index}`,
  timestamp: index + 1,
  userId: `author-${index}`,
  roomId: 'room',
  content: `root-${index}`,
}));
messages.push(
  {
    id: 'child',
    timestamp: 100,
    replyTo: 60,
    userId: 'child-author',
    roomId: 'room',
    content: 'nested child',
  },
  {
    id: 'grandchild',
    timestamp: 101,
    replyTo: 100,
    userId: 'grandchild-author',
    roomId: 'room',
    content: 'nested grandchild',
  },
  {
    id: 'transfer',
    timestamp: 102,
    userId: 'system',
    roomId: 'room',
    content: 'Shared account',
    keyTransferFromUserId: 'author-59',
    keyTransferEncryptedPackage: 'encrypted-package',
  },
);

function BrowserThread() {
  const record = (key: string, value: string) =>
    document.getElementById('events')!.setAttribute(`data-${key}`, value);
  return (
    <>
      <output id="events" data-older-calls="0" />
      <div style={{ width: 650, height: 320 }}>
        {renderMessageThread(
          { room: messages },
          'room',
          'viewer',
          [],
          undefined,
          undefined,
          undefined,
          undefined,
          (timestamp) => record('reply', String(timestamp)),
          undefined,
          undefined,
          () => {},
          () => {},
          async (user, password) => {
            record('sent-to', `${user}:${password}`);
            return true;
          },
          async (user) => {
            record('imported-from', user);
            return { success: true, message: 'Import complete' };
          },
          () => {},
          () => {},
          undefined,
          undefined,
          undefined,
          () => {
            const count = Number(
              document.getElementById('events')!.getAttribute('data-older-calls'),
            );
            record('older-calls', String(count + 1));
          },
        )}
      </div>
    </>
  );
}

localStorage.setItem('gpg_user_id', 'viewer');
createRoot(document.getElementById('root')!).render(<BrowserThread />);
