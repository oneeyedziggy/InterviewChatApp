export const emitSignedMutation = async (
  socket: { emit: (event: string, payload: unknown) => void } | undefined,
  args: {
    event: string;
    payload: Record<string, unknown>;
    userId: string;
    sessionId: string;
    claims: Record<string, unknown>;
  },
): Promise<void> => {
  if (!socket) {
    throw new Error('Socket unavailable');
  }

  socket.emit(args.event, {
    ...args.payload,
    userId: args.userId,
    sessionId: args.sessionId,
  });
};
