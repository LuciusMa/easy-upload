export interface AuthStatus {
  authEnabled: boolean;
  initialized: boolean;
  deployMode: string;
}

export interface LoginResult {
  token: string;
  username: string;
  /** true 表示仍使用初始密码，前端需要先引导修改密码 */
  mustChangePassword: boolean;
}

export interface MeResult {
  username: string;
  mustChangePassword: boolean;
}
