import { createRoot } from 'react-dom/client';
import { useState } from 'react';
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
  const [currentRoom, setCurrentRoom] = useState('room');
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, Message[]>>({
    room: messages,
    other: [
      {
        id: 'other-root',
        timestamp: 1,
        userId: 'other-author',
        roomId: 'other',
        content: 'other-room-root',
      },
      {
        id: 'other-compact',
        timestamp: 2,
        userId: 'other-author',
        roomId: 'other',
        content: 'other-room-compact',
      },
    ],
  });
  const [nextMessageId, setNextMessageId] = useState(0);
  const record = (key: string, value: string) =>
    document.getElementById('events')!.setAttribute(`data-${key}`, value);
  return (
    <>
      <output id="events" data-older-calls="0" />
      <button
        onClick={() =>
          setCurrentRoom((room) => (room === 'room' ? 'other' : 'room'))
        }
      >
        Switch room
      </button>
      <button
        onClick={() => {
          setMessagesByRoom((previous) => {
            const timestamp = 200 + nextMessageId;
            const message = {
              id: `appended-${nextMessageId}`,
              timestamp,
              userId: 'new-author',
              roomId: currentRoom,
              content: `appended-${nextMessageId}`,
            };
            return {
              ...previous,
              [currentRoom]: [...previous[currentRoom], message],
            };
          });
          setNextMessageId((id) => id + 1);
        }}
      >
        Append message
      </button>
      <button
        onClick={() =>
          setMessagesByRoom((previous) => ({
            ...previous,
            [currentRoom]: [
              {
                id: 'older-root',
                timestamp: 0,
                userId: 'older-author',
                roomId: currentRoom,
                content: `older-root ${'with variable-height content '.repeat(30)}`,
              },
              ...previous[currentRoom],
            ],
          }))
        }
      >
        Prepend older
      </button>
      <div style={{ width: '100%', maxWidth: 650, height: 320 }}>
        {renderMessageThread(
          messagesByRoom,
          currentRoom,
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
