/**
 * Add runtime infrastructure tables for native multi-context browser management.
 *
 * runtime_hosts        — one row per Chromium process (RuntimeHost)
 * runtime_contexts     — one row per BrowserContext inside a host (RuntimeContext)
 * runtime_context_events — audit log for context lifecycle events
 *
 * @param { import("knex").Knex } knex
 */
export async function up(knex) {
  const isPostgres = knex.client.config.client === "pg" || knex.client.config.client === "postgresql";
  const defaultNow = isPostgres ? knex.fn.now() : knex.raw("(strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))");

  await knex.schema
    .createTableIfNotExists("runtime_hosts", (t) => {
      t.text("id").primary();
      t.text("profile_id");
      t.integer("process_id");
      t.integer("cdp_port");
      t.integer("display");
      t.text("user_data_dir");
      t.text("host_family_key");
      t.text("browser_version");
      t.text("status").notNullable().defaultTo("starting");
      t.integer("active_context_count").notNullable().defaultTo(0);
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("last_seen_at").notNullable().defaultTo(defaultNow);

      t.index("profile_id", "idx_runtime_hosts_profile");
      t.index("status", "idx_runtime_hosts_status");
    })
    .createTableIfNotExists("runtime_contexts", (t) => {
      t.text("id").primary();
      t.text("runtime_host_id").notNullable();
      t.text("profile_id");
      t.text("browser_context_id");
      t.text("state").notNullable().defaultTo("requested");
      t.text("fingerprint_digest");
      t.text("proxy_digest");
      t.integer("config_version").notNullable().defaultTo(1);
      t.text("storage_mode").notNullable().defaultTo("ephemeral");
      t.text("lease_owner");
      t.text("expires_at");
      t.text("created_at").notNullable().defaultTo(defaultNow);
      t.text("activated_at");
      t.text("disposed_at");
      t.text("dispose_reason");

      t.index("runtime_host_id", "idx_runtime_contexts_host");
      t.index("profile_id", "idx_runtime_contexts_profile");
      t.index("state", "idx_runtime_contexts_state");
      t.index("browser_context_id", "idx_runtime_contexts_browser_ctx");
    })
    .createTableIfNotExists("runtime_context_events", (t) => {
      t.text("id").primary();
      t.text("context_id").notNullable();
      t.text("event_type").notNullable();
      t.text("config_digest");
      t.text("actor");
      t.text("error_code");
      t.text("created_at").notNullable().defaultTo(defaultNow);

      t.index("context_id", "idx_runtime_ctx_events_ctx");
      t.index("event_type", "idx_runtime_ctx_events_type");
    });
}


/**
 * @param { import("knex").Knex } knex
 */
export async function down(knex) {
  await knex.schema.dropTableIfExists("runtime_context_events");
  await knex.schema.dropTableIfExists("runtime_contexts");
  await knex.schema.dropTableIfExists("runtime_hosts");
}
