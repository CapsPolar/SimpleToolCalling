export class MessageCompactor {
  compact(messages) {
    const messageIndex = messages.findIndex((message) => message.role !== "system");
    if (messageIndex === -1) {
      return messages;
    }

    return [
      ...messages.slice(0, messageIndex),
      ...messages.slice(messageIndex + 1),
    ];
  }

  shouldCompact(error) {
    const message = error instanceof Error ? error.message : String(error);
    return /(?:token|context(?: length| window)?|prompt).{0,80}(?:exceed|limit|maximum|max|too long|too many)|(?:exceed|limit|maximum|max|too long|too many).{0,80}(?:token|context(?: length| window)?|prompt)/i.test(
      message,
    );
  }
}
