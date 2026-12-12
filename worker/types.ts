export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: {
    changes: number;
    last_row_id?: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<unknown>;
}

export interface AppEnv {
  DB: D1DatabaseLike;
  JWT_SECRET?: string;
  APP_ENV?: string;
  TIMEZONE?: string;
  CURRENCY?: string;
  ENABLE_DEMO_RESET?: string;
  PHASE_2_PUBLIC_CATALOG?: string;
}

export type PermissionAction = 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export';

export type PermissionsMap = Record<string, PermissionAction[]>;

export interface AuthUser {
  id: string;
  business_id: string;
  role_id: string;
  role_slug: string;
  role_name: string;
  full_name: string;
  email: string;
  can_access_all_branches: boolean;
  can_view_cost_and_profit: boolean;
  permissions: PermissionsMap;
  assigned_branch_ids: string[];
  default_branch_id: string | null;
  session_id: string;
}

export interface HonoVariables {
  user: AuthUser;
}
