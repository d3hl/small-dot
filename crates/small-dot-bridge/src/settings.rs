use serde::{Deserialize, Serialize};
use std::fs;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use uuid::Uuid;

pub const DEFAULT_BIND_HOST: &str = "127.0.0.1";
pub const DEFAULT_BIND_PORT: u16 = 19420;

/// Generates a cryptographically random 64-character hex bearer token (256 bits of entropy).
pub fn generate_bearer_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

/// Validates and normalizes a bind host string (must be a valid IPv4/IPv6 address or `"localhost"`).
pub fn normalize_bind_host(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("bind host must not be empty".to_string());
    }
    if trimmed.eq_ignore_ascii_case("localhost") {
        return Ok("127.0.0.1".to_string());
    }
    let ip: IpAddr = trimmed
        .parse()
        .map_err(|_| format!("invalid bind host '{trimmed}': expected an IPv4 or IPv6 address"))?;
    Ok(ip.to_string())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeSettings {
    pub bind_host: String,
    pub port: u16,
    pub bearer_token: String,
    pub allow_unauthenticated_localhost: bool,
    #[serde(default)]
    pub chime_muted: bool,
}

impl BridgeSettings {
    pub fn generate_default() -> Self {
        Self {
            bind_host: DEFAULT_BIND_HOST.to_string(),
            port: DEFAULT_BIND_PORT,
            bearer_token: generate_bearer_token(),
            allow_unauthenticated_localhost: false,
            chime_muted: false,
        }
    }

    pub fn socket_addr(&self) -> Result<SocketAddr, String> {
        let host = normalize_bind_host(&self.bind_host)?;
        let ip: IpAddr = host
            .parse()
            .map_err(|_| format!("invalid bind host '{}'", self.bind_host))?;
        Ok(SocketAddr::new(ip, self.port))
    }

    pub fn validate_and_normalize(self) -> Result<Self, String> {
        let bind_host = normalize_bind_host(&self.bind_host)?;
        if self.port == 0 {
            return Err("port must be between 1 and 65535".to_string());
        }
        let bearer_token = self.bearer_token.trim().to_string();
        if bearer_token.is_empty() {
            return Err("bearer token must not be empty".to_string());
        }
        Ok(Self {
            bind_host,
            port: self.port,
            bearer_token,
            allow_unauthenticated_localhost: self.allow_unauthenticated_localhost,
            chime_muted: self.chime_muted,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeSettingsUpdate {
    pub bind_host: String,
    pub port: u16,
    pub allow_unauthenticated_localhost: bool,
}

impl BridgeSettingsUpdate {
    pub fn validate_and_normalize(self) -> Result<Self, String> {
        let bind_host = normalize_bind_host(&self.bind_host)?;
        if self.port == 0 {
            return Err("port must be between 1 and 65535".to_string());
        }
        Ok(Self {
            bind_host,
            port: self.port,
            allow_unauthenticated_localhost: self.allow_unauthenticated_localhost,
        })
    }
}

#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn load_or_create(&self) -> std::io::Result<BridgeSettings> {
        if let Ok(raw) = fs::read_to_string(&self.path) {
            if let Ok(mut parsed) = serde_json::from_str::<BridgeSettings>(&raw) {
                let mut needs_save = false;
                if parsed.bearer_token.trim().is_empty() {
                    parsed.bearer_token = generate_bearer_token();
                    needs_save = true;
                }
                if normalize_bind_host(&parsed.bind_host).is_err() {
                    parsed.bind_host = DEFAULT_BIND_HOST.to_string();
                    needs_save = true;
                }
                if parsed.port == 0 {
                    parsed.port = DEFAULT_BIND_PORT;
                    needs_save = true;
                }
                if needs_save {
                    self.save(&parsed)?;
                }
                return Ok(parsed);
            }
        }

        let generated = BridgeSettings::generate_default();
        self.save(&generated)?;
        Ok(generated)
    }

    pub fn save(&self, settings: &BridgeSettings) -> std::io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let serialized = serde_json::to_string_pretty(settings)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
        fs::write(&self.path, serialized)
    }
}
