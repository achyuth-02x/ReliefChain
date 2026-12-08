import type { AppConfig } from './config.js';
import { createDatabase, type Database } from './db/database.js';
import { AuthService } from './auth/auth.js';
import { Realtime } from './services/realtime.js';
import { SettingsService } from './services/settings.js';
import { NotificationService } from './services/notifications.js';
import { LedgerService } from './services/ledger.js';
import { WeatherService } from './services/weather.js';
import { AiClient } from './services/ai.js';
import { FileStore } from './utils/storage.js';
import { TwinService } from './services/twin.js';

export interface AppContext {
  config: AppConfig;
  db: Database;
  realtime: Realtime;
  auth: AuthService;
  settings: SettingsService;
  notify: NotificationService;
  ledger: LedgerService;
  weather: WeatherService;
  ai: AiClient;
  files: FileStore;
  twin: TwinService;
  fetchImpl: typeof fetch;
  startedAt: Date;
}

export function createContext(config: AppConfig, overrides: { db?: Database; fetchImpl?: typeof fetch } = {}): AppContext {
  const db = overrides.db ?? createDatabase({ url: config.databaseUrl, ssl: config.databaseSsl, pgliteDir: config.pgliteDataDir });
  const fetchImpl = overrides.fetchImpl ?? fetch;
  const realtime = new Realtime();
  const settings = new SettingsService(db);
  const notify = new NotificationService(db, realtime);
  const ledger = new LedgerService(
    db,
    {
      enabled: config.chainEnabled,
      rpcUrl: config.chainRpcUrl,
      privateKey: config.chainPrivateKey,
      contractAddress: config.chainContractAddress,
      deploymentFile: config.chainDeploymentFile,
      chainId: config.chainId,
    },
    () => realtime.change('blockchain', 'updated'),
  );
  return {
    config,
    db,
    realtime,
    auth: new AuthService(db, config),
    settings,
    notify,
    ledger,
    weather: new WeatherService(db, settings, notify, realtime, { baseUrl: config.openMeteoUrl, cacheMinutes: config.weatherCacheMinutes }, fetchImpl),
    ai: new AiClient(config.aiServiceUrl, config.aiTimeoutMs, fetchImpl, config.aiFallback),
    files: new FileStore(config.uploadDir),
    twin: new TwinService(db, realtime),
    fetchImpl,
    startedAt: new Date(),
  };
}
