export interface SecretStorePort {
  readonly backend: 'keyring' | 'webcrypto' | 'memory';
  get(ref: string): Promise<string | null>;
  set(ref: string, value: string): Promise<void>;
  delete(ref: string): Promise<void>;
  isAvailable(): Promise<boolean>;
}