export default function render(input: { messages: { id: string }[] }) {
  return {
    type: 'thread',
    messageIds: input.messages.map((message) => message.id),
  };
}
