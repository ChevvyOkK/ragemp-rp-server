import { createLogger } from '../../core/logger';
import { notify } from '../../core/notify';
import { createPlayerLimiter, describePlayer } from '../../core/remote';
import type { AuthService } from '../auth/auth.service';
import type { CharacterService } from '../character/character.service';
import type { Sentence } from '../jail/jail.service';
import type { Publisher } from './bridge.connection';
import { fitName, linkPayload, parseReportText, randomLinkCode } from './bridge.messages';
import type { PlayerDirectory } from './bridge.service';

const log = createLogger('bridge');

const REPORT_RATE_LIMIT = { limit: 1, windowMs: 30 * 1000 };
const LINK_RATE_LIMIT = { limit: 1, windowMs: 60 * 1000 };
const UNAVAILABLE = 'Связь с Discord сейчас недоступна, попробуйте позже';

export function createPlayerDirectory(
  auth: AuthService,
  characters: CharacterService,
  jail?: { imprison(player: PlayerMp, sentence: Sentence): void; free(player: PlayerMp): void },
): PlayerDirectory {
  function forEachMatch(
    matches: (player: PlayerMp) => boolean,
    action: (player: PlayerMp) => void,
  ): boolean {
    let found = false;
    mp.players.forEach((player) => {
      if (!matches(player)) return;
      found = true;
      action(player);
    });
    return found;
  }

  return {
    notifyCharacter: (characterId, text) =>
      forEachMatch(
        (player) => characters.get(player.id)?.id === characterId,
        (player) => notify(player, 'info', text),
      ),
    notifyAccount: (accountId, text) =>
      forEachMatch(
        (player) => auth.getSession(player.id)?.accountId === accountId,
        (player) => notify(player, 'info', text),
      ),
    kickAccount: (accountId, reason) =>
      forEachMatch(
        (player) => auth.getSession(player.id)?.accountId === accountId,
        (player) => player.kick(reason),
      ),
    jailCharacter: (characterId, minutes, reason) =>
      forEachMatch(
        (player) => characters.get(player.id)?.id === characterId,
        (player) =>
          jail?.imprison(player, {
            id: 0,
            characterId,
            remainingSeconds: minutes * 60,
            reason,
          }),
      ),
    unjailCharacter: (characterId) =>
      forEachMatch(
        (player) => characters.get(player.id)?.id === characterId,
        (player) => jail?.free(player),
      ),
  };
}

// Producers for the bot. Publishing is fire-and-forget for gameplay: a failure is logged inside the
// publisher and never reaches the caller as an exception.
export function registerBridgeEvents(
  publisher: Publisher,
  auth: AuthService,
  characters: CharacterService,
): void {
  const reportLimiter = createPlayerLimiter(REPORT_RATE_LIMIT);
  const linkLimiter = createPlayerLimiter(LINK_RATE_LIMIT);

  mp.events.addCommand('report', async (player: PlayerMp, fullText: string) => {
    const session = auth.getSession(player.id);
    const character = characters.get(player.id);
    if (!session || !character) return;
    if (!reportLimiter.tryConsume(player.id)) {
      return notify(player, 'error', 'Репорт можно отправлять раз в 30 секунд');
    }

    const text = parseReportText(fullText);
    if (text === undefined) return notify(player, 'info', '/report [текст, до 500 символов]');

    const sent = await publisher.publish('report.created', {
      accountId: session.accountId,
      characterId: character.id,
      playerName: fitName(player.name),
      text,
    });
    log.info(`Report from ${describePlayer(player)}: ${sent ? 'sent' : 'not sent'}`);
    if (mp.players.exists(player)) {
      notify(player, sent ? 'success' : 'error', sent ? 'Репорт отправлен администраторам' : UNAVAILABLE);
    }
  });

  mp.events.addCommand('link', async (player: PlayerMp) => {
    const session = auth.getSession(player.id);
    if (!session) return;
    if (!linkLimiter.tryConsume(player.id)) {
      return notify(player, 'error', 'Код можно запрашивать раз в минуту');
    }

    const code = randomLinkCode();
    const sent = await publisher.publish('link.requested', linkPayload(code, session, new Date()));
    if (!mp.players.exists(player)) return;
    if (sent)
      notify(
        player,
        'success',
        `Код привязки Discord: ${code}. Введите его в Discord, он действует 10 минут`,
      );
    else notify(player, 'error', UNAVAILABLE);
  });
}
