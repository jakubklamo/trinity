export type Role = 'admin' | 'operator' | 'viewer';
export interface User {
  id: number; username: string; role: Role; envAccess: boolean; dockerAccess: boolean; shellAccess?: boolean; owner?: boolean; sso?: boolean; avatar: string | null; disabled: boolean; createdAt: number; lastLoginAt: number | null;
  mfa: { totp: boolean; passkeys: number; required: boolean }; mustChangePassword: boolean;
}
export interface Me { user: User; setup: { changePassword: boolean; enrollMfa: boolean }; elevated: boolean }
export interface Port { private: number; public?: number; type: string; ip?: string }
export interface Container {
  id: string; name: string; service?: string; project?: string; image: string; imageId: string;
  state: string; status: string; health?: string; created: number; ports: Port[]; self?: boolean; update?: boolean;
}
export interface Stack {
  name: string; dir: string | null; composeFile: string | null; managed: boolean;
  status: 'running' | 'partial' | 'stopped' | 'inactive'; services: string[]; containers: Container[]; hasEnv: boolean; updatedAt?: number;
  snapshots?: number; folder: string; self: boolean; updates: number;
  git?: { branch: string; commit: string | null; behind: number; pullOnUpdate: boolean };
}
export interface Snapshot {
  id: string; stack: string; kind: 'manual' | 'auto'; note: string | null; createdAt: number; createdBy: string | null;
  files: string[]; images: { service: string; ref: string; imageId: string; tag: string }[]; size: number; commit?: string | null;
}
export interface Tile {
  id: string; type: 'app' | 'note' | 'clock' | 'search' | 'system' | 'container' | 'stack' | 'links' | 'integration' | 'monitors' | 'top' | 'machine' | 'weather' | 'ups';
  w?: number; h?: number; title?: string; url?: string; icon?: string; description?: string; ping?: boolean; pingUrl?: string;
  text?: string; engine?: string; timezone?: string; container?: string; stack?: string; newTab?: boolean;
  links?: { title: string; url: string }[];
  integration?: number;
  /** machine tile: wake-on-LAN */
  mac?: string; host?: string; broadcast?: string;
  /** weather tile */
  place?: string; units?: 'c' | 'f';
  /** monitors tile: group to show ('' = all) */
  group?: string;
}
export interface Section { id: string; title: string; collapsed?: boolean; tiles: Tile[] }
export interface BoardData { sections: Section[]; settings: { monochromeIcons?: boolean } }
export interface Board { id: number; name: string; icon: string | null; position: number; data: BoardData; updatedAt: number }
