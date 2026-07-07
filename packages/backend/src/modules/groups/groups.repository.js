import crypto from "node:crypto";

export class GroupsRepository {
  constructor(databaseManager) {
    this._databaseManager = databaseManager;
  }

  get db() {
    return this._databaseManager.db;
  }

  async list() {
    const query = this.db("groups").where({ is_deleted: 0 });
    query.orderBy("created_at", "desc");
    const groups = await query;

    const countQuery = this.db("profiles").select("group_id").count({ count: "*" }).where({ is_deleted: 0 }).whereNotNull("group_id");
    const counts = await countQuery.groupBy("group_id");

    const countsMap = counts.reduce((acc, row) => {
      acc[row.groupId] = Number(row.count || 0);
      return acc;
    }, {});

    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description || "",
      color: g.color || "#64748b",
      profileCount: countsMap[g.id] || 0,
      createdAt: g.createdAt,
    }));
  }

  async getUncategorizedCount() {
    const query = this.db("profiles")
      .count({ count: "*" })
      .where({ is_deleted: 0 })
      .andWhere((b) => b.whereNull("group_id").orWhere("group_id", ""));
    const row = await query.first();
    const countVal = row?.count ?? row?.["count(*)"] ?? 0;
    return Number(countVal);
  }

  async create(input) {
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const row = {
      id,
      name: input.name,
      description: input.description || "",
      color: input.color || "#64748b",
      is_deleted: 0,
      cloud_synced: 0,
      created_at: now,
      updated_at: now,
    };
    await this.db("groups").insert(row);
    return {
      id,
      name: input.name,
      description: input.description || "",
      color: input.color || "#64748b",
      profileCount: 0,
      createdAt: now,
    };
  }

  async update(id, input) {
    const updates = {
      updated_at: new Date().toISOString(),
      cloud_synced: 0,
    };
    if (input.name !== undefined) updates.name = input.name;
    if (input.description !== undefined) updates.description = input.description;
    if (input.color !== undefined) updates.color = input.color;

    const query = this.db("groups").where({ id });
    const count = await query.update(updates);
    return count > 0;
  }

  async delete(id) {
    const query = this.db("groups").where({ id });
    const count = await query.update({
      is_deleted: 1,
      cloud_synced: 0,
      updated_at: new Date().toISOString(),
    });
    if (count > 0) {
      await this.db("profiles").where({ group_id: id }).update({
        group_id: null,
        updated_at: new Date().toISOString(),
      });
    }
    return count > 0;
  }
}
