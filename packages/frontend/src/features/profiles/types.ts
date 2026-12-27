export interface ProfileData {
  id: string;
  name: string;
  os: string;
  browser_type: string;
  proxy_type: string | null;
  proxy_host: string | null;
  proxy_port: number | null;
  proxy_username: string | null;
  proxy_password: string | null;
  proxy_reset_url: string | null;
  platform_url: string | null;
  platform_tabs: string | null;
  platform_username: string | null;
  platform_password: string | null;
  platform_2fa: string | null;
  fingerprint: Record<string, unknown>;
  startup_args?: string[];
  resource_saving_mode?: ResourceSavingMode;
  performance_mode?: ResourceSavingMode;
  media_saving_mode?: MediaSavingMode;
  blocked_urls?: string[];
  rendering_mode?: RenderingMode;
  rendering_strategy?: RenderingStrategy;
  memory_mode?: MemoryMode;
  runtime_scale_mode?: RuntimeScaleMode;
  runtime_scale?: number;
  timer_throttling_mode?: TimerThrottlingMode;
  notes: string;
  tags: string;
  status: "running" | "stopped";
  wsEndpoint?: string;
  updated_at: string;
  user_agent?: string;
  group_id?: string;
  group_name?: string;
  group_color?: string;
  // Per-profile runtime mode — controls whether this profile uses a shared
  // native BrowserContext (native_context) or its own Chromium process (dedicated_process).
  runtimeMode?: "native_context" | "dedicated_process";
  nativeDisplayStrategy?: NativeDisplayStrategy;
  concurrency_config?: ConcurrencyConfig | null;
  // Native context mode runtime fields (populated when runtimeMode=native_context and running)
  nativeFingerprint?: boolean;
  hostId?: string;
  contextId?: string;
  hostCdpUrl?: string;
}

export interface FingerprintHardwareOptions {
  canvas?: boolean;
  webgl?: boolean;
  audioContext?: boolean;
  mediaDevices?: boolean;
  clientRects?: boolean;
  speechVoices?: boolean;
  networkInfo?: boolean;
}

export interface FingerprintOptions {
  webrtc?: string;
  webrtc_ip?: string;
  timezone?: string;
  location?: string;
  language?: string;
  custom_language?: string;
  display_language?: string;
  custom_display_language?: string;
  resolution?: string;
  custom_resolution?: string;
  fonts?: string;
  custom_fonts?: string;
  hardware?: FingerprintHardwareOptions;
}

export interface CreateProfilePayload {
  name: string;
  os?: string;
  browser_type?: string;
  proxy_type?: string;
  proxy_host?: string;
  proxy_port?: number;
  proxy_username?: string;
  proxy_password?: string;
  proxy_reset_url?: string;
  platform_url?: string;
  platform_tabs?: string;
  platform_username?: string;
  platform_password?: string;
  platform_2fa?: string;
  fingerprint?: Record<string, unknown>;
  startup_args?: string[];
  resource_saving_mode?: ResourceSavingMode;
  performance_mode?: ResourceSavingMode;
  media_saving_mode?: MediaSavingMode;
  blocked_urls?: string[];
  rendering_mode?: RenderingMode;
  rendering_strategy?: RenderingStrategy;
  memory_mode?: MemoryMode;
  runtime_scale_mode?: RuntimeScaleMode;
  runtime_scale?: number;
  timer_throttling_mode?: TimerThrottlingMode;
  runtime_mode?: RuntimeMode;
  native_display_strategy?: NativeDisplayStrategy;
  concurrency_config?: ConcurrencyConfig | null;
  notes?: string;
  tags?: string;
  user_agent?: string;
  group_id?: string;
  device_memory?: number;
  hardware_concurrency?: number;
  fingerprint_options?: Omit<FingerprintOptions, "custom_language" | "display_language" | "custom_display_language" | "resolution" | "custom_resolution" | "fonts" | "custom_fonts">;
}

export type ResourceSavingMode = "off" | "light" | "balanced" | "maximum";
export type PerformanceMode = ResourceSavingMode;
export type RuntimeMode = "native_context" | "dedicated_process";
export type NativeDisplayStrategy = "isolated_slots" | "virtual_monitors";
export type ConcurrencyPreset =
  | "single_window"
  | "multi_tab_single_window"
  | "multi_window_multi_slot"
  | "multi_window_single_slot"
  | "multi_context_multi_slot"
  | "multi_context_single_slot";
export type ContextIsolation = "shared" | "isolated_seeded" | "isolated_clean";
export type WindowMode = "exclusive_window" | "shared_window_tabs" | "separate_windows";
export type SlotMode = "single_slot" | "multi_slot";
export interface ConcurrencyConfig {
  preset?: ConcurrencyPreset;
  contextIsolation?: ContextIsolation;
  windowMode?: WindowMode;
  slotMode?: SlotMode;
}
export type MediaSavingMode =
  | "off"
  | "block-autoplay"
  | "block-media" // legacy — treated as block-media-extend
  | "block-media-default" // only default patterns from config-api
  | "block-media-custom" // only user-defined patterns
  | "block-media-extend"; // default + user-defined
export type RenderingMode = "inherit" | "off" | "light" | "balanced" | "maximum";
export type RenderingStrategy = "adaptive" | "fixed-frame-rate";
export type MemoryMode = "inherit" | "off" | "light" | "balanced" | "maximum";
export type RuntimeScaleMode = "off" | "half" | "custom";
export type TimerThrottlingMode = "off" | "balanced" | "maximum";

export type ProfileForm = Omit<CreateProfilePayload, "fingerprint_options"> & {
  ua_os?: string;
  ua_version?: string;
  ua_full_version?: string;
  fingerprint_options?: FingerprintOptions;
  startup_args?: string[];
};

export interface ProxyCheckResult {
  ok: boolean;
  ip?: string;
  country?: string;
  city?: string;
  org?: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
  languages?: string;
  error?: string;
}

export type WebglOption = {
  id?: number;
  renderer: string;
  vendor: string;
  unmaskedVendor: string;
  unmaskedRenderer: string;
  label?: string;
  tier?: string;
};

export type WebglOptionsResponse = {
  tier: string;
  platform?: string;
  options: WebglOption[];
  lockedCount?: number;
  totalCount: number;
};

export interface ProfileFormMappingResult {
  form: ProfileForm;
  storedUnmaskedRenderer: string;
}
