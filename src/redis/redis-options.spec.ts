import { redisOptionsFromUrl } from './redis-options.js';

describe('redisOptionsFromUrl', () => {
  it('reads host, port, credentials and db', () => {
    expect(redisOptionsFromUrl('redis://user:p%40ss@redis:6380/2')).toEqual({
      host: 'redis',
      port: 6380,
      username: 'user',
      password: 'p@ss',
      db: 2,
    });
  });

  it('defaults the port and turns on TLS for rediss://', () => {
    expect(redisOptionsFromUrl('rediss://cache.example.com')).toEqual({
      host: 'cache.example.com',
      port: 6379,
      tls: {},
    });
  });

  it('rejects other schemes', () => {
    expect(() => redisOptionsFromUrl('http://x')).toThrow(/REDIS_URL/);
  });
});
