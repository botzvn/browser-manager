export interface CountRow {
  [key: string]: unknown;
  count?: unknown;
}


export interface GroupCountRow {
  count?: unknown;
  groupId?: string;
}


export interface GroupInput {
  color?: string;
  description?: string;
  id?: string;
  name: string;
}


export interface GroupRequest {
  body: GroupInput & GroupUpdateInput;
  params: Record<string, string>;
}


export interface GroupResponse {
  json(body: unknown): GroupResponse;
  status(code: number): GroupResponse;
}


export interface GroupRow {
  color?: string | null;
  createdAt?: string;
  description?: string | null;
  id: string;
  name: string;
}


export interface GroupSummary {
  color: string;
  createdAt: string | undefined;
  description: string;
  id: string;
  name: string;
  profileCount: number;
}


export interface GroupUpdateInput {
  color?: string;
  description?: string;
  name?: string;
}
