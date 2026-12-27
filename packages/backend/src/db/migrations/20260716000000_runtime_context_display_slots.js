/** Persist native Interactive display-slot ownership across API restarts. */
export async function up(knex) {
  const hostColumns = ["display_slot_capacity", "display_slot_columns", "display_slot_width", "display_slot_height"];
  const missingHostColumns = [];
  for (const column of hostColumns) {
    if (!(await knex.schema.hasColumn("runtime_hosts", column))) missingHostColumns.push(column);
  }
  if (missingHostColumns.length) {
    await knex.schema.alterTable("runtime_hosts", (t) => {
      if (missingHostColumns.includes("display_slot_capacity")) t.integer("display_slot_capacity");
      if (missingHostColumns.includes("display_slot_columns")) t.integer("display_slot_columns");
      if (missingHostColumns.includes("display_slot_width")) t.integer("display_slot_width");
      if (missingHostColumns.includes("display_slot_height")) t.integer("display_slot_height");
    });
  }

  const contextColumns = ["interaction_mode", "interactive_target_id", "interactive_window_id", "display_slot_index", "display_slot_x", "display_slot_y", "display_slot_width", "display_slot_height"];
  const missingContextColumns = [];
  for (const column of contextColumns) {
    if (!(await knex.schema.hasColumn("runtime_contexts", column))) missingContextColumns.push(column);
  }
  if (missingContextColumns.length) {
    await knex.schema.alterTable("runtime_contexts", (t) => {
      if (missingContextColumns.includes("interaction_mode")) t.text("interaction_mode").notNullable().defaultTo("automation");
      if (missingContextColumns.includes("interactive_target_id")) t.text("interactive_target_id");
      if (missingContextColumns.includes("interactive_window_id")) t.text("interactive_window_id");
      if (missingContextColumns.includes("display_slot_index")) t.integer("display_slot_index");
      if (missingContextColumns.includes("display_slot_x")) t.integer("display_slot_x");
      if (missingContextColumns.includes("display_slot_y")) t.integer("display_slot_y");
      if (missingContextColumns.includes("display_slot_width")) t.integer("display_slot_width");
      if (missingContextColumns.includes("display_slot_height")) t.integer("display_slot_height");
    });
  }
}


export async function down(knex) {
  const hasContextSlot = await knex.schema.hasColumn("runtime_contexts", "display_slot_index");
  if (hasContextSlot) {
    await knex.schema.alterTable("runtime_contexts", (t) => {
      t.dropColumns("interaction_mode", "interactive_target_id", "interactive_window_id", "display_slot_index", "display_slot_x", "display_slot_y", "display_slot_width", "display_slot_height");
    });
  }

  const hasHostCapacity = await knex.schema.hasColumn("runtime_hosts", "display_slot_capacity");
  if (hasHostCapacity) {
    await knex.schema.alterTable("runtime_hosts", (t) => {
      t.dropColumns("display_slot_capacity", "display_slot_columns", "display_slot_width", "display_slot_height");
    });
  }
}
