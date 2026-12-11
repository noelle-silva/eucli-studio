export function createRelayActions(deps: {
  relaySettingsController: any
}) {
  const { relaySettingsController } = deps

  return {
    refreshRelayKeys: (force?: any) => relaySettingsController.refreshKeys(force === true),
    addRelayKey: (name: any, expiresAt: any) =>
      relaySettingsController.addKey(String(name || ''), expiresAt === null ? null : String(expiresAt || '') || null),
    revealRelayKey: (id: any) => relaySettingsController.revealKey(String(id || '')),
    setRelayKeyEnabled: (id: any, enabled: any) =>
      relaySettingsController.setKeyEnabled(String(id || ''), enabled === true),
    setRelayKeyExpiration: (id: any, expiresAt: any) =>
      relaySettingsController.setKeyExpiration(
        String(id || ''),
        expiresAt === null ? null : String(expiresAt || '') || null,
      ),
    deleteRelayKey: (id: any) => relaySettingsController.deleteKey(String(id || '')),
  }
}
