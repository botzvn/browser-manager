import { randomUUID } from 'node:crypto';

import { AppError } from '../../errors.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../database.interface.js';
import type { CountRow, GroupCountRow, GroupInput } from './groups.interface.js';
import type { GroupRow, GroupSummary, GroupUpdateInput } from './groups.interface.js';


export class GroupsRepository {
  declare _databaseManager: Pick<DatabaseManagerLike, 'db'>;

  constructor(databaseManager: Pick<DatabaseManagerLike, 'db'>) {
    this._databaseManager = databaseManager;
  }

  get db(): Knex {
    if (!this._databaseManager.db) {
      throw new AppError('Database not initialized', 500, 'DATABASE_NOT_INITIALIZED');
    }

    return this._databaseManager.db;
  }

  async list(): Promise<GroupSummary[]> {
    const query = this.db('groups').where({ is_deleted: 0 });
    query.orderBy('created_at', 'desc');
    const groups = (await query) as GroupRow[];

    const countQuery = this.db('profiles')
      .select('group_id')
      .count({ count: '*' })
      .where({ is_deleted: 0 })
      .whereNotNull('group_id');

    const counts = (await countQuery.groupBy('group_id')) as GroupCountRow[];

    const countsMap: Record<string, number> = {};
    for (const row of counts) {
      if (row.groupId) {
        countsMap[row.groupId] = Number(row.count ?? 0);
      }
    }

    return groups.map((group) => ({
      color: group.color ?? '#64748b',
      createdAt: group.createdAt,
      description: group.description ?? '',
      id: group.id,
      name: group.name,
      profileCount: countsMap[group.id] ?? 0,
    }));
  }

  async getUncategorizedCount(): Promise<number> {
    const query = this.db('profiles')
      .count({ count: '*' })
      .where({ is_deleted: 0 })
      .andWhere((builder) => builder.whereNull('group_id').orWhere('group_id', ''));

    const row = (await query.first()) as CountRow | undefined;
    const countVal = row?.count ?? row?.['count(*)'] ?? 0;

    return Number(countVal);
  }

  async create(input: GroupInput): Promise<GroupSummary> {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();

    const row = {
      cloud_synced: 0,
      color: input.color ?? '#64748b',
      created_at: now,
      description: input.description ?? '',
      id,
      is_deleted: 0,
      name: input.name,
      updated_at: now,
    };

    await this.db('groups').insert(row);

    return {
      color: input.color ?? '#64748b',
      createdAt: now,
      description: input.description ?? '',
      id,
      name: input.name,
      profileCount: 0,
    };
  }

  async update(id: string, input: GroupUpdateInput): Promise<boolean> {
    const updates: Record<string, unknown> = {
      cloud_synced: 0,
      updated_at: new Date().toISOString(),
    };

    if (input.name !== undefined) updates.name = input.name;
    if (input.description !== undefined) updates.description = input.description;
    if (input.color !== undefined) updates.color = input.color;

    const count = await this.db('groups').where({ id }).update(updates);

    return count > 0;
  }

  async delete(id: string): Promise<boolean> {
    const count = await this.db('groups').where({ id }).update({
      cloud_synced: 0,
      is_deleted: 1,
      updated_at: new Date().toISOString(),
    });

    if (count > 0) {
      await this.db('profiles').where({ group_id: id }).update({
        group_id: null,
        updated_at: new Date().toISOString(),
      });
    }

    return count > 0;
  }
}
