import * as React from 'react'
import { Box, Button, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import RefreshIcon from '@mui/icons-material/Refresh'
import ScheduleIcon from '@mui/icons-material/Schedule'
import VisibilityIcon from '@mui/icons-material/Visibility'
import { DependableDialog } from '../components/DependableOverlay'
import { MoreActionsMenu } from '../components/MoreActionsMenu'
import { useEvent } from '../hooks/useEvent'
import {
  buildRelayEndpointsFromOrigin,
  deriveExposedRelayModels,
  deriveRelayEntrypoints,
  formatRelayExpirationInput,
  parseRelayExpirationInput,
  relayKeyStatus,
  relayKeyStatusLabel,
  runningRelayPorts,
  selectDefaultRelayEntrypoint,
  type RelayKeyCreated,
  type RelayKeyView,
} from '../../domain/apiRelaySettings'
import { SettingsHeading, SettingsListItem, SettingsPill, SettingsSection, SettingsSurface } from './SettingsSurfaces'

export type ApiRelaySettingsPanelProps = {
  controller: any
  relaySettings: any
  accessSettings: any
  providers: any[]
  modelGroupItems: any[]
  eucliBoxUrl?: string
  onOpenAccessSettings?: () => void
}

export function ApiRelaySettingsPanel(props: ApiRelaySettingsPanelProps) {
  const {
    controller,
    relaySettings: rawRelaySettings,
    accessSettings: rawAccessSettings,
    providers: rawProviders,
    modelGroupItems: rawModelGroupItems,
    eucliBoxUrl,
    onOpenAccessSettings,
  } = props

  const relaySection = rawRelaySettings && typeof rawRelaySettings === 'object' ? rawRelaySettings : {}
  const accessSection = rawAccessSettings && typeof rawAccessSettings === 'object' ? rawAccessSettings : {}
  const ports = Array.isArray(accessSection.ports) ? accessSection.ports : []
  const relayKeys: RelayKeyView[] = Array.isArray(relaySection.keys) ? relaySection.keys : []
  const providers = Array.isArray(rawProviders) ? rawProviders : []
  const modelGroupItems = Array.isArray(rawModelGroupItems) ? rawModelGroupItems : []

  const [selectedEntrypointId, setSelectedEntrypointId] = React.useState('')
  const [createDialogOpen, setCreateDialogOpen] = React.useState(false)
  const [createName, setCreateName] = React.useState('')
  const [createExpiryMode, setCreateExpiryMode] = React.useState<'never' | 'custom'>('never')
  const [createExpiryValue, setCreateExpiryValue] = React.useState('')
  const [createdKey, setCreatedKey] = React.useState<RelayKeyCreated | null>(null)
  const [revealedKey, setRevealedKey] = React.useState<{ id: string; name: string; plainKey: string } | null>(null)
  const [expiryTarget, setExpiryTarget] = React.useState<RelayKeyView | null>(null)
  const [editExpiryMode, setEditExpiryMode] = React.useState<'never' | 'custom'>('never')
  const [editExpiryValue, setEditExpiryValue] = React.useState('')

  const runningPorts = runningRelayPorts(ports)
  const entrypoints = deriveRelayEntrypoints(eucliBoxUrl, ports)
  const activeEntrypoint = selectDefaultRelayEntrypoint(entrypoints, selectedEntrypointId)
  const endpoints = activeEntrypoint ? buildRelayEndpointsFromOrigin(activeEntrypoint.origin) : []
  const exposedModels = deriveExposedRelayModels(modelGroupItems, providers)
  const busy = !!(relaySection.loading || relaySection.saving)
  const forbidden = relaySection.forbidden === true

  const copyText = useEvent(async (text: string, label = '已复制到剪贴板') => {
    try {
      await controller?.capabilities?.clipboard?.writeText?.(text)
      controller?.capabilities?.ui?.showToast?.(label, { kind: 'success' })
    } catch (e: any) {
      controller?.capabilities?.ui?.showToast?.(String(e?.message || e || '复制失败'), { kind: 'error' })
    }
  })

  const refreshAll = useEvent(() => {
    controller?.actions?.refreshAccessPorts?.(true)
    controller?.actions?.refreshRelayKeys?.(true)
    controller?.actions?.refreshModelGroups?.(true)
  })

  const openCreateDialog = useEvent(() => {
    setCreateName('')
    setCreateExpiryMode('never')
    setCreateExpiryValue('')
    setCreateDialogOpen(true)
  })

  const submitCreateKey = useEvent(async () => {
    if (!String(createName || '').trim()) {
      controller?.capabilities?.ui?.showToast?.('请输入中转 Key 名称', { kind: 'error' })
      return
    }
    let expiresAt: string | null = null
    if (createExpiryMode === 'custom') {
      const parsed = parseRelayExpirationInput(createExpiryValue)
      if (!parsed) {
        controller?.capabilities?.ui?.showToast?.('请选择有效的过期时间', { kind: 'error' })
        return
      }
      expiresAt = parsed
    }
    const created = await controller?.actions?.addRelayKey?.(createName.trim(), expiresAt)
    if (created) {
      setCreateDialogOpen(false)
      setCreateName('')
      setCreateExpiryValue('')
      setCreatedKey(created)
    }
  })

  const openEditExpiry = useEvent((key: RelayKeyView) => {
    setExpiryTarget(key)
    if (key.expiresAt) {
      setEditExpiryMode('custom')
      setEditExpiryValue(formatRelayExpirationInput(key.expiresAt))
    } else {
      setEditExpiryMode('never')
      setEditExpiryValue('')
    }
  })

  const submitEditExpiry = useEvent(async () => {
    if (!expiryTarget) return
    let expiresAt: string | null = null
    if (editExpiryMode === 'custom') {
      const parsed = parseRelayExpirationInput(editExpiryValue)
      if (!parsed) {
        controller?.capabilities?.ui?.showToast?.('请选择有效的过期时间', { kind: 'error' })
        return
      }
      expiresAt = parsed
    }
    const ok = await controller?.actions?.setRelayKeyExpiration?.(expiryTarget.id, expiresAt)
    if (ok) {
      setExpiryTarget(null)
      controller?.capabilities?.ui?.showToast?.('已更新有效期', { kind: 'success' })
    }
  })

  const handleReveal = useEvent(async (key: RelayKeyView) => {
    const plain = await controller?.actions?.revealRelayKey?.(key.id)
    if (plain) setRevealedKey({ id: key.id, name: key.name, plainKey: plain })
  })

  const handleCopyKey = useEvent(async (key: RelayKeyView) => {
    const plain = await controller?.actions?.revealRelayKey?.(key.id)
    if (plain) await copyText(plain, '已复制中转 Key')
  })

  return (
    <SettingsSurface>
      <Stack spacing={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
          <SettingsHeading
            title="AI API 中转服务器"
            description="管理专用中转密钥，并复制各协议 Base URL 与模型 ID 接入其他客户端。"
            descriptionVariant="body2"
          />
          <Button
            startIcon={<RefreshIcon />}
            variant="text"
            size="small"
            onClick={refreshAll}
            disabled={busy || !!accessSection.portsLoading}
          >
            刷新
          </Button>
        </Stack>

        <SettingsSection>
          <Stack spacing={1.25}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
              <Box>
                <Typography sx={{ fontWeight: 900 }}>接入地址</Typography>
                <Typography variant="body2" color="text.secondary">
                  直接复用 eucli-box 固定入口与中转专用 Key 接入，兼容 OpenAI 与 Anthropic 协议并自动统一转换。
                </Typography>
              </Box>
              {activeEntrypoint && entrypoints.length === 1 ? (
                <SettingsPill tone="selected">
                  {activeEntrypoint.label}
                </SettingsPill>
              ) : null}
            </Stack>

            {entrypoints.length === 0 ? (
              <SettingsListItem tone="muted">
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
                  <Typography variant="body2" color="warning.main">
                    当前未检测到可用的业务端接入地址，请检查「eucli-box连接设置」或在「端口开放设置」启用长期端口。
                  </Typography>
                  {onOpenAccessSettings ? (
                    <Button size="small" variant="contained" onClick={onOpenAccessSettings}>
                      前往端口开放设置
                    </Button>
                  ) : null}
                </Stack>
              </SettingsListItem>
            ) : (
              <>
                {entrypoints.length > 1 ? (
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                    <Typography variant="caption" color="text.secondary">选择接入入口：</Typography>
                    {entrypoints.map((entry) => (
                      <Button
                        key={entry.id}
                        size="small"
                        variant={activeEntrypoint?.id === entry.id ? 'contained' : 'text'}
                        onClick={() => setSelectedEntrypointId(entry.id)}
                      >
                        {entry.label}
                      </Button>
                    ))}
                  </Stack>
                ) : null}

                {endpoints.map((endpoint) => (
                  <SettingsListItem key={endpoint.protocol}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap', mb: 0.5 }}>
                          <Typography sx={{ fontWeight: 800 }}>{endpoint.label}</Typography>
                          <SettingsPill tone="info">{endpoint.protocol}</SettingsPill>
                        </Stack>
                        <Box
                          sx={{
                            px: 1,
                            py: 0.5,
                            borderRadius: 1.5,
                            bgcolor: 'var(--studio-paper-muted)',
                            fontFamily: 'monospace',
                            fontSize: 13,
                            wordBreak: 'break-all',
                            userSelect: 'all',
                          }}
                        >
                          {endpoint.baseUrl}
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                          接口：{endpoint.endpointHint} · 鉴权：{endpoint.authHeaderHint}
                        </Typography>
                      </Box>
                      <Button
                        startIcon={<ContentCopyIcon />}
                        size="small"
                        variant="outlined"
                        onClick={() => copyText(endpoint.baseUrl, `已复制 ${endpoint.label} Base URL`)}
                      >
                        复制 Base URL
                      </Button>
                    </Stack>
                  </SettingsListItem>
                ))}

                {runningPorts.length === 0 && activeEntrypoint?.kind === 'default' ? (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'flex-start', sm: 'center' }} justifyContent="space-between">
                    <Typography variant="caption" color="text.secondary">
                      当前复用 eucli-box 默认固定入口，本机客户端可直接接入；如需局域网或其他设备跨机器访问，可前往「端口开放设置」启用长期端口。
                    </Typography>
                    {onOpenAccessSettings ? (
                      <Button size="small" variant="text" onClick={onOpenAccessSettings}>
                        前往端口开放设置
                      </Button>
                    ) : null}
                  </Stack>
                ) : null}
              </>
            )}
          </Stack>
        </SettingsSection>

        <SettingsSection>
          <Stack spacing={1.25}>
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
              <Box>
                <Typography sx={{ fontWeight: 900 }}>中转专用密钥</Typography>
                <Typography variant="body2" color="text.secondary">
                  仅用于 /v1/* API 中转鉴权，与业务会话管理权限完全隔离，由当前 Windows 用户保护保存。
                </Typography>
              </Box>
              <Button
                startIcon={<AddIcon />}
                variant="contained"
                size="small"
                onClick={openCreateDialog}
                disabled={busy || forbidden}
              >
                新增中转 Key
              </Button>
            </Stack>

            {forbidden ? (
              <SettingsListItem tone="muted">
                <Typography variant="body2" color="warning.main">
                  当前连接无权管理中转密钥，请通过直连管理入口连接 eucli-box 后再进行新增、查看或修改。
                </Typography>
              </SettingsListItem>
            ) : null}

            {!forbidden && relaySection.error ? (
              <Typography variant="body2" color="error">{String(relaySection.error)}</Typography>
            ) : null}

            {!forbidden && relayKeys.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                暂无中转 Key，点击右上角「新增中转 Key」创建。
              </Typography>
            ) : (
              relayKeys.map((key) => {
                const status = relayKeyStatus(key)
                const statusTone = status === 'active' ? 'selected' : status === 'expired' ? 'danger' : 'muted'
                return (
                  <SettingsListItem key={key.id} tone={status === 'active' ? undefined : 'muted'}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                          <Typography sx={{ fontWeight: 800 }}>{key.name}</Typography>
                          <SettingsPill tone={statusTone}>{relayKeyStatusLabel(key)}</SettingsPill>
                          <SettingsPill>
                            {key.expiresAt ? `有效期至 ${formatDateTime(key.expiresAt)}` : '永不过期'}
                          </SettingsPill>
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          {key.lastUsedAt ? `最后使用：${formatDateTime(key.lastUsedAt)}` : '尚未使用'}
                        </Typography>
                      </Box>

                      <Stack direction="row" spacing={0.75} justifyContent={{ xs: 'flex-start', sm: 'flex-end' }} sx={{ flexWrap: 'wrap' }}>
                        <Button startIcon={<VisibilityIcon />} size="small" variant="text" onClick={() => handleReveal(key)} disabled={busy}>
                          查看
                        </Button>
                        <Button startIcon={<ContentCopyIcon />} size="small" variant="text" onClick={() => handleCopyKey(key)} disabled={busy}>
                          复制
                        </Button>
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => controller?.actions?.setRelayKeyEnabled?.(key.id, !key.enabled)}
                          disabled={busy}
                        >
                          {key.enabled ? '停用' : '启用'}
                        </Button>
                        <Button startIcon={<ScheduleIcon />} size="small" variant="text" onClick={() => openEditExpiry(key)} disabled={busy}>
                          修改有效期
                        </Button>
                        <MoreActionsMenu
                          disabled={busy}
                          items={[{
                            key: 'delete',
                            label: '删除',
                            icon: <DeleteOutlineIcon fontSize="small" />,
                            danger: true,
                            confirm: {
                              title: '确认删除中转 Key？',
                              description: `将删除「${key.name}」，使用该 Key 的在途请求与后续调用将立即失效。`,
                            },
                            onSelect: () => controller?.actions?.deleteRelayKey?.(key.id),
                          }]}
                        />
                      </Stack>
                    </Stack>
                  </SettingsListItem>
                )
              })
            )}
          </Stack>
        </SettingsSection>

        <SettingsSection>
          <Stack spacing={1.25}>
            <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
              <Box>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <Typography sx={{ fontWeight: 900 }}>可用模型 ID</Typography>
                  <SettingsPill>共 {exposedModels.length} 个</SettingsPill>
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  在外部客户端配置模型名时可直接复制以下完整 ID（模型组优先于单供应商）。
                </Typography>
              </Box>
            </Stack>

            {exposedModels.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                暂无对外暴露的模型，请先在「供应商管理」登记模型或配置「模型组」。
              </Typography>
            ) : (
              exposedModels.map((model) => (
                <SettingsListItem key={model.id}>
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
                      <SettingsPill tone={model.kind === 'group' ? 'info' : 'muted'}>
                        {model.kind === 'group' ? '模型组' : '供应商'}
                      </SettingsPill>
                      <Typography sx={{ fontFamily: 'monospace', fontSize: 13, wordBreak: 'break-all' }}>
                        {model.id}
                      </Typography>
                    </Stack>
                    <Button
                      startIcon={<ContentCopyIcon />}
                      size="small"
                      variant="text"
                      onClick={() => copyText(model.id, `已复制模型 ID：${model.id}`)}
                    >
                      复制
                    </Button>
                  </Stack>
                </SettingsListItem>
              ))
            )}
          </Stack>
        </SettingsSection>
      </Stack>

      <DependableDialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>新增中转 Key</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ pt: 1 }}>
            <TextField
              size="small"
              label="名称"
              placeholder="例如：Claude Code 本机"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              autoFocus
              fullWidth
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <Button size="small" variant={createExpiryMode === 'never' ? 'contained' : 'text'} onClick={() => setCreateExpiryMode('never')}>
                永不过期
              </Button>
              <Button size="small" variant={createExpiryMode === 'custom' ? 'contained' : 'text'} onClick={() => setCreateExpiryMode('custom')}>
                指定过期
              </Button>
            </Stack>
            {createExpiryMode === 'custom' ? (
              <TextField
                size="small"
                label="过期时间"
                type="datetime-local"
                value={createExpiryValue}
                onChange={(e) => setCreateExpiryValue(e.target.value)}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            ) : null}
            <Button variant="contained" onClick={submitCreateKey} disabled={busy}>
              创建
            </Button>
          </Stack>
        </DialogContent>
      </DependableDialog>

      <DependableDialog open={!!createdKey} onClose={() => setCreatedKey(null)} maxWidth="sm" fullWidth>
        <DialogTitle>中转 Key 已创建</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              请立即复制并妥善保管，后续也可在列表中点击「查看」再次获取。
            </Typography>
            <Box
              sx={{
                p: 1.25,
                borderRadius: 2,
                bgcolor: 'var(--studio-paper-muted)',
                fontFamily: 'monospace',
                fontSize: 13,
                wordBreak: 'break-all',
                userSelect: 'all',
              }}
            >
              {createdKey?.plainKey}
            </Box>
            <Button
              startIcon={<ContentCopyIcon />}
              variant="contained"
              onClick={() => createdKey && copyText(createdKey.plainKey, '已复制中转 Key')}
            >
              复制
            </Button>
          </Stack>
        </DialogContent>
      </DependableDialog>

      <DependableDialog open={!!revealedKey} onClose={() => setRevealedKey(null)} maxWidth="sm" fullWidth>
        <DialogTitle>查看中转 Key{revealedKey?.name ? `：${revealedKey.name}` : ''}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              完整 Key 仅在查看时显示，请勿泄露给未授权方。
            </Typography>
            <Box
              sx={{
                p: 1.25,
                borderRadius: 2,
                bgcolor: 'var(--studio-paper-muted)',
                fontFamily: 'monospace',
                fontSize: 13,
                wordBreak: 'break-all',
                userSelect: 'all',
              }}
            >
              {revealedKey?.plainKey}
            </Box>
            <Button
              startIcon={<ContentCopyIcon />}
              variant="contained"
              onClick={() => revealedKey && copyText(revealedKey.plainKey, '已复制中转 Key')}
            >
              复制
            </Button>
          </Stack>
        </DialogContent>
      </DependableDialog>

      <DependableDialog open={!!expiryTarget} onClose={() => setExpiryTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>修改有效期{expiryTarget?.name ? `：${expiryTarget.name}` : ''}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ pt: 1 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button size="small" variant={editExpiryMode === 'never' ? 'contained' : 'text'} onClick={() => setEditExpiryMode('never')}>
                永不过期
              </Button>
              <Button size="small" variant={editExpiryMode === 'custom' ? 'contained' : 'text'} onClick={() => setEditExpiryMode('custom')}>
                指定过期
              </Button>
            </Stack>
            {editExpiryMode === 'custom' ? (
              <TextField
                size="small"
                label="过期时间"
                type="datetime-local"
                value={editExpiryValue}
                onChange={(e) => setEditExpiryValue(e.target.value)}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            ) : null}
            <Button variant="contained" onClick={submitEditExpiry} disabled={busy}>
              保存有效期
            </Button>
          </Stack>
        </DialogContent>
      </DependableDialog>
    </SettingsSurface>
  )
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}
