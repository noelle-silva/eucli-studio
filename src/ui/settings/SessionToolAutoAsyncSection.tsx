import * as React from 'react'
import { Box, Button, FormControlLabel, InputAdornment, Stack, Switch, TextField, Typography } from '@mui/material'
import RefreshIcon from '@mui/icons-material/Refresh'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import SaveIcon from '@mui/icons-material/Save'
import HourglassBottomIcon from '@mui/icons-material/HourglassBottom'
import { TOOL_AUTO_ASYNC_TIMEOUT_LIMITS } from '../../controller/toolAutoAsyncConfig'
import { useEvent } from '../hooks/useEvent'
import { SettingsHeading, SettingsPill, SettingsSection, SettingsSurface } from './SettingsSurfaces'

// SessionToolAutoAsyncSection 是「会话设置 - 同步工具自动转异步」分区：
// 开关与时长上限都由业务端持有与校验，这里只编辑草稿并提交。
export function SessionToolAutoAsyncSection(props: { controller: any; loading: boolean; toolAutoAsyncConfig: any }) {
  const { controller, loading, toolAutoAsyncConfig } = props
  const box = toolAutoAsyncConfig && typeof toolAutoAsyncConfig === 'object' ? toolAutoAsyncConfig : {}
  const draft = box.draft && typeof box.draft === 'object' ? box.draft : {}
  const value = box.value && typeof box.value === 'object' ? box.value : {}
  const busy = loading || !!box.loading || !!box.saving
  const enabled = draft.enabled !== false

  React.useEffect(() => {
    controller.actions.refreshToolAutoAsyncConfig?.(false)
  }, [controller])

  const refresh = useEvent(() => controller.actions.refreshToolAutoAsyncConfig?.(true))
  const save = useEvent(() => controller.actions.saveToolAutoAsyncConfig?.())
  const reset = useEvent(() => controller.actions.resetToolAutoAsyncConfigDraftToDefaults?.())
  const setDraft = useEvent((field: string, next: any) => controller.actions.setToolAutoAsyncConfigDraft?.(field, next))

  const savedText = secondsText(value.timeoutMs)

  return (
    <SettingsSurface>
      <Stack spacing={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
            <Box sx={{ width: 42, height: 42, borderRadius: 2, bgcolor: 'rgba(2,136,209,.10)', color: 'info.main', display: 'grid', placeItems: 'center' }}>
              <HourglassBottomIcon fontSize="small" />
            </Box>
            <SettingsHeading
              title="同步工具自动转异步"
              description="同步执行的工具跑过上限就转后台继续跑：本轮先拿到已产出的输出，完整结果稍后自动回灌。"
              descriptionVariant="body2"
            />
          </Stack>

          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button startIcon={<RefreshIcon />} variant="text" onClick={refresh} disabled={busy}>
              {box.loading ? '刷新中…' : '刷新'}
            </Button>
            <Button startIcon={<RestartAltIcon />} variant="text" color="inherit" onClick={reset} disabled={busy}>
              默认值
            </Button>
            <Button startIcon={<SaveIcon />} variant="contained" onClick={save} disabled={busy}>
              {box.saving ? '保存中…' : '保存'}
            </Button>
          </Stack>
        </Stack>

        <Stack spacing={1.25}>
          <SettingsSection>
            <FormControlLabel
              sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
              control={<Switch size="small" checked={enabled} onChange={(event) => setDraft('enabled', event.target.checked)} />}
              label={
                <Stack spacing={0.25} sx={{ minWidth: 0 }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 900 }}>自动转异步</Typography>
                    <SettingsPill tone="info">默认开启</SettingsPill>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    关闭后同步工具的表现与没有这项机制时完全一致：本轮一直等到工具结束。
                  </Typography>
                </Stack>
              }
            />
          </SettingsSection>

          <SettingsSection>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ xs: 'stretch', sm: 'flex-start' }}>
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 900 }}>时长上限</Typography>
                  <SettingsPill>默认 {TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.defaultSeconds} 秒</SettingsPill>
                  {savedText ? <SettingsPill tone="info">已保存 {savedText}</SettingsPill> : null}
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  从工具真正开始执行算起：确认等待与并发排队都不计入。到点时先交回已产出的输出，完整结果跑完后自动回灌。
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  范围：{TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds}-{TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds} 秒。
                </Typography>
              </Box>
              <TextField
                size="small"
                label="秒"
                type="number"
                value={String(draft.timeoutSeconds ?? '')}
                onChange={(event) => setDraft('timeoutSeconds', event.target.value)}
                inputProps={{
                  min: TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.minSeconds,
                  max: TOOL_AUTO_ASYNC_TIMEOUT_LIMITS.maxSeconds,
                  step: 1,
                }}
                InputProps={{ endAdornment: <InputAdornment position="end">秒</InputAdornment> }}
                disabled={busy || !enabled}
                sx={{ width: { xs: '100%', sm: 180 } }}
              />
            </Stack>
          </SettingsSection>
        </Stack>

        {box.error ? <Typography variant="body2" color="error">{String(box.error || '')}</Typography> : null}
        {box.saveError ? <Typography variant="body2" color="error">{String(box.saveError || '')}</Typography> : null}
      </Stack>
    </SettingsSurface>
  )
}

function secondsText(value: unknown) {
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return `${Math.round(ms / 1000)} 秒`
}
