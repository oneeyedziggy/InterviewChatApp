import { SOCKET_EVENTS } from '../../../constants';
import { captureIdentityScope } from '../../identityMap';
import { withVerifiedPayload } from '../serverSignature';
import type { HomeSocketContext, RegisterListener } from './context';

export const registerModuleEventHandler = (
  ctx: HomeSocketContext,
  on: RegisterListener,
) => {
  const serverId = captureIdentityScope().serverId;
  on(
    SOCKET_EVENTS.SERVER_MODULE_EVENT,
    withVerifiedPayload(SOCKET_EVENTS.SERVER_MODULE_EVENT, (data) => {
      if (
        ctx.getSocket() !== ctx.socket ||
        captureIdentityScope().serverId !== serverId
      )
        return;
      window.dispatchEvent(
        new CustomEvent('chat-module-event', {
          detail: { serverId, event: data?.moduleEvent },
        }),
      );
    }),
  );
};
