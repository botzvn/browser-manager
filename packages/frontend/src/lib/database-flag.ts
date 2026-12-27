/** Remembers that the database is set up, so later page loads need not ask the server. */
const KEY = 'botzvn.databaseConfigured';


export function isDatabaseKnownConfigured(): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1';
}


export function rememberDatabaseConfigured(configured: boolean): void {
  if (typeof localStorage === 'undefined') return;

  if (configured) localStorage.setItem(KEY, '1');
  else localStorage.removeItem(KEY);
}


/** The server says it has no database after all: forget the flag and reload into the setup screen. */
export function handleDatabaseNotReady(code: string): void {
  if (code !== 'DB_NOT_READY' || !isDatabaseKnownConfigured()) return;

  rememberDatabaseConfigured(false);
  window.location.reload();
}
