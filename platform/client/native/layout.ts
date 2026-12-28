import { Database } from "bun:sqlite"
import { lstatSync, mkdirSync, writeFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"

const namespace = "opencode.global.dat"
const marker = "prism.projectSidebar.v1"
const navigation = { mode: "sessions", sidebarSort: "recent", groupBy: "project", manualGroupBy: "project" }
const layout = { sidebar: { opened: true } }
type Result = "seeded" | "updated" | "unchanged" | "skipped"

// Rune imports this file on first launch. Once imported, its own SQLite store is authoritative.
export function prepareLayout(root: string): Result {
  try {
    if (!isAbsolute(root)) return "skipped"
    const dir = join(root, "data", "rune-opencode")
    for (const path of [root, join(root, "data"), dir]) {
      const entry = lstatSync(path, { throwIfNoEntry: false })
      if (entry && !entry.isDirectory()) return "skipped"
    }
    const path = join(dir, "opencode.sqlite")
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      // Use Simplified Chinese on first launch only. Existing profiles keep their language.
      const seed = { "settings.v3": { navigation }, language: { locale: "zh" }, layout, [marker]: true }
      writeFileSync(join(dir, namespace), JSON.stringify(seed), { flag: "wx", mode: 0o600 })
      return "seeded"
    }
    if (!file.isFile() || file.nlink !== 1 || !file.size) return "skipped"
    using db = new Database(path, { readwrite: true, strict: true })
    db.exec("PRAGMA busy_timeout=0; PRAGMA trusted_schema=OFF")
    return db.transaction(() => migrate(db)).immediate()
  } catch {
    // A busy, unreadable or newer profile must not block launching the desktop.
    return "skipped"
  }
}

function migrate(db: Database): Result {
  const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version >>> 16
  if (version !== 1 && version !== 2) return "skipped"
  if (!db.query("SELECT 1 FROM migration WHERE id='20261111000000_rune-storage'").get()) return "skipped"
  const read = db.query<{ value: string }, [string, string]>("SELECT value FROM state WHERE name=? AND key=?")
  if (read.get(namespace, marker)) return "unchanged"

  function object(key: string) {
    const value = JSON.parse(read.get(namespace, key)?.value ?? "{}") as unknown
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error()
    return value as Record<string, unknown>
  }
  // Merge in SQLite so unrelated fields (including large integer IDs) never round-trip through JS.
  const update = db.query(`
    INSERT INTO state(name,key,value,updated_at) VALUES (?,?,?,?)
    ON CONFLICT(name,key) DO UPDATE SET value=json_patch(state.value,excluded.value),updated_at=excluded.updated_at
  `)
  const now = Date.now()
  function patch(key: string, value: object | boolean) {
    update.run(namespace, key, JSON.stringify(value), now)
  }
  const settings = object("settings.v3")
  const legacy = object("rune.settings")
  const current = object("layout")
  for (const section of [settings.navigation, current.sidebar, legacy.newNavigation]) {
    if (section !== undefined && (!section || typeof section !== "object" || Array.isArray(section))) return "skipped"
  }
  // Older profiles load rune.settings before splitting it into settings.v3 on first launch.
  const defaults = { ...navigation, enabled: null }
  if ("showAgentPicker" in legacy) patch("rune.settings", { newNavigation: defaults })
  patch("settings.v3", { navigation: defaults })
  patch("layout", layout)
  patch(marker, true)

  // Mirror opencode-storage/native/boot_record.rs::unstamp. Let Rune rebuild its first-frame
  // cache from state without discarding the existing boot record or its draft journal.
  const stamp = db.query<{ application_id: number }, []>("PRAGMA application_id").get()!.application_id
  db.exec("PRAGMA application_id=" + ((stamp + 1) | 0))
  return "updated"
}
