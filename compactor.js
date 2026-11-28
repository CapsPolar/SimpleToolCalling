export class MessageCompactor {
  compact(messages) {
    const firstMessageIndex = messages.findIndex(
      (message) => message.role !== "system",
    );
    if (firstMessageIndex === -1) {
      return messages;
    }

    const nextTurnIndex = messages.findIndex(
      (message, index) =>
        index > firstMessageIndex &&
        message.role === "user" &&
        !this.isToolResult(message),
    );
    if (nextTurnIndex === -1) {
      return messages;
    }

    return [
      ...messages.slice(0, firstMessageIndex),
      ...messages.slice(nextTurnIndex),
    ];
  }

  isToolResult(message) {
    return (
      typeof message.content === "string" &&
      message.content.startsWith("Tool result (")
    );
  }

  shouldCompact(error) {
    const message = error instanceof Error ? error.message : String(error);
    return /(?:token|context(?: length| window)?|prompt).{0,80}(?:exceed|limit|maximum|max|too long|too many)|(?:exceed|limit|maximum|max|too long|too many).{0,80}(?:token|context(?: length| window)?|prompt)/i.test(
      message,
    );
  }
}
