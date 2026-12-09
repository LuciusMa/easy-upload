export type ProviderType = 'github' | 'cloudflare_r2';
export type CdnType = 'raw' | 'jsdelivr' | 'custom';
export type NamingStrategy = 'keep' | 'timestamp' | 'hash';
export type ConflictStrategy = 'rename' | 'skip' | 'overwrite';

export interface ProviderSafeView {
  id: number;
  provider_type: ProviderType;
  name: string;
  settings: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface GitHubSettings {
  owner: string;
  repo: string;
  branch: string;
  remoteDir?: string;
  cdnType: CdnType;
  customDomain?: string;
  namingStrategy?: NamingStrategy;
  conflictStrategy?: ConflictStrategy;
  generateDerivatives?: boolean;
}

export interface R2Settings {
  bucket: string;
  customDomain?: string;
  remoteDir?: string;
  namingStrategy?: NamingStrategy;
  conflictStrategy?: ConflictStrategy;
  generateDerivatives?: boolean;
}

export interface TestResult {
  ok: boolean;
  message: string;
}
