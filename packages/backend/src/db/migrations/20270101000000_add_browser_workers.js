/** Create the canonical browser_workers table and copy any legacy settings.browser_worker_* row non-destructively. */
export async function up(knex) {
  const exists = await knex.schema.hasTable("browser_workers");
  if (!exists) {
    await knex.schema.createTable("browser_workers", (table) => {
      table.text("id").primary();
      table.text("name").notNullable();
      table.text("url").notNullable();
      table.text("token");
      table.integer("is_default").notNullable().defaultTo(0);
      table.integer("max_sessions").notNullable().defaultTo(5);
      table.text("labels_json").notNullable().defaultTo("{}");
      table.text("source").notNullable().defaultTo("ui");
      table.text("created_at").notNullable().defaultTo(knex.fn.now());
      table.text("updated_at").notNullable().defaultTo(knex.fn.now());
    });
  }

  const countRow = await knex("browser_workers").count({ count: "*" }).first();
  const count = Number(countRow?.count ?? countRow?.["count(*)"] ?? 0);
  if (count > 0) return;

  if (await knex.schema.hasTable("settings")) {
    const rows = await knex("settings")
      .select("key", "value")
      .whereIn("key", ["browser_worker_url", "browser_worker_token"]);

    const map = new Map(rows.map((row) => [String(row.key), String(row.value ?? "").trim()]));
    const legacyUrl = (map.get("browser_worker_url") || "").replace(/\/+$/u, "");
    const legacyToken = map.get("browser_worker_token") || "";

    if (legacyUrl) {
      const now = new Date().toISOString();
      await knex("browser_workers").insert({
        created_at: now,
        id: "default",
        is_default: 1,
        labels_json: "{}",
        max_sessions: 5,
        name: "Primary Worker",
        source: "settings",
        token: legacyToken || null,
        updated_at: now,
        url: legacyUrl,
      });
    }
  }
}


export async function down(knex) {
  await knex.schema.dropTableIfExists("browser_workers");
}
