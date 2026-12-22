import 'dotenv/config';

export function getDatabaseUrl() {
  const host = process.env.DB_HOST?.trim();
  const username = process.env.DB_USER?.trim();
  const password = process.env.DB_PASSWORD ?? '';
  const database = process.env.DB_NAME?.trim();

  if (!host || !username || !database) {
    throw new Error('Set DB_HOST, DB_USER, and DB_NAME to configure the MySQL connection.');
  }

  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const options = process.env.DB_OPTIONS?.trim();
  const query = options ? (options.startsWith('?') ? options : `?${options}`) : '';
  return `mysql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${formattedHost}/${encodeURIComponent(database)}${query}`;
}
