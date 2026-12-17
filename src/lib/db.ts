import initSqlJs, { type Database } from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'

const KEY = 'sqlite-db'

// ponytail: whole DB serialized to localStorage (~5MB cap); move to IndexedDB/OPFS if it grows.
export async function openDb(): Promise<Database> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  const saved = localStorage.getItem(KEY)
  const db = saved
    ? new SQL.Database(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)))
    : new SQL.Database()
  db.run('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)')
  return db
}

export function saveDb(db: Database) {
  let bin = ''
  for (const b of db.export()) bin += String.fromCharCode(b)
  localStorage.setItem(KEY, btoa(bin))
}
