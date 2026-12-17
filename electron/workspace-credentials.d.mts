export interface WorkspaceCredential {
  section: string;
  field: string;
  name: string;
  env: string;
}

export declare const WORKSPACE_CREDENTIALS: readonly WorkspaceCredential[];

export declare function migrateWorkspaceCredentials(config: unknown, credentials: Record<string, string>): {
  config: unknown;
  credentials: Record<string, string>;
  configChanged: boolean;
  credentialsChanged: boolean;
};

export declare function migrateWorkspaceConfigFile(options: {
  configPath: string;
  credentials: Record<string, string>;
  save: (credentials: Record<string, string>) => Promise<void> | void;
  log: (line: string) => void;
}): Promise<Record<string, string>>;

export declare function workspaceCredentialEnv(credentials: Record<string, string> | undefined): Record<string, string>;
