import assert from 'node:assert/strict';
import test from 'node:test';
import { getDatabaseUrl } from '../src/lib/databaseUrl';

const databaseEnvKeys = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_OPTIONS'] as const;

function setDatabaseEnv(t: test.TestContext, values: Partial<Record<(typeof databaseEnvKeys)[number], string>>) {
  const original = Object.fromEntries(databaseEnvKeys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of databaseEnvKeys) {
      const value = original[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const key of databaseEnvKeys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
}

test('builds a MySQL URL with encoded credentials and optional parameters', (t) => {
  setDatabaseEnv(t, {
    DB_HOST: 'mysql.example.test',
    DB_PORT: '3307',
    DB_USER: 'team user',
    DB_PASSWORD: 'pass:word@1',
    DB_NAME: 'operations db',
    DB_OPTIONS: 'sslaccept=strict',
  });

  const url = new URL(getDatabaseUrl());
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.hostname, 'mysql.example.test');
  assert.equal(url.port, '3307');
  assert.equal(decodeURIComponent(url.username), 'team user');
  assert.equal(decodeURIComponent(url.password), 'pass:word@1');
  assert.equal(decodeURIComponent(url.pathname.slice(1)), 'operations db');
  assert.equal(url.searchParams.get('sslaccept'), 'strict');
});

test('rejects invalid database ports', (t) => {
  setDatabaseEnv(t, {
    DB_HOST: 'mysql.example.test',
    DB_PORT: '70000',
    DB_USER: 'user',
    DB_PASSWORD: '',
    DB_NAME: 'operations',
    DB_OPTIONS: '',
  });

  assert.throws(() => getDatabaseUrl(), /DB_PORT must be a valid port number/);
});
