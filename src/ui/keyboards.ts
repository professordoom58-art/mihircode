/**
 * Inline keyboard builders + the callback_query handler that drives them.
 *
 * Every button is stateless: the session key is embedded in the callback data
 * (`ctl:<action>:<chatId>:<threadId|main>`), so old messages keep working even
 * after the bot restarts and the session is gone (they answer with a toast).
 */

import { InlineKeyboard, type Context } from 'grammy';
import type { Session, SessionManager } from '../core/sessionManager.js';

export type ControlAction = 'yes' | 'no' | 'enter' | 'ctrlc' | 'kill' | 'status';

export const CALLBACK_PREFIX = 'ctl';

const ACTIONS: readonly ControlAction[] = ['yes', 'no', 'enter', 'ctrlc', 'kill', 'status'];

export function controlCallback(action: ControlAction, sessionKey: string): string {
  return `${CALLBACK_PREFIX}:${action}:${sessionKey}`;
}

export function parseControlCallback(
  data: string,
): { action: ControlAction; sessionKey: string } | undefined {
  if (!data.startsWith(`${CALLBACK_PREFIX}:`)) return undefined;

  const parts = data.split(':');
  if (parts.length < 3) return undefined;

  const action = parts[1] as ControlAction;
  if (!ACTIONS.includes(action)) return undefined;

  const sessionKey = parts.slice(2).join(':');
  if (!sessionKey) return undefined;

  return { action, sessionKey };
}

/** Persistent control bar attached to every streamed message. */
export function buildControlKeyboard(sessionKey: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Yes (y)', controlCallback('yes', sessionKey))
    .text('❌ No (n)', controlCallback('no', sessionKey))
    .row()
    .text('↩️ Enter', controlCallback('enter', sessionKey))
    .text('🛑 Ctrl+C', controlCallback('ctrlc', sessionKey))
    .row()
    .text('💀 Kill', controlCallback('kill', sessionKey))
    .text('🔄 Status', controlCallback('status', sessionKey));
}

/** Compact bar for the `/new` confirmation message. */
export function buildSessionKeyboard(sessionKey: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('🛑 Ctrl+C', controlCallback('ctrlc', sessionKey))
    .text('💀 Kill', controlCallback('kill', sessionKey))
    .text('🔄 Status', controlCallback('status', sessionKey));
}

function threadIdFromCallback(ctx: Context): number | undefined {
  const message = ctx.callbackQuery?.message;
  if (!message) return undefined;
  return 'message_thread_id' in message ? message.message_thread_id : undefined;
}

async function safeAnswer(
  ctx: Context,
  text?: string,
  showAlert = false,
): Promise<void> {
  try {
    await ctx.answerCallbackQuery(text ? { text, show_alert: showAlert } : undefined);
  } catch {
    /* query already answered or too old - Telegram throws, we do not care */
  }
}

function describeSession(session: Session): string {
  const uptimeSeconds = Math.floor((Date.now() - session.createdAt) / 1000);
  const uptime = `${Math.floor(uptimeSeconds / 60)}m ${uptimeSeconds % 60}s`;
  return [
    `${session.agentName} · ${session.status}`,
    `topic: ${session.threadId ?? 'main'}`,
    `cwd: ${session.cwd}`,
    `pid: ${session.pid}`,
    `uptime: ${uptime}`,
    `buffered: ${session.outputBuffer.length.toLocaleString('en-US')} chars`,
  ].join('\n');
}

export interface ControlHandlerDeps {
  manager: SessionManager;
}

/**
 * grammY handler for `callback_query:data`.
 * Always answers the callback immediately so the button stops spinning.
 */
export function createControlCallbackHandler(
  deps: ControlHandlerDeps,
): (ctx: Context) => Promise<void> {
  return async (ctx: Context): Promise<void> => {
    const data = ctx.callbackQuery?.data;
    const parsed = data ? parseControlCallback(data) : undefined;

    if (!parsed) {
      await safeAnswer(ctx);
      return;
    }

    const session = deps.manager.get(parsed.sessionKey);
    const chatId = ctx.chat?.id;

    if (!session || (chatId !== undefined && chatId !== session.chatId)) {
      await safeAnswer(ctx, 'Session is no longer active. Start one with /new.', true);
      return;
    }

    switch (parsed.action) {
      case 'yes': {
        const ok = deps.manager.write(session, 'y\r');
        await safeAnswer(ctx, ok ? 'Sent: y ⏎' : 'Session is closing…');
        return;
      }
      case 'no': {
        const ok = deps.manager.write(session, 'n\r');
        await safeAnswer(ctx, ok ? 'Sent: n ⏎' : 'Session is closing…');
        return;
      }
      case 'enter': {
        const ok = deps.manager.write(session, '\r');
        await safeAnswer(ctx, ok ? 'Sent: Enter ⏎' : 'Session is closing…');
        return;
      }
      case 'ctrlc': {
        const ok = deps.manager.write(session, '\x03');
        await safeAnswer(ctx, ok ? 'Sent: Ctrl+C' : 'Session is closing…');
        return;
      }
      case 'kill': {
        await safeAnswer(ctx, '💀 Killing session…');
        const threadId = threadIdFromCallback(ctx);
        await deps.manager.kill(session.key, 'user');
        try {
          await ctx.reply('💀 Session killed.', {
            ...(threadId ? { message_thread_id: threadId } : {}),
          });
        } catch {
          /* chat may be gone */
        }
        return;
      }
      case 'status': {
        await safeAnswer(ctx, describeSession(session), true);
        return;
      }
      default: {
        await safeAnswer(ctx);
      }
    }
  };
}
