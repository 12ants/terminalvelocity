import { describe, expect, it } from 'vitest';
import { authorize, type Signer } from '../../api/realtime/auth';

const signer: Signer = {
  authenticateChannel: (socketId, channel, channelData) => ({ auth: `sig:${socketId}:${channel}`, channel_data: channelData }),
};
const post = (body: unknown, url = '/api/realtime/auth?uid=abc123def&name=Ada') => authorize({ method: 'POST', url, body }, signer);

describe('realtime auth', () => {
  it('signs a join to a room as the player named in the URL', () => {
    const { status, body } = post({ socket_id: '123.456', channel_name: 'presence-tv-friday' });
    expect(status).toBe(200);
    expect(body).toEqual({
      auth: 'sig:123.456:presence-tv-friday',
      channel_data: JSON.stringify({ user_id: 'abc123def', user_info: { name: 'Ada' } }),
    });
  });

  it('signs the socket ids Apinator really issues', () => {
    expect(post({ socket_id: 'node-eu-apinator-dp-eu-1.1144505', channel_name: 'presence-tv-a' }).status).toBe(200);
  });

  it('reads a form-encoded or text body as well', () => {
    expect(post('socket_id=1.2&channel_name=presence-tv-a').status).toBe(200);
    expect(post(JSON.stringify({ socket_id: '1.2', channel_name: 'presence-tv-a' })).status).toBe(200);
  });

  it('cleans the name, and gives a blank one a guest name', () => {
    const named = (url: string) => JSON.parse((post({ socket_id: '1.2', channel_name: 'presence-tv-a' }, url).body as { channel_data: string }).channel_data).user_info.name;
    expect(named('/x?uid=abc123&name=%20A%00b%20%20c%20' + 'x'.repeat(40))).toHaveLength(20);
    expect(named('/x?uid=abc123')).toBe('Guest');
  });

  it('signs nothing but room channels', () => {
    expect(post({ socket_id: '1.2', channel_name: 'private-secrets' }).status).toBe(403);
    expect(post({ socket_id: '1.2', channel_name: 'presence-tv-' + 'a'.repeat(40) }).status).toBe(403);
    expect(post({ socket_id: '1.2', channel_name: 'presence-tv-A B' }).status).toBe(403);
  });

  it('refuses a bad socket, a bad user, and anything but POST', () => {
    expect(post({ socket_id: 'a b;', channel_name: 'presence-tv-a' }).status).toBe(400);
    expect(post({ socket_id: '1.2', channel_name: 'presence-tv-a' }, '/x?uid=!!').status).toBe(400);
    expect(authorize({ method: 'GET', url: '/x' }, signer).status).toBe(405);
  });
});
