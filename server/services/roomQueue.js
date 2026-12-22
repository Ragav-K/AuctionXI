const queues = new Map();

// Serialize HTTP joins with auction actions and timeouts for the same room.
// Different rooms can progress independently. MongoDB optimistic concurrency
// still protects against competing writes from a separate server process.
export const inRoom = (serverId, operation) => {
  const previous = queues.get(serverId) ?? Promise.resolve();
  const current = previous.then(operation, operation);
  queues.set(serverId, current);
  return current.finally(() => {
    if (queues.get(serverId) === current) queues.delete(serverId);
  });
};
