import amqp, { type Channel, type ChannelModel } from 'amqplib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/server/core/logger';
import {
  BridgeConnection,
  DEAD_LETTER_QUEUE,
  declareTopology,
} from '../../src/server/modules/bridge/bridge.connection';
import { QUEUES, type ToGameMessage } from '../../src/server/modules/bridge/bridge.messages';

// Real RabbitMQ (service container in CI). Skipped when AMQP_URL is not set, like the bot's own tests
// would need a broker too.
const AMQP_URL = process.env.AMQP_URL;
const log = createLogger('bridge-test');

const ID = '3f2a9c1e-5b7d-4e8a-9c3b-1a2b3c4d5e6f';
const AT = '2026-12-01T10:00:00.000Z';
const reply = { reportId: 7, characterId: 3, adminName: 'Admin', text: 'Разберёмся' };

async function waitFor<T>(read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for RabbitMQ');
}

async function readOne(channel: Channel, queue: string): Promise<unknown> {
  const message = await waitFor(async () => {
    const got = await channel.get(queue, { noAck: true });
    return got === false ? undefined : got;
  });
  return JSON.parse(message.content.toString('utf8'));
}

describe.skipIf(!AMQP_URL)('RabbitMQ bridge', () => {
  let amqpConnection: ChannelModel;
  let channel: Channel;
  let bridge: BridgeConnection;
  let received: ToGameMessage[];

  beforeAll(async () => {
    amqpConnection = await amqp.connect(AMQP_URL!);
    channel = await amqpConnection.createChannel();
    await declareTopology(channel);
  });

  beforeEach(async () => {
    await bridge?.close();
    for (const queue of [QUEUES.toBridge, QUEUES.toGame, DEAD_LETTER_QUEUE]) await channel.purgeQueue(queue);
    received = [];
    bridge = new BridgeConnection(AMQP_URL!, log);
    bridge.start((message) => {
      received.push(message);
      return Promise.resolve();
    });
    await waitFor(async () =>
      (await bridge.publish('report.reply_undelivered', { reportId: 1 })) ? true : undefined,
    );
    await channel.purgeQueue(QUEUES.toBridge);
  });

  afterAll(async () => {
    await bridge?.close();
    await channel?.close();
    await amqpConnection?.close();
  });

  const sendToGame = (message: unknown) =>
    channel.sendToQueue(QUEUES.toGame, Buffer.from(JSON.stringify(message)), { persistent: true });

  it('publishes a contract envelope to bridge.inbox', async () => {
    const sent = await bridge.publish('report.created', {
      accountId: 1,
      characterId: 2,
      playerName: 'John Smith',
      text: 'help',
    });
    expect(sent).toBe(true);

    expect(await readOne(channel, QUEUES.toBridge)).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'report.created',
      at: expect.stringMatching(/Z$/),
      payload: { accountId: 1, characterId: 2, playerName: 'John Smith', text: 'help' },
    });
  });

  it('hands a valid game.inbox message to the handler', async () => {
    const message = { id: ID, type: 'report.reply', at: AT, payload: reply };
    sendToGame(message);

    await waitFor(() => (received.length > 0 ? true : undefined));
    expect(received).toEqual([message]);
  });

  it('dead-letters a message that fails validation, without calling the handler', async () => {
    const invalid = { id: ID, type: 'report.reply', at: AT, payload: { ...reply, text: '' } };
    sendToGame(invalid);

    expect(await readOne(channel, DEAD_LETTER_QUEUE)).toEqual(invalid);
    expect(received).toEqual([]);
  });

  it('dead-letters a message that is not JSON', async () => {
    channel.sendToQueue(QUEUES.toGame, Buffer.from('not json'), { persistent: true });

    const dead = await waitFor(async () => {
      const got = await channel.get(DEAD_LETTER_QUEUE, { noAck: true });
      return got === false ? undefined : got;
    });
    expect(dead.content.toString('utf8')).toBe('not json');
  });

  it('keeps running and reports a failed publish while RabbitMQ is unreachable', async () => {
    const offline = new BridgeConnection('amqp://127.0.0.1:1', log);
    offline.start(() => Promise.resolve());

    expect(await offline.publish('report.reply_undelivered', { reportId: 1 })).toBe(false);
    await offline.close();
  });
});
