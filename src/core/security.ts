/**
 * Global security gate.
 *
 * This middleware MUST be the first thing registered on the bot. It drops every
 * update whose sender is not ALLOWED_USER_ID — text messages, commands, photos,
 * documents, inline keyboard callbacks, everything — without replying, so an
 * unauthorized user cannot even confirm the bot is alive, let alone run a
 * shell command.
 */

import type { Context, MiddlewareFn } from 'grammy';

export function createAuthMiddleware(allowedUserId: number): MiddlewareFn<Context> {
  const warned = new Set<number>();

  return async (ctx, next) => {
    const userId = ctx.from?.id;

    if (userId !== allowedUserId) {
      // Updates without a `from` (channel posts, service updates) are dropped
      // too, because `undefined !== allowedUserId`.
      if (userId !== undefined && !warned.has(userId)) {
        warned.add(userId);
        console.warn(
          `[security] dropped update from unauthorized user ${userId}` +
            (ctx.from?.username ? ` (@${ctx.from.username})` : ''),
        );
      }
      return;
    }

    await next();
  };
}
