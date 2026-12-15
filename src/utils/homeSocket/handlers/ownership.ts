import { SOCKET_EVENTS } from '../../../constants';
import { applyOwnershipEvent, type OwnershipEvent } from '../../ownership';
import { withVerifiedPayload } from '../serverSignature';
import type { HomeSocketContext, RegisterListener } from './context';

export const registerOwnershipHandler = (
  _ctx: HomeSocketContext,
  on: RegisterListener,
) => {
  on(
    SOCKET_EVENTS.SERVER_OWNERSHIP_UPDATED,
    withVerifiedPayload(
      SOCKET_EVENTS.SERVER_OWNERSHIP_UPDATED,
      async (payload) => {
        const event = payload?.ownershipEvent as OwnershipEvent | undefined;
        if (!event?.scope || !event?.action) return;
        applyOwnershipEvent(event);
      },
    ),
  );
};
