import 'dotenv/config';

export function getDatabaseUrl() {
  const host = process.env.DB_HOST?.trim();
  const username = process.env.DB_USER?.trim();
  const password = process.env.DB_PASSWORD ?? '';
  const database = process.env.DB_NAME?.trim();

  if (!host || !username || !database) {
    throw new Error('Set DB_HOST, DB_USER, and DB_NAME to configure the MySQL connection.');
  }

  const port = process.env.DB_PORT?.trim() || '3306';
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('DB_PORT must be a valid port number between 1 and 65535.');
  }

  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const options = process.env.DB_OPTIONS?.trim();
  const query = options ? (options.startsWith('?') ? options : `?${options}`) : '';
  return `mysql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${formattedHost}:${port}/${encodeURIComponent(database)}${query}`;
}
